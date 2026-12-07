import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { decryptCredentials } from '../crypto.js';
import {
  addLedgerEntry,
  createNotification,
  createSqliteBackupFile,
  db,
  getSettings,
  isPostgres,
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
import {
  asyncHandler,
  isValidUsername,
  normalizeUsername,
  requireAdmin,
  sanitizeUser
} from '../middleware.js';
import { emitToUsers } from '../realtime.js';

const router = Router();
router.use(requireAdmin);

router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const [
      settings,
      totalUsersRow,
      totalDealsRow,
      awaitingPayRow,
      awaitingCredRow,
      disputedRow,
      pendingWdRow,
      authEventsRow,
      demoDealsRow,
      demoUsersRow
    ] = await Promise.all([
      getSettings(),
      db.get('SELECT COUNT(*) AS c FROM users'),
      db.get('SELECT COUNT(*) AS c FROM deals'),
      db.get("SELECT COUNT(*) AS c FROM deals WHERE status = 'awaiting_payment'"),
      db.get("SELECT COUNT(*) AS c FROM deals WHERE status = 'credentials_submitted'"),
      db.get("SELECT COUNT(*) AS c FROM deals WHERE status = 'disputed'"),
      db.get("SELECT COUNT(*) AS c FROM withdrawals WHERE status = 'pending'"),
      db.get('SELECT COUNT(*) AS c FROM auth_logs'),
      db.get('SELECT COUNT(*) AS c FROM deals WHERE is_demo = 1'),
      db.get('SELECT COUNT(*) AS c FROM users WHERE is_demo = 1')
    ]);

    const counts = {
      totalUsers: Number(totalUsersRow?.c || 0),
      totalDeals: Number(totalDealsRow?.c || 0),
      awaitingPayment: Number(awaitingPayRow?.c || 0),
      awaitingCredRelease: Number(awaitingCredRow?.c || 0),
      disputedDeals: Number(disputedRow?.c || 0),
      pendingWithdrawals: Number(pendingWdRow?.c || 0),
      authEvents: Number(authEventsRow?.c || 0),
      demoRecords: Number(demoDealsRow?.c || 0) + Number(demoUsersRow?.c || 0)
    };
    res.json({ settings, counts });
  })
);

router.get(
  '/auth-logs',
  asyncHandler(async (req, res) => {
    const logs = await db.all('SELECT * FROM auth_logs ORDER BY id DESC LIMIT 300');
    res.json({ logs });
  })
);

router.delete(
  '/auth-logs',
  asyncHandler(async (req, res) => {
    await db.run('DELETE FROM auth_logs');
    res.json({ ok: true });
  })
);

router.put(
  '/settings',
  asyncHandler(async (req, res) => {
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
        await setSetting(key, String(req.body[key]).trim());
      }
    }
    res.json({ settings: await getSettings() });
  })
);

router.post(
  '/change-password',
  asyncHandler(async (req, res) => {
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'Admin password must be at least 6 characters.' });
    }
    const hash = bcrypt.hashSync(newPassword, 10);
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, req.user.id);
    res.json({ ok: true });
  })
);

router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const rows = await db.all('SELECT * FROM users ORDER BY id DESC');
    const users = await Promise.all(
      rows.map(async (u) => {
        const [clean, last, cnt] = await Promise.all([
          sanitizeUser(u, { includePrivate: true }),
          db.get(
            `SELECT created_at, auth_provider, ip_address FROM auth_logs
             WHERE user_id = ? AND status = 'success'
             ORDER BY id DESC LIMIT 1`,
            u.id
          ),
          db.get(
            `SELECT COUNT(*) AS c FROM auth_logs WHERE user_id = ? AND status = 'success'`,
            u.id
          )
        ]);
        clean.lastLoginAt = last?.created_at || null;
        clean.lastLoginIp = last?.ip_address || '';
        clean.loginCount = Number(cnt?.c || 0);
        return clean;
      })
    );

    res.json({ users });
  })
);

router.post(
  '/users',
  asyncHandler(async (req, res) => {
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
    if (await db.get('SELECT id FROM users WHERE email = ?', email)) {
      return res.status(409).json({ error: 'Email already in use.' });
    }
    if (await db.get('SELECT id FROM users WHERE username = ?', username)) {
      return res.status(409).json({ error: `Username @${username} already taken.` });
    }

    const hash = bcrypt.hashSync(password, 10);
    const resIns = await db.run(
      `INSERT INTO users (email, password_hash, auth_provider, username, display_name, role, balance_usd, created_at)
       VALUES (?, ?, 'gmail', ?, ?, ?, ?, ?)`,
      email,
      hash,
      username,
      displayName || username,
      role,
      Math.max(0, balanceUsd),
      nowIso()
    );

    const created = await db.get('SELECT * FROM users WHERE id = ?', Number(resIns.lastInsertRowid));
    res.status(201).json({ user: await sanitizeUser(created, { includePrivate: true }) });
  })
);

router.put(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const targetId = Number(req.params.id);
    const existing = await db.get('SELECT * FROM users WHERE id = ?', targetId);
    if (!existing) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const nextUsername =
      req.body?.username !== undefined ? normalizeUsername(req.body.username) : existing.username;
    if (nextUsername && !isValidUsername(nextUsername)) {
      return res.status(400).json({ error: 'Invalid username format.' });
    }
    if (nextUsername) {
      const taken = await db.get(
        'SELECT id FROM users WHERE username = ? AND id != ?',
        nextUsername,
        targetId
      );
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

    const prevBalance = Number(existing.balance_usd);
    const requestedBalance =
      req.body?.balanceUsd !== undefined ? roundUsd(req.body.balanceUsd) : prevBalance;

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

    try {
      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE users
           SET username = ?, email = ?, display_name = ?, bio = ?, contact_note = ?, role = ?, balance_usd = ?, password_hash = ?,
               override_earned_usd = ?, override_sold_count = ?, override_bought_count = ?,
               override_spent_usd = ?, override_rating = ?, override_review_count = ?
           WHERE id = ?`,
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

        const diff = roundUsd(requestedBalance - prevBalance);
        if (diff !== 0) {
          await addLedgerEntry(
            {
              userId: targetId,
              type: 'admin_adjustment',
              amountUsd: diff,
              balanceAfterUsd: requestedBalance,
              referenceId: `ADMIN-${req.user.id}`,
              description: String(req.body?.balanceNote || 'Manual Admin balance adjustment').trim()
            },
            tx
          );
        }
      });
    } catch {
      return res.status(400).json({ error: 'Could not update user (check email uniqueness).' });
    }

    const updated = await db.get('SELECT * FROM users WHERE id = ?', targetId);
    emitToUsers([targetId], 'wallet_updated', { balanceUsd: Number(updated.balance_usd) });
    res.json({ user: await sanitizeUser(updated, { includePrivate: true }) });
  })
);

router.delete(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const targetId = Number(req.params.id);
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete the currently signed-in admin account.' });
    }
    await db.run('DELETE FROM users WHERE id = ?', targetId);
    res.json({ ok: true });
  })
);

router.get(
  '/deals',
  asyncHandler(async (req, res) => {
    const rows = await db.all('SELECT id FROM deals ORDER BY id DESC');
    const deals = await Promise.all(rows.map((r) => getEnrichedDeal(r.id)));
    res.json({ deals });
  })
);

router.get(
  '/deals/:id/credentials',
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const row = await db.get('SELECT * FROM deal_credentials WHERE deal_id = ?', dealId);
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
  })
);

router.put(
  '/deals/:id',
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const existing = await db.get('SELECT * FROM deals WHERE id = ?', dealId);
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

    await db.run(
      `UPDATE deals
       SET ig_handle = ?, platform = ?, status = ?, agreed_price_usd = ?, fee_percent = ?, fee_amount_usd = ?,
           buyer_total_usd = ?, seller_payout_usd = ?, notes = ?, admin_resolution_note = ?, updated_at = ?
       WHERE id = ?`,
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

    const updated = await getEnrichedDeal(dealId);
    emitToUsers(await getDealParticipants(updated), 'deal_updated', updated);
    res.json({ deal: updated });
  })
);

router.post(
  '/deals/:id/confirm-payment',
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (deal.status !== 'awaiting_payment') {
      return res.status(400).json({ error: `Cannot confirm payment in status "${deal.status}".` });
    }

    await db.run("UPDATE deals SET status = 'payment_received', updated_at = ? WHERE id = ?", nowIso(), dealId);

    const updated = await getEnrichedDeal(dealId);
    const sysMsg = await insertMessage({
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

    const participants = await getDealParticipants(updated);
    emitToUsers(participants, 'deal_message', sysMsg);
    emitToUsers(participants, 'deal_updated', updated);

    await Promise.all([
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
      }),
      createNotification({
        userId: updated.buyer_id,
        type: 'payment_confirmed',
        title: `Payment Confirmed (${updated.deal_code})`,
        body: `Admin confirmed your manual payment. Seller @${updated.seller_username} has been notified to submit the ${updated.platform || 'social media'} credentials.`,
        actionUrl: `/deals/${dealId}`
      })
    ]);

    res.json({ deal: updated });
  })
);

router.post(
  '/deals/:id/login-code',
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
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
    await db.run(
      `UPDATE deals
       SET admin_login_code = ?, admin_login_note = ?, admin_code_updated_at = ?,
           seller_code_status = '', updated_at = ?
       WHERE id = ?`,
      code,
      note,
      ts,
      ts,
      dealId
    );

    const [verification, targets] = await Promise.all([
      getLoginVerificationState(dealId),
      getAdminAndSellerIds(deal)
    ]);

    if (!clear) {
      const sysMsg = await insertMessage({
        threadType: 'deal_seller',
        threadId: dealId,
        senderId: req.user.id,
        body: `Admin posted Live Login Code for Seller: [ ${code} ]${
          note ? ` — "${note}"` : ''
        }. Enter this code in your ${deal.platform || 'Instagram'} app/prompt and click "I Entered / Approved It".`,
        isSystem: true
      });
      emitToUsers(targets, 'deal_message', sysMsg);

      await createNotification({
        userId: deal.seller_id,
        type: 'admin_login_code',
        title: `Enter Login Code ${code} (${deal.deal_code})`,
        body: `Admin needs you to type code ${code} on your ${deal.platform || 'Instagram'} account (${deal.ig_handle}) to allow login.${note ? ` Note: ${note}` : ''} Click to open Transfer page.`,
        actionUrl: `/transfer/${dealId}`
      });
    }

    emitToUsers(targets, 'login_code_updated', verification);
    res.json({ loginVerification: verification });
  })
);

router.post(
  '/deals/:id/release-credentials',
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    const creds = await db.get('SELECT * FROM deal_credentials WHERE deal_id = ?', dealId);
    if (!creds) {
      return res.status(400).json({ error: 'Seller has not submitted credentials yet.' });
    }

    const ts = nowIso();
    await db.run(
      'UPDATE deal_credentials SET released_to_buyer = 1, released_at = ? WHERE deal_id = ?',
      ts,
      dealId
    );
    await db.run("UPDATE deals SET status = 'credentials_released', updated_at = ? WHERE id = ?", ts, dealId);

    const updated = await getEnrichedDeal(dealId);
    const sysMsg = await insertMessage({
      threadType: 'deal_room',
      threadId: dealId,
      senderId: req.user.id,
      body: `Admin verified and RELEASED the ${updated.platform || 'social media'} credentials for ${updated.ig_handle} to Buyer (@${updated.buyer_username}). Buyer, please sign in, secure the account, and click "Confirm Account Received".`,
      isSystem: true
    });

    const participants = await getDealParticipants(updated);
    emitToUsers(participants, 'deal_message', sysMsg);
    emitToUsers(participants, 'deal_updated', updated);

    await createNotification({
      userId: updated.buyer_id,
      type: 'credentials_released',
      title: `Access Released — View Credentials for ${updated.ig_handle}`,
      body: `Admin released the verified login details for ${updated.deal_code}. Click to view credentials and confirm receipt.`,
      actionUrl: `/deals/${dealId}`
    });

    res.json({ deal: updated });
  })
);

router.post(
  '/deals/:id/complete',
  asyncHandler(async (req, res) => {
    try {
      const deal = await completeDealAndCreditSeller({
        dealId: Number(req.params.id),
        actorUserId: req.user.id,
        completionNote: String(req.body?.note || 'Completed by Admin')
      });
      res.json({ deal });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  })
);

router.post(
  '/deals/:id/cancel-refund',
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (deal.status === 'completed') {
      return res.status(400).json({ error: 'Completed deals cannot be cancelled.' });
    }

    const note = String(req.body?.note || 'Deal cancelled; manual refund handled in chat by Admin.').trim();
    await db.run(
      "UPDATE deals SET status = 'cancelled_refunded', admin_resolution_note = ?, updated_at = ? WHERE id = ?",
      note,
      nowIso(),
      dealId
    );

    const updated = await getEnrichedDeal(dealId);
    const sysMsg = await insertMessage({
      threadType: 'deal_room',
      threadId: dealId,
      senderId: req.user.id,
      body: `Deal ${updated.deal_code} CANCELLED / REFUNDED MANUALLY IN CHAT by Admin. Note: ${note}`,
      isSystem: true
    });

    const participants = await getDealParticipants(updated);
    emitToUsers(participants, 'deal_message', sysMsg);
    emitToUsers(participants, 'deal_updated', updated);

    await Promise.all(
      [updated.buyer_id, updated.seller_id].map((uid) =>
        createNotification({
          userId: uid,
          type: 'deal_cancelled',
          title: `Deal ${updated.deal_code} Cancelled & Refunded`,
          body: note,
          actionUrl: `/deals/${dealId}`
        })
      )
    );

    res.json({ deal: updated });
  })
);

router.get(
  '/withdrawals',
  asyncHandler(async (req, res) => {
    const withdrawals = await db.all(
      `SELECT w.*, u.username, u.email, u.display_name
       FROM withdrawals w
       JOIN users u ON u.id = w.user_id
       ORDER BY CASE WHEN w.status = 'pending' THEN 0 ELSE 1 END, w.id DESC`
    );
    res.json({ withdrawals });
  })
);

router.post(
  '/withdrawals/:id/process',
  asyncHandler(async (req, res) => {
    const withdrawalId = Number(req.params.id);
    const action = String(req.body?.action || '').trim().toLowerCase();
    const adminTxRef = String(req.body?.adminTxRef || '').trim();
    const adminNote = String(req.body?.adminNote || '').trim();

    if (!['paid', 'rejected'].includes(action)) {
      return res.status(400).json({ error: 'Action must be "paid" or "rejected".' });
    }

    const txResult = await db.transaction(async (tx) => {
      const withdrawalRow = await tx.get('SELECT * FROM withdrawals WHERE id = ?', withdrawalId);
      if (!withdrawalRow) {
        return { errorStatus: 404, error: 'Withdrawal request not found.' };
      }
      if (withdrawalRow.status !== 'pending') {
        return { errorStatus: 400, error: 'Withdrawal has already been processed.' };
      }

      const ts = nowIso();
      await tx.run(
        `UPDATE withdrawals
         SET status = ?, admin_tx_ref = ?, admin_note = ?, processed_at = ?
         WHERE id = ?`,
        action,
        adminTxRef,
        adminNote,
        ts,
        withdrawalId
      );

      let nextRefundedBalance = null;
      if (action === 'rejected') {
        const user = await tx.get('SELECT * FROM users WHERE id = ?', withdrawalRow.user_id);
        nextRefundedBalance = roundUsd(Number(user.balance_usd) + Number(withdrawalRow.amount_usd));
        await tx.run('UPDATE users SET balance_usd = ? WHERE id = ?', nextRefundedBalance, user.id);
        await addLedgerEntry(
          {
            userId: user.id,
            type: 'withdrawal_refund',
            amountUsd: Number(withdrawalRow.amount_usd),
            balanceAfterUsd: nextRefundedBalance,
            referenceId: `WD-${withdrawalId}`,
            description: `Withdrawal rejected & returned to balance${adminNote ? `: ${adminNote}` : ''}`
          },
          tx
        );
      }

      return { withdrawal: withdrawalRow, refundedBalance: nextRefundedBalance };
    });

    if (txResult.error) {
      return res.status(txResult.errorStatus).json({ error: txResult.error });
    }

    const { withdrawal, refundedBalance } = txResult;

    if (refundedBalance !== null) {
      emitToUsers([withdrawal.user_id], 'wallet_updated', { balanceUsd: refundedBalance });
    }

    await createNotification({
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

    const updated = await db.get('SELECT * FROM withdrawals WHERE id = ?', withdrawalId);
    res.json({ withdrawal: updated });
  })
);

router.get(
  '/reviews',
  asyncHandler(async (req, res) => {
    const reviews = await db.all(
      `SELECT r.*, reviewer.username AS reviewer_username, reviewee.username AS reviewee_username,
              COALESCE(d.deal_code, r.custom_deal_code, 'ADMIN-REV') AS deal_code,
              COALESCE(d.ig_handle, r.custom_handle, 'Account') AS ig_handle,
              COALESCE(d.platform, r.custom_platform, 'Social Media') AS platform
       FROM reviews r
       JOIN users reviewer ON reviewer.id = r.reviewer_id
       JOIN users reviewee ON reviewee.id = r.reviewee_id
       LEFT JOIN deals d ON d.id = r.deal_id
       ORDER BY r.id DESC`
    );
    res.json({ reviews });
  })
);

router.post(
  '/reviews',
  asyncHandler(async (req, res) => {
    const reviewerUsername = normalizeUsername(req.body?.reviewerUsername || '');
    const revieweeUsername = normalizeUsername(req.body?.revieweeUsername || '');
    const reviewerRole = ['buyer', 'seller'].includes(req.body?.reviewerRole)
      ? req.body.reviewerRole
      : 'buyer';
    const rating = Number(req.body?.rating);
    const comment = String(req.body?.comment || '').trim();
    const customPlatform = String(req.body?.platform || 'Instagram').trim();
    const customHandle = String(req.body?.handle || '@verified_page').trim();
    const customDealCode = String(
      req.body?.dealCode || `TR-${Math.floor(1000 + Math.random() * 9000)}`
    ).trim();
    const featured = req.body?.featuredOnHome !== false ? 1 : 0;

    const [reviewer, reviewee] = await Promise.all([
      db.get('SELECT id FROM users WHERE username = ?', reviewerUsername),
      db.get('SELECT id FROM users WHERE username = ?', revieweeUsername)
    ]);
    if (!reviewer || !reviewee) {
      return res.status(404).json({ error: 'Both reviewer and reviewee @usernames must exist.' });
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be 1–5.' });
    }
    if (!comment) {
      return res.status(400).json({ error: 'Review comment is required.' });
    }

    const ins = await db.run(
      `INSERT INTO reviews (deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, custom_platform, custom_handle, custom_deal_code, featured_on_home, created_at)
       VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

    const created = await db.get('SELECT * FROM reviews WHERE id = ?', Number(ins.lastInsertRowid));
    res.status(201).json({ review: created });
  })
);

router.get(
  '/backup',
  asyncHandler(async (req, res) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (isPostgres) {
      const [
        settings,
        users,
        directThreads,
        deals,
        dealCredentials,
        messages,
        reviews,
        balanceLedger,
        withdrawals,
        notifications,
        authLogs
      ] = await Promise.all([
        db.all('SELECT * FROM settings'),
        db.all('SELECT * FROM users ORDER BY id ASC'),
        db.all('SELECT * FROM direct_threads ORDER BY id ASC'),
        db.all('SELECT * FROM deals ORDER BY id ASC'),
        db.all('SELECT * FROM deal_credentials ORDER BY deal_id ASC'),
        db.all('SELECT * FROM messages ORDER BY id ASC'),
        db.all('SELECT * FROM reviews ORDER BY id ASC'),
        db.all('SELECT * FROM balance_ledger ORDER BY id ASC'),
        db.all('SELECT * FROM withdrawals ORDER BY id ASC'),
        db.all('SELECT * FROM notifications ORDER BY id ASC'),
        db.all('SELECT * FROM auth_logs ORDER BY id ASC')
      ]);

      const snapshot = {
        exportedAt: nowIso(),
        database: 'postgresql',
        tables: {
          settings,
          users,
          direct_threads: directThreads,
          deals,
          deal_credentials: dealCredentials,
          messages,
          reviews,
          balance_ledger: balanceLedger,
          withdrawals,
          notifications,
          auth_logs: authLogs
        }
      };

      const filename = `transferly-backup-${stamp}.json`;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(JSON.stringify(snapshot, null, 2));
    }

    const tmpFile = path.join(os.tmpdir(), `transferly-backup-${stamp}.db`);
    const escaped = tmpFile.replace(/'/g, "''");
    try {
      createSqliteBackupFile(escaped);
      res.download(tmpFile, `transferly-backup-${stamp}.db`, () => {
        fs.unlink(tmpFile, () => {});
      });
    } catch {
      res.status(500).json({ error: 'Could not create database backup.' });
    }
  })
);

router.put(
  '/reviews/:id',
  asyncHandler(async (req, res) => {
    const reviewId = Number(req.params.id);
    const existing = await db.get('SELECT * FROM reviews WHERE id = ?', reviewId);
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

    await db.run(
      'UPDATE reviews SET rating = ?, comment = ?, featured_on_home = ? WHERE id = ?',
      rating,
      comment,
      featured,
      reviewId
    );

    const updated = await db.get('SELECT * FROM reviews WHERE id = ?', reviewId);
    res.json({ review: updated });
  })
);

router.delete(
  '/reviews/:id',
  asyncHandler(async (req, res) => {
    await db.run('DELETE FROM reviews WHERE id = ?', Number(req.params.id));
    res.json({ ok: true });
  })
);

router.post(
  '/clear-demo',
  asyncHandler(async (req, res) => {
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM reviews WHERE is_demo = 1');
      await tx.run('DELETE FROM deals WHERE is_demo = 1');
      await tx.run("DELETE FROM users WHERE is_demo = 1 AND role != 'admin'");
    });
    res.json({ ok: true });
  })
);

export default router;
