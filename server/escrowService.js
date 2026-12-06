import { addLedgerEntry, createNotification, db, getAdminUsers, nowIso } from './db.js';
import { emitToUsers } from './realtime.js';

export function roundUsd(n) {
  return Math.round(Number(n) * 100) / 100;
}

export function getDealParticipants(deal) {
  const admins = getAdminUsers().map((a) => a.id);
  return [...new Set([deal.buyer_id, deal.seller_id, ...admins])];
}

export function getEnrichedDeal(dealId) {
  return db
    .prepare(
      `SELECT d.id, d.deal_code, d.buyer_id, d.seller_id, d.ig_handle, d.platform,
              d.agreed_price_usd, d.fee_percent, d.fee_amount_usd, d.buyer_total_usd,
              d.seller_payout_usd, d.buyer_pays_fee, d.status, d.notes,
              d.dispute_reason, d.dispute_opened_by, d.admin_resolution_note,
              d.is_demo, d.created_at, d.updated_at, d.completed_at,
              b.username AS buyer_username, b.display_name AS buyer_display_name, b.avatar_color AS buyer_avatar_color,
              s.username AS seller_username, s.display_name AS seller_display_name, s.avatar_color AS seller_avatar_color,
              dc.submitted_at AS creds_submitted_at, dc.released_to_buyer AS creds_released_to_buyer, dc.released_at AS creds_released_at
       FROM deals d
       JOIN users b ON b.id = d.buyer_id
       JOIN users s ON s.id = d.seller_id
       LEFT JOIN deal_credentials dc ON dc.deal_id = d.id
       WHERE d.id = ?`
    )
    .get(dealId);
}

export function getLoginVerificationState(dealId) {
  const row = db
    .prepare(
      `SELECT id AS dealId, admin_login_code AS adminLoginCode, admin_login_note AS adminLoginNote,
              admin_code_updated_at AS adminCodeUpdatedAt, seller_otp_code AS sellerOtpCode,
              seller_code_status AS sellerCodeStatus, seller_code_updated_at AS sellerCodeUpdatedAt
       FROM deals WHERE id = ?`
    )
    .get(dealId);
  return row || null;
}

export function getAdminAndSellerIds(deal) {
  const admins = getAdminUsers().map((a) => a.id);
  return [...new Set([deal.seller_id, ...admins])];
}

export function insertMessage({ threadType, threadId, senderId, body, isSystem = false }) {
  const createdAt = nowIso();
  const res = db
    .prepare(
      `INSERT INTO messages (thread_type, thread_id, sender_id, body, is_system, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(threadType, threadId, senderId, body, isSystem ? 1 : 0, createdAt);

  const msg = db
    .prepare(
      `SELECT m.*, u.username AS sender_username, u.display_name AS sender_display_name, u.role AS sender_role
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.id = ?`
    )
    .get(Number(res.lastInsertRowid));

  return {
    id: msg.id,
    threadType: msg.thread_type,
    threadId: msg.thread_id,
    senderId: msg.sender_id,
    senderUsername: msg.sender_username,
    senderDisplayName: msg.sender_display_name,
    senderRole: msg.sender_role,
    body: msg.body,
    isSystem: Boolean(msg.is_system),
    createdAt: msg.created_at
  };
}

export function listThreadMessages(threadType, threadId) {
  return db
    .prepare(
      `SELECT m.*, u.username AS sender_username, u.display_name AS sender_display_name, u.role AS sender_role
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.thread_type = ? AND m.thread_id = ?
       ORDER BY m.id ASC`
    )
    .all(threadType, threadId)
    .map((msg) => ({
      id: msg.id,
      threadType: msg.thread_type,
      threadId: msg.thread_id,
      senderId: msg.sender_id,
      senderUsername: msg.sender_username,
      senderDisplayName: msg.sender_display_name,
      senderRole: msg.sender_role,
      body: msg.body,
      isSystem: Boolean(msg.is_system),
      createdAt: msg.created_at
    }));
}

export function completeDealAndCreditSeller({ dealId, actorUserId, completionNote = '' }) {
  let updatedDeal;
  let newSellerBalance;

  db.exec('BEGIN IMMEDIATE');
  try {
    const deal = db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      db.exec('ROLLBACK');
      throw new Error('Deal not found');
    }
    if (deal.status === 'completed') {
      db.exec('ROLLBACK');
      throw new Error('Deal is already completed');
    }
    if (deal.status === 'cancelled_refunded') {
      db.exec('ROLLBACK');
      throw new Error('Cancelled deals cannot be completed');
    }

    const seller = db.prepare('SELECT * FROM users WHERE id = ?').get(deal.seller_id);
    newSellerBalance = roundUsd(Number(seller.balance_usd) + Number(deal.seller_payout_usd));
    const ts = nowIso();

    db.prepare(
      `UPDATE deals
       SET status = 'completed',
           completed_at = ?,
           updated_at = ?,
           admin_resolution_note = CASE WHEN ? != '' THEN ? ELSE admin_resolution_note END
       WHERE id = ?`
    ).run(ts, ts, completionNote, completionNote, dealId);

    db.prepare('UPDATE users SET balance_usd = ? WHERE id = ?').run(newSellerBalance, seller.id);

    addLedgerEntry({
      userId: seller.id,
      type: 'deal_credit',
      amountUsd: Number(deal.seller_payout_usd),
      balanceAfterUsd: newSellerBalance,
      referenceId: deal.deal_code,
      description: `Escrow payout for ${deal.platform || 'Social'} ${deal.ig_handle} (100% of agreed price — buyer paid ${deal.fee_percent}% fee)`
    });

    db.exec('COMMIT');
    updatedDeal = getEnrichedDeal(dealId);
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore if already rolled back
    }
    throw err;
  }

  const sysMsg = insertMessage({
    threadType: 'deal_room',
    threadId: dealId,
    senderId: actorUserId,
    body: `Deal ${updatedDeal.deal_code} marked COMPLETED! $${Number(updatedDeal.seller_payout_usd).toFixed(
      2
    )} has been credited to @${updatedDeal.seller_username}'s Balance. Both buyer and seller can now leave verified reviews.`,
    isSystem: true
  });

  const participants = getDealParticipants(updatedDeal);
  emitToUsers(participants, 'deal_message', sysMsg);
  emitToUsers(participants, 'deal_updated', updatedDeal);
  emitToUsers([updatedDeal.seller_id], 'wallet_updated', { balanceUsd: newSellerBalance });

  createNotification({
    userId: updatedDeal.seller_id,
    type: 'deal_completed',
    title: `Deal Completed — $${Number(updatedDeal.seller_payout_usd).toFixed(2)} Added to Balance`,
    body: `${updatedDeal.deal_code} (${updatedDeal.platform || 'Social'}: ${updatedDeal.ig_handle}) is complete! Your full $${Number(
      updatedDeal.seller_payout_usd
    ).toFixed(2)} payout is now in your Balance (ready to withdraw via USDT or PayPal).`,
    actionUrl: `/deals/${updatedDeal.id}`
  });

  createNotification({
    userId: updatedDeal.buyer_id,
    type: 'deal_completed',
    title: `Deal Completed — Leave a Review for @${updatedDeal.seller_username}`,
    body: `${updatedDeal.deal_code} (${updatedDeal.platform || 'Social'}: ${updatedDeal.ig_handle}) is finalized. Please rate your experience with @${updatedDeal.seller_username}.`,
    actionUrl: `/deals/${updatedDeal.id}`
  });

  return updatedDeal;
}
