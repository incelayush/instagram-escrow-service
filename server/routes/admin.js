import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { decryptCredentials } from '../crypto.js';
import {
  addLedgerEntry,
  createNotification,
  db,
  getSettings,
  nowIso,
  setSetting
} from '../db.js';
import {
  completeDealAndCreditSeller,
  getAdminAndSellerIds,
  getDealParticipants,
  getEnrichedDeal,
  getLoginVerificationState,
  insertMessage,
  roundUsd
} from '../escrowService.js';
import { isValidUsername, normalizeUsername, requireAdmin, sanitizeUser } from '../middleware.js';
import { emitToUsers } from '../realtime.js';

const router = Router();
router.use(requireAdmin);

router.get('/overview', (req, res) => {
  const settings = getSettings();
  const counts = {
    totalUsers: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
    totalDeals: db.prepare('SELECT COUNT(*) AS c FROM deals').get().c,
    awaitingPayment: db
      .prepare("SELECT COUNT(*) AS c FROM deals WHERE status = 'awaiting_payment'")
      .get().c,
    awaitingCredRelease: db
      .prepare("SELECT COUNT(*) AS c FROM deals WHERE status = 'credentials_submitted'")
      .get().c,
    disputedDeals: db.prepare("SELECT COUNT(*) AS c FROM deals WHERE status = 'disputed'").get().c,
    pendingWithdrawals: db
      .prepare("SELECT COUNT(*) AS c FROM withdrawals WHERE status = 'pending'")
      .get().c,
    authEvents: db.prepare('SELECT COUNT(*) AS c FROM auth_logs').get().c,
    demoRecords:
      db.prepare('SELECT COUNT(*) AS c FROM deals WHERE is_demo = 1').get().c +
      db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_demo = 1').get().c
  };
  res.json({ settings, counts });
});

router.get('/auth-logs', (req, res) => {
  const logs = db
    .prepare('SELECT * FROM auth_logs ORDER BY id DESC LIMIT 300')
    .all();
  res.json({ logs });
});

router.delete('/auth-logs', (req, res) => {
  db.prepare('DELETE FROM auth_logs').run();
  res.json({ ok: true });
});

router.put('/settings', (req, res) => {
  const allowedKeys = [
    'brand_name',
    'escrow_fee_percent',
    'min_withdrawal_usd',
    'withdrawal_sla_days',
    'supported_platforms',
    'payment_instructions',
    'hero_headline',
    'hero_subheadline',
    'what_we_do_title',
    'what_we_do_subtitle',
    'step1_title',
    'step1_body',
    'step2_title',
    'step2_body',
    'step3_title',
    'step3_body',
    'step4_title',
    'step4_body',
    'footer_tagline'
  ];

  for (const key of allowedKeys) {
    if (req.body?.[key] !== undefined) {
      setSetting(key, String(req.body[key]).trim());
    }
  }
  res.json({ settings: getSettings() });
});

router.post('/change-password', (req, res) => {
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Admin password must be at least 6 characters.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.id);
  res.json({ ok: true });
});

router.get('/users', (req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY id DESC').all();
  const lastLoginStmt = db.prepare(
    `SELECT created_at, auth_provider, ip_address FROM auth_logs
     WHERE user_id = ? AND status = 'success'
     ORDER BY id DESC LIMIT 1`
  );
  const countStmt = db.prepare(
    `SELECT COUNT(*) AS c FROM auth_logs WHERE user_id = ? AND status = 'success'`
  );

  const users = rows.map((u) => {
    const clean = sanitizeUser(u, { includePrivate: true });
    const last = lastLoginStmt.get(u.id);
    const cnt = countStmt.get(u.id);
    clean.lastLoginAt = last?.created_at || null;
    clean.lastLoginIp = last?.ip_address || '';
    clean.loginCount = Number(cnt?.c || 0);
    return clean;
  });

  res.json({ users });
});

router.post('/users', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const username = normalizeUsername(req.body?.username || '');
  const displayName = String(req.body?.displayName || '').trim();
  const password = String(req.body?.password || '');
  const role = ['user', 'admin'].includes(req.body?.role) ? req.body.role : 'user';
  const balanceUsd = roundUsd(req.body?.balanceUsd || 0);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Valid email required.' });
  }
  if (!isValidUsername(username)) {
    return res.status(400).json({ error: 'Username must be 3–24 lowercase letters, numbers, or underscores.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'Email already in use.' });
  }
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
    return res.status(409).json({ error: `Username @${username} already taken.` });
  }

  const hash = bcrypt.hashSync(password, 10);
  const resIns = db
    .prepare(
      `INSERT INTO users (email, password_hash, auth_provider, username, display_name, role, balance_usd, created_at)
       VALUES (?, ?, 'gmail', ?, ?, ?, ?, ?)`
    )
    .run(email, hash, username, displayName || username, role, Math.max(0, balanceUsd), nowIso());

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(resIns.lastInsertRowid));
  res.status(201).json({ user: sanitizeUser(created, { includePrivate: true }) });
});

router.put('/users/:id', (req, res) => {
  const targetId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!existing) {
    return res.status(404).json({ error: 'User not found.' });
  }

  const nextUsername =
    req.body?.username !== undefined ? normalizeUsername(req.body.username) : existing.username;
  if (nextUsername && !isValidUsername(nextUsername)) {
    return res.status(400).json({ error: 'Invalid username format.' });
  }
  if (nextUsername) {
    const taken = db
      .prepare('SELECT id FROM users WHERE username = ? AND id != ?')
      .get(nextUsername, targetId);
    if (taken) {
      return res.status(409).json({ error: `Username @${nextUsername} is already taken.` });
    }
  }

  const nextEmail =
    req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : existing.email;
  const nextDisplayName =
    req.body?.displayName !== undefined
      ? String(req.body.displayName).trim()
      : existing.display_name;
  const nextBio = req.body?.bio !== undefined ? String(req.body.bio).trim() : existing.bio;
  const nextContact =
    req.body?.contactNote !== undefined
      ? String(req.body.contactNote).trim()
      : existing.contact_note;
  const nextRole =
    req.body?.role && ['user', 'admin'].includes(req.body.role) ? req.body.role : existing.role;

  let nextPasswordHash = existing.password_hash;
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword) {
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    nextPasswordHash = bcrypt.hashSync(newPassword, 10);
  }

  let nextBalance = Number(existing.balance_usd);
  const requestedBalance =
    req.body?.balanceUsd !== undefined ? roundUsd(req.body.balanceUsd) : nextBalance;

  if (!Number.isFinite(requestedBalance) || requestedBalance < 0) {
    return res.status(400).json({ error: 'Balance must be 0 or positive.' });
  }

  const parseOptNum = (val, fallback) => {
    if (val === undefined) return fallback;
    if (val === '' || val === null) return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };
  const parseOptInt = (val, fallback) => {
    const n = parseOptNum(val, fallback);
    return n === null ? null : Math.max(0, Math.round(n));
  };

  const ov = req.body?.overrides || {};
  const ovEarned = parseOptNum(ov.earnedUsd, existing.override_earned_usd);
  const ovSold = parseOptInt(ov.soldCount, existing.override_sold_count);
  const ovBought = parseOptInt(ov.boughtCount, existing.override_bought_count);
  const ovSpent = parseOptNum(ov.spentUsd, existing.override_spent_usd);
  const ovRating = parseOptNum(ov.rating, existing.override_rating);
  const ovRevCount = parseOptInt(ov.reviewCount, existing.override_review_count);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE users
       SET username = ?, email = ?, display_name = ?, bio = ?, contact_note = ?, role = ?, balance_usd = ?, password_hash = ?,
           override_earned_usd = ?, override_sold_count = ?, override_bought_count = ?,
           override_spent_usd = ?, override_rating = ?, override_review_count = ?
       WHERE id = ?`
    ).run(
      nextUsername || null,
      nextEmail,
      nextDisplayName,
      nextBio,
      nextContact,
      nextRole,
      requestedBalance,
      nextPasswordHash,
      ovEarned,
      ovSold,
      ovBought,
      ovSpent,
      ovRating,
      ovRevCount,
      targetId
    );

    const diff = roundUsd(requestedBalance - nextBalance);
    if (diff !== 0) {
      addLedgerEntry({
        userId: targetId,
        type: 'admin_adjustment',
        amountUsd: diff,
        balanceAfterUsd: requestedBalance,
        referenceId: `ADMIN-${req.user.id}`,
        description: String(req.body?.balanceNote || 'Manual Admin balance adjustment').trim()
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return res.status(400).json({ error: 'Could not update user (check email uniqueness).' });
  }

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  emitToUsers([targetId], 'wallet_updated', { balanceUsd: Number(updated.balance_usd) });
  res.json({ user: sanitizeUser(updated, { includePrivate: true }) });
});

router.delete('/users/:id', (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete the currently signed-in admin account.' });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  res.json({ ok: true });
});

router.get('/deals', (req, res) => {
  const rows = db.prepare('SELECT id FROM deals ORDER BY id DESC').all();
  res.json({ deals: rows.map((r) => getEnrichedDeal(r.id)) });
});

router.get('/deals/:id/credentials', (req, res) => {
  const dealId = Number(req.params.id);
  const row = db.prepare('SELECT * FROM deal_credentials WHERE deal_id = ?').get(dealId);
  if (!row) {
    return res.status(404).json({ error: 'No credentials submitted for this deal yet.' });
  }
  const decrypted = decryptCredentials(row.encrypted_payload, row.iv, row.auth_tag);
  res.json({
    credentials: decrypted,
    submittedAt: row.submitted_at,
    releasedToBuyer: Boolean(row.released_to_buyer),
    releasedAt: row.released_at
  });
});

router.put('/deals/:id', (req, res) => {
  const dealId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId);
  if (!existing) {
    return res.status(404).json({ error: 'Deal not found.' });
  }

  const igHandle =
    req.body?.igHandle !== undefined ? String(req.body.igHandle).trim() : existing.ig_handle;
  const platform =
    req.body?.platform !== undefined ? String(req.body.platform).trim() : existing.platform || 'Instagram';
  const validStatuses = [
    'awaiting_payment',
    'payment_received',
    'credentials_submitted',
    'credentials_released',
    'completed',
    'disputed',
    'cancelled_refunded'
  ];
  const status =
    req.body?.status && validStatuses.includes(req.body.status) ? req.body.status : existing.status;
  const agreedPriceUsd =
    req.body?.agreedPriceUsd !== undefined
      ? roundUsd(req.body.agreedPriceUsd)
      : Number(existing.agreed_price_usd);
  const feePercent =
    req.body?.feePercent !== undefined
      ? Number(req.body.feePercent)
      : Number(existing.fee_percent);
  const notes = req.body?.notes !== undefined ? String(req.body.notes).trim() : existing.notes;
  const adminNote =
    req.body?.adminResolutionNote !== undefined
      ? String(req.body.adminResolutionNote).trim()
      : existing.admin_resolution_note;

  if (!Number.isFinite(agreedPriceUsd) || agreedPriceUsd <= 0) {
    return res.status(400).json({ error: 'Agreed price must be greater than 0.' });
  }

  const feeAmountUsd = roundUsd(agreedPriceUsd * (feePercent / 100));
  const buyerTotalUsd = roundUsd(agreedPriceUsd + feeAmountUsd);
  const sellerPayoutUsd = agreedPriceUsd;

  db.prepare(
    `UPDATE deals
     SET ig_handle = ?, platform = ?, status = ?, agreed_price_usd = ?, fee_percent = ?, fee_amount_usd = ?,
         buyer_total_usd = ?, seller_payout_usd = ?, notes = ?, admin_resolution_note = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    igHandle,
    platform,
    status,
    agreedPriceUsd,
    feePercent,
    feeAmountUsd,
    buyerTotalUsd,
    sellerPayoutUsd,
    notes,
    adminNote,
    nowIso(),
    dealId
  );

  const updated = getEnrichedDeal(dealId);
  emitToUsers(getDealParticipants(updated), 'deal_updated', updated);
  res.json({ deal: updated });
});

router.post('/deals/:id/confirm-payment', (req, res) => {
  const dealId = Number(req.params.id);
  const deal = getEnrichedDeal(dealId);
  if (!deal) {
    return res.status(404).json({ error: 'Deal not found.' });
  }
  if (deal.status !== 'awaiting_payment') {
    return res.status(400).json({ error: `Cannot confirm payment in status "${deal.status}".` });
  }

  db.prepare("UPDATE deals SET status = 'payment_received', updated_at = ? WHERE id = ?").run(
    nowIso(),
    dealId
  );

  const updated = getEnrichedDeal(dealId);
  const sysMsg = insertMessage({
    threadType: 'deal_room',
    threadId: dealId,
    senderId: req.user.id,
    body: `PAYMENT RECEIVED by Escrow Admin! Buyer (@${updated.buyer_username}) paid $${Number(
      updated.buyer_total_usd
    ).toFixed(2)} (including the ${updated.fee_percent}% escrow fee). Seller (@${
      updated.seller_username
    }), please click the Transfer Account notification to submit the ${updated.platform || 'social media'} login credentials.`,
    isSystem: true
  });

  const participants = getDealParticipants(updated);
  emitToUsers(participants, 'deal_message', sysMsg);
  emitToUsers(participants, 'deal_updated', updated);

  // Explicit dual alert to seller as requested:
  // 1) Payment Received + Buyer paying fee
  // 2) Proceed to transfer account -> clicking redirects to /transfer/:dealId
  createNotification({
    userId: updated.seller_id,
    type: 'payment_received_transfer',
    title: `Payment Received — Proceed to Transfer Account (${updated.deal_code})`,
    body: `Escrow Admin received $${Number(updated.buyer_total_usd).toFixed(
      2
    )} from @${updated.buyer_username}. Buyer is paying the ${
      updated.fee_percent
    }% escrow fee — you get 100% ($${Number(updated.seller_payout_usd).toFixed(
      2
    )}). Click here to fill & submit login credentials for ${updated.platform || 'Social'} (${updated.ig_handle}).`,
    actionUrl: `/transfer/${dealId}`
  });

  createNotification({
    userId: updated.buyer_id,
    type: 'payment_confirmed',
    title: `Payment Confirmed (${updated.deal_code})`,
    body: `Admin confirmed your manual payment. Seller @${updated.seller_username} has been notified to submit the ${updated.platform || 'social media'} credentials.`,
    actionUrl: `/deals/${dealId}`
  });

  res.json({ deal: updated });
});

router.post('/deals/:id/login-code', (req, res) => {
  const dealId = Number(req.params.id);
  const deal = getEnrichedDeal(dealId);
  if (!deal) {
    return res.status(404).json({ error: 'Deal not found.' });
  }

  const clear = Boolean(req.body?.clear);
  const code = clear ? '' : String(req.body?.code || '').trim().slice(0, 64);
  const note = clear ? '' : String(req.body?.note || '').trim().slice(0, 240);

  if (!clear && !code) {
    return res.status(400).json({ error: 'Please enter the verification/login code.' });
  }

  const ts = nowIso();
  db.prepare(
    `UPDATE deals
     SET admin_login_code = ?, admin_login_note = ?, admin_code_updated_at = ?,
         seller_code_status = '', updated_at = ?
     WHERE id = ?`
  ).run(code, note, ts, ts, dealId);

  const verification = getLoginVerificationState(dealId);
  const targets = getAdminAndSellerIds(deal);

  if (!clear) {
    const sysMsg = insertMessage({
      threadType: 'deal_seller',
      threadId: dealId,
      senderId: req.user.id,
      body: `Admin posted Live Login Code for Seller: [ ${code} ]${
        note ? ` — "${note}"` : ''
      }. Enter this code in your ${deal.platform || 'Instagram'} app/prompt and click "I Entered / Approved It".`,
      isSystem: true
    });
    emitToUsers(targets, 'deal_message', sysMsg);

    createNotification({
      userId: deal.seller_id,
      type: 'admin_login_code',
      title: `Enter Login Code ${code} (${deal.deal_code})`,
      body: `Admin needs you to type code ${code} on your ${deal.platform || 'Instagram'} account (${deal.ig_handle}) to allow login.${note ? ` Note: ${note}` : ''} Click to open Transfer page.`,
      actionUrl: `/transfer/${dealId}`
    });
  }

  emitToUsers(targets, 'login_code_updated', verification);
  res.json({ loginVerification: verification });
});

router.post('/deals/:id/release-credentials', (req, res) => {
  const dealId = Number(req.params.id);
  const deal = getEnrichedDeal(dealId);
  if (!deal) {
    return res.status(404).json({ error: 'Deal not found.' });
  }
  const creds = db.prepare('SELECT * FROM deal_credentials WHERE deal_id = ?').get(dealId);
  if (!creds) {
    return res.status(400).json({ error: 'Seller has not submitted credentials yet.' });
  }

  const ts = nowIso();
  db.prepare('UPDATE deal_credentials SET released_to_buyer = 1, released_at = ? WHERE deal_id = ?').run(
    ts,
    dealId
  );
  db.prepare("UPDATE deals SET status = 'credentials_released', updated_at = ? WHERE id = ?").run(
    ts,
    dealId
  );

  const updated = getEnrichedDeal(dealId);
  const sysMsg = insertMessage({
    threadType: 'deal_room',
    threadId: dealId,
    senderId: req.user.id,
    body: `Admin verified and RELEASED the ${updated.platform || 'social media'} credentials for ${updated.ig_handle} to Buyer (@${updated.buyer_username}). Buyer, please sign in, secure the account, and click "Confirm Account Received".`,
    isSystem: true
  });

  const participants = getDealParticipants(updated);
  emitToUsers(participants, 'deal_message', sysMsg);
  emitToUsers(participants, 'deal_updated', updated);

  createNotification({
    userId: updated.buyer_id,
    type: 'credentials_released',
    title: `Access Released — View Credentials for ${updated.ig_handle}`,
    body: `Admin released the verified login details for ${updated.deal_code}. Click to view credentials and confirm receipt.`,
    actionUrl: `/deals/${dealId}`
  });

  res.json({ deal: updated });
});

router.post('/deals/:id/complete', (req, res) => {
  try {
    const deal = completeDealAndCreditSeller({
      dealId: Number(req.params.id),
      actorUserId: req.user.id,
      completionNote: String(req.body?.note || 'Completed by Admin')
    });
    res.json({ deal });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/deals/:id/cancel-refund', (req, res) => {
  const dealId = Number(req.params.id);
  const deal = getEnrichedDeal(dealId);
  if (!deal) {
    return res.status(404).json({ error: 'Deal not found.' });
  }
  if (deal.status === 'completed') {
    return res.status(400).json({ error: 'Completed deals cannot be cancelled.' });
  }

  const note = String(req.body?.note || 'Deal cancelled; manual refund handled in chat by Admin.').trim();
  db.prepare(
    "UPDATE deals SET status = 'cancelled_refunded', admin_resolution_note = ?, updated_at = ? WHERE id = ?"
  ).run(note, nowIso(), dealId);

  const updated = getEnrichedDeal(dealId);
  const sysMsg = insertMessage({
    threadType: 'deal_room',
    threadId: dealId,
    senderId: req.user.id,
    body: `Deal ${updated.deal_code} CANCELLED / REFUNDED MANUALLY IN CHAT by Admin. Note: ${note}`,
    isSystem: true
  });

  const participants = getDealParticipants(updated);
  emitToUsers(participants, 'deal_message', sysMsg);
  emitToUsers(participants, 'deal_updated', updated);

  for (const uid of [updated.buyer_id, updated.seller_id]) {
    createNotification({
      userId: uid,
      type: 'deal_cancelled',
      title: `Deal ${updated.deal_code} Cancelled & Refunded`,
      body: note,
      actionUrl: `/deals/${dealId}`
    });
  }

  res.json({ deal: updated });
});

router.get('/withdrawals', (req, res) => {
  const withdrawals = db
    .prepare(
      `SELECT w.*, u.username, u.email, u.display_name
       FROM withdrawals w
       JOIN users u ON u.id = w.user_id
       ORDER BY CASE WHEN w.status = 'pending' THEN 0 ELSE 1 END, w.id DESC`
    )
    .all();
  res.json({ withdrawals });
});

router.post('/withdrawals/:id/process', (req, res) => {
  const withdrawalId = Number(req.params.id);
  const action = String(req.body?.action || '').trim().toLowerCase();
  const adminTxRef = String(req.body?.adminTxRef || '').trim();
  const adminNote = String(req.body?.adminNote || '').trim();

  if (!['paid', 'rejected'].includes(action)) {
    return res.status(400).json({ error: 'Action must be "paid" or "rejected".' });
  }

  let withdrawal;
  let refundedBalance = null;

  db.exec('BEGIN IMMEDIATE');
  try {
    withdrawal = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(withdrawalId);
    if (!withdrawal) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Withdrawal request not found.' });
    }
    if (withdrawal.status !== 'pending') {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Withdrawal has already been processed.' });
    }

    const ts = nowIso();
    db.prepare(
      `UPDATE withdrawals
       SET status = ?, admin_tx_ref = ?, admin_note = ?, processed_at = ?
       WHERE id = ?`
    ).run(action, adminTxRef, adminNote, ts, withdrawalId);

    if (action === 'rejected') {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(withdrawal.user_id);
      refundedBalance = roundUsd(Number(user.balance_usd) + Number(withdrawal.amount_usd));
      db.prepare('UPDATE users SET balance_usd = ? WHERE id = ?').run(refundedBalance, user.id);
      addLedgerEntry({
        userId: user.id,
        type: 'withdrawal_refund',
        amountUsd: Number(withdrawal.amount_usd),
        balanceAfterUsd: refundedBalance,
        referenceId: `WD-${withdrawalId}`,
        description: `Withdrawal rejected & returned to balance${adminNote ? `: ${adminNote}` : ''}`
      });
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Could not process withdrawal.' });
  }

  if (refundedBalance !== null) {
    emitToUsers([withdrawal.user_id], 'wallet_updated', { balanceUsd: refundedBalance });
  }

  createNotification({
    userId: withdrawal.user_id,
    type: action === 'paid' ? 'withdrawal_paid' : 'withdrawal_rejected',
    title:
      action === 'paid'
        ? `Withdrawal Paid ($${Number(withdrawal.amount_usd).toFixed(2)})`
        : `Withdrawal Returned to Balance ($${Number(withdrawal.amount_usd).toFixed(2)})`,
    body:
      action === 'paid'
        ? `Your ${withdrawal.method.toUpperCase()} payout of $${Number(
            withdrawal.amount_usd
          ).toFixed(2)} has been sent.${adminTxRef ? ` Ref: ${adminTxRef}` : ''}`
        : `Your withdrawal request was returned to your Balance.${adminNote ? ` Note: ${adminNote}` : ''}`,
    actionUrl: '/profile'
  });

  const updated = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(withdrawalId);
  res.json({ withdrawal: updated });
});

router.get('/reviews', (req, res) => {
  const reviews = db
    .prepare(
      `SELECT r.*, reviewer.username AS reviewer_username, reviewee.username AS reviewee_username,
              COALESCE(d.deal_code, r.custom_deal_code, 'ADMIN-REV') AS deal_code,
              COALESCE(d.ig_handle, r.custom_handle, 'Account') AS ig_handle,
              COALESCE(d.platform, r.custom_platform, 'Social Media') AS platform
       FROM reviews r
       JOIN users reviewer ON reviewer.id = r.reviewer_id
       JOIN users reviewee ON reviewee.id = r.reviewee_id
       LEFT JOIN deals d ON d.id = r.deal_id
       ORDER BY r.id DESC`
    )
    .all();
  res.json({ reviews });
});

router.post('/reviews', (req, res) => {
  const reviewerUsername = normalizeUsername(req.body?.reviewerUsername || '');
  const revieweeUsername = normalizeUsername(req.body?.revieweeUsername || '');
  const reviewerRole = ['buyer', 'seller'].includes(req.body?.reviewerRole)
    ? req.body.reviewerRole
    : 'buyer';
  const rating = Number(req.body?.rating);
  const comment = String(req.body?.comment || '').trim();
  const customPlatform = String(req.body?.platform || 'Instagram').trim();
  const customHandle = String(req.body?.handle || '@verified_page').trim();
  const customDealCode = String(req.body?.dealCode || `TR-${Math.floor(1000 + Math.random() * 9000)}`).trim();
  const featured = req.body?.featuredOnHome !== false ? 1 : 0;

  const reviewer = db.prepare('SELECT id FROM users WHERE username = ?').get(reviewerUsername);
  const reviewee = db.prepare('SELECT id FROM users WHERE username = ?').get(revieweeUsername);
  if (!reviewer || !reviewee) {
    return res.status(404).json({ error: 'Both reviewer and reviewee @usernames must exist.' });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'Rating must be 1–5.' });
  }
  if (!comment) {
    return res.status(400).json({ error: 'Review comment is required.' });
  }

  const ins = db
    .prepare(
      `INSERT INTO reviews (deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, custom_platform, custom_handle, custom_deal_code, featured_on_home, created_at)
       VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      reviewer.id,
      reviewee.id,
      reviewerRole,
      rating,
      comment,
      customPlatform,
      customHandle,
      customDealCode,
      featured,
      nowIso()
    );

  const created = db.prepare('SELECT * FROM reviews WHERE id = ?').get(Number(ins.lastInsertRowid));
  res.status(201).json({ review: created });
});

router.get('/backup', (req, res) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const tmpFile = path.join(os.tmpdir(), `transferly-backup-${stamp}.db`);
  const escaped = tmpFile.replace(/'/g, "''");
  try {
    db.exec(`VACUUM INTO '${escaped}'`);
    res.download(tmpFile, `transferly-backup-${stamp}.db`, () => {
      fs.unlink(tmpFile, () => {});
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not create database backup.' });
  }
});

router.put('/reviews/:id', (req, res) => {
  const reviewId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  if (!existing) {
    return res.status(404).json({ error: 'Review not found.' });
  }

  const rating = req.body?.rating !== undefined ? Number(req.body.rating) : existing.rating;
  const comment =
    req.body?.comment !== undefined ? String(req.body.comment).trim() : existing.comment;
  const featured =
    req.body?.featuredOnHome !== undefined
      ? req.body.featuredOnHome
        ? 1
        : 0
      : existing.featured_on_home;

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'Rating must be 1–5.' });
  }

  db.prepare(
    'UPDATE reviews SET rating = ?, comment = ?, featured_on_home = ? WHERE id = ?'
  ).run(rating, comment, featured, reviewId);

  const updated = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  res.json({ review: updated });
});

router.delete('/reviews/:id', (req, res) => {
  db.prepare('DELETE FROM reviews WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

router.post('/clear-demo', (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM reviews WHERE is_demo = 1').run();
    db.prepare('DELETE FROM deals WHERE is_demo = 1').run();
    db.prepare("DELETE FROM users WHERE is_demo = 1 AND role != 'admin'").run();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Failed to clear demo records.' });
  }
  res.json({ ok: true });
});

export default router;
