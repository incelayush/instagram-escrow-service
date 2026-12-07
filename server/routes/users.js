import { Router } from 'express';
import bcrypt from 'bcryptjs';
import {
  addLedgerEntry,
  createNotification,
  db,
  getAdminUsers,
  getSettings,
  getUserStats,
  nowIso
} from '../db.js';
import {
  asyncHandler,
  isValidUsername,
  normalizeUsername,
  requireAuth,
  sanitizeUser
} from '../middleware.js';
import { emitToUsers } from '../realtime.js';

const router = Router();

router.get(
  '/search',
  asyncHandler(async (req, res) => {
    const q = normalizeUsername(req.query?.q || '');
    let rows;
    if (!q) {
      rows = await db.all(
        `SELECT * FROM users
         WHERE username IS NOT NULL AND role != 'admin'
         ORDER BY is_demo ASC, id DESC
         LIMIT 20`
      );
    } else {
      const like = `%${q}%`;
      rows = await db.all(
        `SELECT * FROM users
         WHERE username IS NOT NULL AND (LOWER(username) LIKE ? OR LOWER(display_name) LIKE ?)
         ORDER BY CASE WHEN LOWER(username) = ? THEN 0 WHEN LOWER(username) LIKE ? THEN 1 ELSE 2 END, id ASC
         LIMIT 25`,
        like,
        like,
        q,
        `${q}%`
      );
    }

    const users = await Promise.all(rows.map((u) => sanitizeUser(u)));
    res.json({ users });
  })
);

router.get(
  '/me/wallet',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [settings, withdrawals, ledger] = await Promise.all([
      getSettings(),
      db.all('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC', req.user.id),
      db.all('SELECT * FROM balance_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 50', req.user.id)
    ]);

    res.json({
      balanceUsd: Number(req.user.balance_usd || 0),
      minWithdrawalUsd: Number(settings.min_withdrawal_usd || 10),
      withdrawalSlaDays: Number(settings.withdrawal_sla_days || 7),
      withdrawals,
      ledger
    });
  })
);

router.post(
  '/me/withdraw',
  requireAuth,
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    const minWithdrawal = Number(settings.min_withdrawal_usd || 10);
    const slaDays = Number(settings.withdrawal_sla_days || 7);

    const amountUsd = Number(req.body?.amountUsd);
    const method = String(req.body?.method || '').trim().toLowerCase();
    const usdtNetwork = String(req.body?.usdtNetwork || '').trim().toUpperCase();
    const destination = String(req.body?.destination || '').trim();

    if (!Number.isFinite(amountUsd) || amountUsd < minWithdrawal) {
      return res.status(400).json({ error: `Minimum withdrawal amount is $${minWithdrawal}.` });
    }
    if (!['usdt', 'paypal'].includes(method)) {
      return res.status(400).json({ error: 'Withdrawal method must be USDT or PayPal.' });
    }
    if (method === 'usdt') {
      if (!['TRC-20', 'BEP-20', 'ERC-20'].includes(usdtNetwork)) {
        return res.status(400).json({ error: 'Select a valid USDT network (TRC-20, BEP-20, or ERC-20).' });
      }
      if (destination.length < 16) {
        return res.status(400).json({ error: 'Please enter a valid USDT wallet address.' });
      }
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination)) {
      return res.status(400).json({ error: 'Please enter a valid PayPal email address.' });
    }

    const roundedAmount = Math.round(amountUsd * 100) / 100;

    const txResult = await db.transaction(async (tx) => {
      const freshUser = await tx.get('SELECT * FROM users WHERE id = ?', req.user.id);
      if (Number(freshUser.balance_usd) < roundedAmount) {
        return { errorStatus: 400, error: 'Insufficient balance for this withdrawal.' };
      }

      const nextBalance = Math.round((Number(freshUser.balance_usd) - roundedAmount) * 100) / 100;
      await tx.run('UPDATE users SET balance_usd = ? WHERE id = ?', nextBalance, req.user.id);

      const wRes = await tx.run(
        `INSERT INTO withdrawals (user_id, amount_usd, method, usdt_network, destination, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        req.user.id,
        roundedAmount,
        method,
        method === 'usdt' ? usdtNetwork : null,
        destination,
        nowIso()
      );
      const nextWithdrawalId = Number(wRes.lastInsertRowid);

      await addLedgerEntry(
        {
          userId: req.user.id,
          type: 'withdrawal_request',
          amountUsd: -roundedAmount,
          balanceAfterUsd: nextBalance,
          referenceId: `WD-${nextWithdrawalId}`,
          description: `Withdrawal request via ${method.toUpperCase()}${method === 'usdt' ? ` (${usdtNetwork})` : ''} — manual payout within ${slaDays} days`
        },
        tx
      );

      return { withdrawalId: nextWithdrawalId, newBalance: nextBalance };
    });

    if (txResult.error) {
      return res.status(txResult.errorStatus).json({ error: txResult.error });
    }

    const { withdrawalId, newBalance } = txResult;

    const admins = await getAdminUsers();
    for (const admin of admins) {
      await createNotification({
        userId: admin.id,
        type: 'withdrawal_requested',
        title: `New Withdrawal Request ($${roundedAmount.toFixed(2)})`,
        body: `@${req.user.username} requested $${roundedAmount.toFixed(2)} via ${method.toUpperCase()} (${destination}).`,
        actionUrl: '/admin?tab=withdrawals'
      });
    }

    emitToUsers([req.user.id], 'wallet_updated', { balanceUsd: newBalance });

    const withdrawal = await db.get('SELECT * FROM withdrawals WHERE id = ?', withdrawalId);
    res.status(201).json({ withdrawal, balanceUsd: newBalance });
  })
);

router.put(
  '/me/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const displayName = String(req.body?.displayName ?? req.user.display_name).trim();
    const bio = String(req.body?.bio ?? req.user.bio).trim().slice(0, 320);
    const contactNote = String(req.body?.contactNote ?? req.user.contact_note).trim().slice(0, 160);
    const avatarColor = String(req.body?.avatarColor ?? req.user.avatar_color).trim();
    const requestedUsername = req.body?.username !== undefined ? normalizeUsername(req.body.username) : null;

    const stats = await getUserStats(req.user.id);
    let nextUsername = req.user.username;

    if (requestedUsername && requestedUsername !== req.user.username) {
      if (stats.totalDealsCount > 0 && req.user.role !== 'admin') {
        return res.status(400).json({
          error: 'Your @username is locked after your first deal to protect trade history integrity.'
        });
      }
      if (!isValidUsername(requestedUsername)) {
        return res.status(400).json({
          error: 'Username must be 3–24 characters using lowercase letters, numbers, or underscores.'
        });
      }
      const existing = await db.get(
        'SELECT id FROM users WHERE username = ? AND id != ?',
        requestedUsername,
        req.user.id
      );
      if (existing) {
        return res.status(409).json({ error: `Username @${requestedUsername} is already taken.` });
      }
      nextUsername = requestedUsername;
    }

    const safeColor = /^#[0-9A-Fa-f]{6}$/.test(avatarColor) ? avatarColor : req.user.avatar_color;

    await db.run(
      `UPDATE users
       SET username = ?, display_name = ?, bio = ?, contact_note = ?, avatar_color = ?
       WHERE id = ?`,
      nextUsername,
      displayName || nextUsername || 'Trader',
      bio,
      contactNote,
      safeColor,
      req.user.id
    );

    const updated = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
    res.json({ user: await sanitizeUser(updated, { includePrivate: true }) });
  })
);

router.post(
  '/me/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (!req.user.password_hash || !bcrypt.compareSync(currentPassword, req.user.password_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const hash = bcrypt.hashSync(newPassword, 10);
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, req.user.id);
    res.json({ ok: true });
  })
);

router.get(
  '/:username',
  asyncHandler(async (req, res) => {
    const username = normalizeUsername(req.params.username);
    const user = await db.get('SELECT * FROM users WHERE username = ?', username);
    if (!user) {
      return res.status(404).json({ error: `Trader @${username} not found.` });
    }

    const [reviews, rawDealHistory, profile] = await Promise.all([
      db.all(
        `SELECT r.id, r.rating, r.comment, r.reviewer_role, r.created_at,
                reviewer.username AS reviewer_username, reviewer.display_name AS reviewer_name,
                reviewer.avatar_color AS reviewer_color,
                COALESCE(d.deal_code, r.custom_deal_code, 'ADMIN-REV') AS deal_code,
                COALESCE(d.ig_handle, r.custom_handle, 'Account') AS ig_handle,
                COALESCE(d.platform, r.custom_platform, 'Social Media') AS platform
         FROM reviews r
         JOIN users reviewer ON reviewer.id = r.reviewer_id
         LEFT JOIN deals d ON d.id = r.deal_id
         WHERE r.reviewee_id = ?
         ORDER BY r.id DESC`,
        user.id
      ),
      db.all(
        `SELECT d.id, d.deal_code, d.ig_handle, d.platform, d.agreed_price_usd, d.status, d.created_at, d.completed_at,
                buyer.username AS buyer_username,
                seller.username AS seller_username
         FROM deals d
         JOIN users buyer ON buyer.id = d.buyer_id
         JOIN users seller ON seller.id = d.seller_id
         WHERE (d.buyer_id = ? OR d.seller_id = ?) AND d.status IN ('completed', 'cancelled_refunded')
         ORDER BY d.id DESC
         LIMIT 30`,
        user.id,
        user.id
      ),
      sanitizeUser(user)
    ]);

    const dealHistory = rawDealHistory.map((d) => ({
      ...d,
      roleInDeal: d.buyer_username === user.username ? 'buyer' : 'seller',
      counterpartyUsername: d.buyer_username === user.username ? d.seller_username : d.buyer_username
    }));

    res.json({
      profile,
      reviews,
      dealHistory
    });
  })
);

export default router;
