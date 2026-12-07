import { Router } from 'express';
import { decryptCredentials, encryptCredentials } from '../crypto.js';
import { createNotification, db, getAdminUsers, getSettings, nowIso } from '../db.js';
import {
  completeDealAndCreditSeller,
  getAdminAndSellerIds,
  getDealParticipants,
  getEnrichedDeal,
  getLoginVerificationState,
  insertMessage,
  listThreadMessages,
  roundUsd
} from '../escrowService.js';
import { asyncHandler, normalizeUsername, requireAuth } from '../middleware.js';
import { emitToUsers } from '../realtime.js';

const router = Router();

function canViewDeal(deal, user) {
  return user.role === 'admin' || deal.buyer_id === user.id || deal.seller_id === user.id;
}

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    let rows;
    if (req.user.role === 'admin') {
      rows = await db.all('SELECT id FROM deals ORDER BY id DESC');
    } else {
      rows = await db.all(
        'SELECT id FROM deals WHERE buyer_id = ? OR seller_id = ? ORDER BY id DESC',
        req.user.id,
        req.user.id
      );
    }
    const deals = await Promise.all(rows.map((r) => getEnrichedDeal(r.id)));
    res.json({ deals });
  })
);

router.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const counterpartyUsername = normalizeUsername(req.body?.counterpartyUsername || '');
    const myRole = String(req.body?.myRole || '').trim().toLowerCase();
    const platform = String(req.body?.platform || 'Instagram').trim().slice(0, 40) || 'Instagram';
    const rawHandle = String(req.body?.igHandle || '').trim();
    const igHandle = rawHandle.startsWith('@') || rawHandle.includes('/') ? rawHandle : `@${rawHandle}`;
    const agreedPriceUsd = roundUsd(req.body?.agreedPriceUsd);
    const notes = String(req.body?.notes || '').trim().slice(0, 500);

    if (!req.user.username) {
      return res.status(400).json({ error: 'Please choose your @username before creating a deal.' });
    }
    if (!['buyer', 'seller'].includes(myRole)) {
      return res.status(400).json({ error: 'Please specify whether you are the buyer or seller.' });
    }
    if (!counterpartyUsername) {
      return res.status(400).json({ error: 'Counterparty @username is required.' });
    }
    if (rawHandle.length < 2) {
      return res.status(400).json({ error: `Please enter the ${platform} account handle or channel being traded.` });
    }
    if (!Number.isFinite(agreedPriceUsd) || agreedPriceUsd < 5) {
      return res.status(400).json({ error: 'Agreed price must be at least $5.00.' });
    }

    const counterparty = await db.get('SELECT * FROM users WHERE username = ?', counterpartyUsername);
    if (!counterparty) {
      return res.status(404).json({ error: `Trader @${counterpartyUsername} not found.` });
    }
    if (counterparty.id === req.user.id) {
      return res.status(400).json({ error: 'You cannot create an escrow deal with yourself.' });
    }
    if (counterparty.role === 'admin') {
      return res.status(400).json({ error: 'Escrow Admin acts as middleman, not a buyer or seller.' });
    }

    const buyer = myRole === 'buyer' ? req.user : counterparty;
    const seller = myRole === 'seller' ? req.user : counterparty;

    const settings = await getSettings();
    const feePercent = Number(settings.escrow_fee_percent || 0);
    const feeAmountUsd = roundUsd(agreedPriceUsd * (feePercent / 100));
    const buyerTotalUsd = roundUsd(agreedPriceUsd + feeAmountUsd);
    const sellerPayoutUsd = agreedPriceUsd;

    const ts = nowIso();
    const tempCode = `TEMP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const insertRes = await db.run(
      `INSERT INTO deals (deal_code, buyer_id, seller_id, ig_handle, platform, agreed_price_usd, fee_percent, fee_amount_usd, buyer_total_usd, seller_payout_usd, buyer_pays_fee, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'awaiting_payment', ?, ?, ?)`,
      tempCode,
      buyer.id,
      seller.id,
      igHandle,
      platform,
      agreedPriceUsd,
      feePercent,
      feeAmountUsd,
      buyerTotalUsd,
      sellerPayoutUsd,
      notes,
      ts,
      ts
    );

    const dealId = Number(insertRes.lastInsertRowid);
    const finalCode = `TR-${1000 + dealId}`;
    await db.run('UPDATE deals SET deal_code = ? WHERE id = ?', finalCode, dealId);

    const [deal, admins] = await Promise.all([getEnrichedDeal(dealId), getAdminUsers()]);
    const systemActorId = admins[0]?.id || req.user.id;

    await Promise.all([
      insertMessage({
        threadType: 'deal_room',
        threadId: dealId,
        senderId: systemActorId,
        body: `Escrow Deal ${finalCode} opened for ${platform} (${igHandle}) at $${agreedPriceUsd.toFixed(
          2
        )}. Buyer (@${buyer.username}) is paying the ${feePercent}% escrow fee ($${feeAmountUsd.toFixed(
          2
        )}), so Seller (@${seller.username}) will receive 100% ($${sellerPayoutUsd.toFixed(2)}) upon completion.`,
        isSystem: true
      }),
      insertMessage({
        threadType: 'deal_payment',
        threadId: dealId,
        senderId: systemActorId,
        body: `Private Buyer ↔ Admin Chat for ${finalCode} (${platform}): Total due from Buyer @${buyer.username} is $${buyerTotalUsd.toFixed(
          2
        )} ($${agreedPriceUsd.toFixed(2)} account price + $${feeAmountUsd.toFixed(
          2
        )} escrow fee). Message @${admins[0]?.username || 'escrow_admin'} privately here to pay manually.`,
        isSystem: true
      }),
      insertMessage({
        threadType: 'deal_seller',
        threadId: dealId,
        senderId: systemActorId,
        body: `Private Seller ↔ Admin Chat for ${finalCode} (${platform}): Only you (@${seller.username}) and Escrow Admin can see messages here. Use this private chat to ask questions or coordinate account handover & payout.`,
        isSystem: true
      }),
      createNotification({
        userId: seller.id,
        type: 'deal_created',
        title: `New Deal ${finalCode} — Buyer Is Paying the Escrow Fee`,
        body: `@${buyer.username} & you have a ${platform} escrow deal for ${igHandle} ($${agreedPriceUsd.toFixed(
          2
        )}). Buyer is paying the ${feePercent}% escrow fee — you will receive the full $${sellerPayoutUsd.toFixed(
          2
        )} once Buyer pays Admin and transfer completes.`,
        actionUrl: `/deals/${dealId}`
      }),
      createNotification({
        userId: buyer.id,
        type: 'deal_created',
        title: `Deal ${finalCode} Created — Message Admin to Pay $${buyerTotalUsd.toFixed(2)}`,
        body: `Open the Deal Payment Chat to message Admin directly and complete your manual payment of $${buyerTotalUsd.toFixed(
          2
        )} (includes ${feePercent}% fee).`,
        actionUrl: `/deals/${dealId}`
      }),
      ...admins.map((admin) =>
        createNotification({
          userId: admin.id,
          type: 'deal_created',
          title: `New Escrow Deal ${finalCode} (${platform} · $${buyerTotalUsd.toFixed(2)})`,
          body: `Buyer @${buyer.username} & Seller @${seller.username} opened a ${platform} deal for ${igHandle}. Awaiting manual payment in chat.`,
          actionUrl: `/deals/${dealId}`
        })
      )
    ]);

    emitToUsers(await getDealParticipants(deal), 'deal_updated', deal);
    res.status(201).json({ deal });
  })
);

router.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (!canViewDeal(deal, req.user)) {
      return res.status(403).json({ error: 'Access denied to this deal.' });
    }

    const canSeePaymentChat = req.user.role === 'admin' || req.user.id === deal.buyer_id;
    const canSeeSellerChat = req.user.role === 'admin' || req.user.id === deal.seller_id;

    const [
      roomMessages,
      paymentMessages,
      sellerMessages,
      credsRow,
      reviews,
      settings,
      loginVerification
    ] = await Promise.all([
      listThreadMessages('deal_room', dealId),
      canSeePaymentChat ? listThreadMessages('deal_payment', dealId) : Promise.resolve([]),
      canSeeSellerChat ? listThreadMessages('deal_seller', dealId) : Promise.resolve([]),
      db.get('SELECT * FROM deal_credentials WHERE deal_id = ?', dealId),
      db.all(
        `SELECT r.*, u.username AS reviewer_username
         FROM reviews r
         JOIN users u ON u.id = r.reviewer_id
         WHERE r.deal_id = ?`,
        dealId
      ),
      getSettings(),
      canSeeSellerChat ? getLoginVerificationState(dealId) : Promise.resolve(null)
    ]);

    let credentials = null;
    if (credsRow) {
      const canDecrypt =
        req.user.role === 'admin' ||
        req.user.id === deal.seller_id ||
        (req.user.id === deal.buyer_id && Boolean(credsRow.released_to_buyer));

      if (canDecrypt) {
        try {
          credentials = decryptCredentials(credsRow.encrypted_payload, credsRow.iv, credsRow.auth_tag);
        } catch {
          credentials = null;
        }
      }
    }

    res.json({
      deal,
      roomMessages,
      paymentMessages,
      sellerMessages,
      canSeePaymentChat,
      canSeeSellerChat,
      loginVerification,
      credentials,
      reviews,
      paymentInstructions: settings.payment_instructions
    });
  })
);

router.post(
  '/:id/messages',
  requireAuth,
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const channel = String(req.body?.channel || 'room').trim().toLowerCase();
    const body = String(req.body?.body || '').trim();

    if (!body) {
      return res.status(400).json({ error: 'Message text cannot be empty.' });
    }
    if (!['room', 'payment', 'seller'].includes(channel)) {
      return res.status(400).json({ error: 'Invalid deal message channel.' });
    }

    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (!canViewDeal(deal, req.user)) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    if (channel === 'payment' && req.user.role !== 'admin' && req.user.id !== deal.buyer_id) {
      return res.status(403).json({ error: 'Buyer payment chat is private between Buyer and Escrow Admin.' });
    }
    if (channel === 'seller' && req.user.role !== 'admin' && req.user.id !== deal.seller_id) {
      return res.status(403).json({ error: 'Seller chat is private between Seller and Escrow Admin.' });
    }

    const threadType =
      channel === 'payment' ? 'deal_payment' : channel === 'seller' ? 'deal_seller' : 'deal_room';
    const msg = await insertMessage({
      threadType,
      threadId: dealId,
      senderId: req.user.id,
      body
    });

    const admins = (await getAdminUsers()).map((a) => a.id);
    const targets =
      channel === 'payment'
        ? [...new Set([deal.buyer_id, ...admins])]
        : channel === 'seller'
          ? [...new Set([deal.seller_id, ...admins])]
          : await getDealParticipants(deal);

    emitToUsers(targets, 'deal_message', msg);

    const channelLabel =
      channel === 'payment'
        ? 'Buyer Private Chat'
        : channel === 'seller'
          ? 'Seller Private Chat'
          : 'Deal Group Chat';

    await Promise.all(
      targets
        .filter((targetId) => targetId !== req.user.id)
        .map((targetId) =>
          createNotification({
            userId: targetId,
            type: 'new_message',
            title: `${deal.deal_code} (${channelLabel}) — @${req.user.username}`,
            body: body.length > 90 ? `${body.slice(0, 90)}…` : body,
            actionUrl: `/deals/${dealId}`
          })
        )
    );

    res.status(201).json({ message: msg });
  })
);

router.post(
  '/:id/submit-credentials',
  requireAuth,
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (deal.seller_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the seller can submit account credentials.' });
    }
    if (!['payment_received', 'credentials_submitted', 'credentials_released'].includes(deal.status)) {
      return res.status(400).json({
        error: 'Credentials can only be submitted after Admin confirms payment is received.'
      });
    }

    const igHandle = String(req.body?.igHandle || deal.ig_handle).trim();
    const igPassword = String(req.body?.igPassword || '').trim();
    const originalEmail = String(req.body?.originalEmail || '').trim();
    const emailPassword = String(req.body?.emailPassword || '').trim();
    const twoFaCodes = String(req.body?.twoFaCodes || '').trim();
    const recoveryNotes = String(req.body?.recoveryNotes || '').trim();

    if (!igHandle || !igPassword) {
      return res.status(400).json({
        error: 'Account handle and account login password are required.'
      });
    }

    const encrypted = encryptCredentials({
      igHandle,
      igPassword,
      originalEmail,
      emailPassword,
      twoFaCodes,
      recoveryNotes
    });

    const ts = nowIso();
    await db.run(
      `INSERT INTO deal_credentials (deal_id, encrypted_payload, iv, auth_tag, submitted_by, submitted_at, released_to_buyer)
       VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(deal_id) DO UPDATE SET
         encrypted_payload = excluded.encrypted_payload,
         iv = excluded.iv,
         auth_tag = excluded.auth_tag,
         submitted_by = excluded.submitted_by,
         submitted_at = excluded.submitted_at`,
      dealId,
      encrypted.encryptedPayload,
      encrypted.iv,
      encrypted.authTag,
      req.user.id,
      ts
    );

    const nextStatus = deal.status === 'payment_received' ? 'credentials_submitted' : deal.status;
    await db.run('UPDATE deals SET status = ?, updated_at = ? WHERE id = ?', nextStatus, ts, dealId);

    const updatedDeal = await getEnrichedDeal(dealId);
    const sysMsg = await insertMessage({
      threadType: 'deal_room',
      threadId: dealId,
      senderId: req.user.id,
      body: `Seller @${updatedDeal.seller_username} submitted encrypted ${updatedDeal.platform} login credentials for ${igHandle}. Admin is now verifying access before releasing to Buyer.`,
      isSystem: true
    });

    const participants = await getDealParticipants(updatedDeal);
    emitToUsers(participants, 'deal_message', sysMsg);
    emitToUsers(participants, 'deal_updated', updatedDeal);

    const admins = await getAdminUsers();
    await Promise.all([
      ...admins.map((admin) =>
        createNotification({
          userId: admin.id,
          type: 'credentials_submitted',
          title: `Credentials Submitted for ${updatedDeal.deal_code}`,
          body: `Seller @${updatedDeal.seller_username} submitted encrypted ${updatedDeal.platform} login details for ${igHandle}. Inspect and release to Buyer.`,
          actionUrl: `/deals/${dealId}`
        })
      ),
      createNotification({
        userId: updatedDeal.buyer_id,
        type: 'credentials_submitted',
        title: `Seller Submitted Credentials (${updatedDeal.deal_code})`,
        body: `Escrow Admin is verifying the ${updatedDeal.platform} login access for ${igHandle} before releasing it to you.`,
        actionUrl: `/deals/${dealId}`
      })
    ]);

    res.json({ deal: updatedDeal });
  })
);

router.post(
  '/:id/confirm-login-code',
  requireAuth,
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (deal.seller_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the seller or admin can update verification code status.' });
    }

    const action = String(req.body?.action || 'approved').trim().toLowerCase();
    const otpCode = String(req.body?.otpCode || '').trim().slice(0, 64);

    if (!['approved', 'otp'].includes(action)) {
      return res.status(400).json({ error: 'Action must be "approved" or "otp".' });
    }
    if (action === 'otp' && !otpCode) {
      return res.status(400).json({ error: 'Please enter the OTP code received on your device.' });
    }

    const ts = nowIso();
    if (action === 'approved') {
      await db.run(
        "UPDATE deals SET seller_code_status = 'approved', seller_code_updated_at = ?, updated_at = ? WHERE id = ?",
        ts,
        ts,
        dealId
      );
    } else {
      await db.run(
        "UPDATE deals SET seller_otp_code = ?, seller_code_status = 'otp_sent', seller_code_updated_at = ?, updated_at = ? WHERE id = ?",
        otpCode,
        ts,
        ts,
        dealId
      );
    }

    const [verification, targets, admins] = await Promise.all([
      getLoginVerificationState(dealId),
      getAdminAndSellerIds(deal),
      getAdminUsers()
    ]);

    const sysMsg = await insertMessage({
      threadType: 'deal_seller',
      threadId: dealId,
      senderId: req.user.id,
      body:
        action === 'approved'
          ? `Seller @${deal.seller_username} confirmed: "I entered / approved the login code." Admin can proceed with login now.`
          : `Seller @${deal.seller_username} sent OTP / verification code for Admin: ${otpCode}`,
      isSystem: true
    });

    emitToUsers(targets, 'deal_message', sysMsg);
    emitToUsers(targets, 'login_code_updated', verification);

    await Promise.all(
      admins.map((admin) =>
        createNotification({
          userId: admin.id,
          type: 'seller_login_code_reply',
          title:
            action === 'approved'
              ? `Seller Approved Login (${deal.deal_code})`
              : `Seller Sent OTP (${deal.deal_code}): ${otpCode}`,
          body:
            action === 'approved'
              ? `@${deal.seller_username} entered/approved the login code for ${deal.ig_handle}.`
              : `@${deal.seller_username} replied with OTP code: ${otpCode}`,
          actionUrl: `/deals/${dealId}`
        })
      )
    );

    res.json({ loginVerification: verification });
  })
);

router.post(
  '/:id/confirm-access',
  requireAuth,
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (deal.buyer_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the buyer can confirm account access received.' });
    }
    if (deal.status !== 'credentials_released') {
      return res.status(400).json({
        error: 'Credentials must be released by Admin before confirming receipt.'
      });
    }

    const updatedDeal = await completeDealAndCreditSeller({
      dealId,
      actorUserId: req.user.id
    });
    res.json({ deal: updatedDeal });
  })
);

router.post(
  '/:id/dispute',
  requireAuth,
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      return res.status(400).json({ error: 'Please explain the dispute reason.' });
    }

    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (!canViewDeal(deal, req.user)) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    if (['completed', 'cancelled_refunded'].includes(deal.status)) {
      return res.status(400).json({ error: 'Closed deals cannot be disputed.' });
    }

    await db.run(
      `UPDATE deals SET status = 'disputed', dispute_reason = ?, dispute_opened_by = ?, updated_at = ? WHERE id = ?`,
      reason,
      req.user.id,
      nowIso(),
      dealId
    );

    const updatedDeal = await getEnrichedDeal(dealId);
    const sysMsg = await insertMessage({
      threadType: 'deal_room',
      threadId: dealId,
      senderId: req.user.id,
      body: `DISPUTE OPENED by @${req.user.username}: "${reason}". Escrow Admin will review and either complete or manually refund the buyer in chat.`,
      isSystem: true
    });

    const participants = await getDealParticipants(updatedDeal);
    emitToUsers(participants, 'deal_message', sysMsg);
    emitToUsers(participants, 'deal_updated', updatedDeal);

    await Promise.all(
      participants
        .filter((uid) => uid !== req.user.id)
        .map((uid) =>
          createNotification({
            userId: uid,
            type: 'dispute_opened',
            title: `Dispute Opened on ${updatedDeal.deal_code}`,
            body: `@${req.user.username} opened a dispute: ${reason}`,
            actionUrl: `/deals/${dealId}`
          })
        )
    );

    res.json({ deal: updatedDeal });
  })
);

router.post(
  '/:id/review',
  requireAuth,
  asyncHandler(async (req, res) => {
    const dealId = Number(req.params.id);
    const rating = Number(req.body?.rating);
    const comment = String(req.body?.comment || '').trim();

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be between 1 and 5 stars.' });
    }
    if (comment.length < 4) {
      return res.status(400).json({ error: 'Please write a short review comment.' });
    }

    const deal = await getEnrichedDeal(dealId);
    if (!deal) {
      return res.status(404).json({ error: 'Deal not found.' });
    }
    if (deal.status !== 'completed') {
      return res.status(400).json({ error: 'Reviews can only be submitted after the deal is completed.' });
    }
    if (req.user.id !== deal.buyer_id && req.user.id !== deal.seller_id) {
      return res.status(403).json({ error: 'Only the buyer and seller of this deal can review.' });
    }

    const reviewerRole = req.user.id === deal.buyer_id ? 'buyer' : 'seller';
    const revieweeId = req.user.id === deal.buyer_id ? deal.seller_id : deal.buyer_id;

    const existing = await db.get(
      'SELECT id FROM reviews WHERE deal_id = ? AND reviewer_id = ?',
      dealId,
      req.user.id
    );
    if (existing) {
      return res.status(409).json({ error: 'You already submitted a review for this deal.' });
    }

    const resInsert = await db.run(
      `INSERT INTO reviews (deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, featured_on_home, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      dealId,
      req.user.id,
      revieweeId,
      reviewerRole,
      rating,
      comment.slice(0, 600),
      nowIso()
    );

    await createNotification({
      userId: revieweeId,
      type: 'new_review',
      title: `New ${rating}-Star Review from @${req.user.username}`,
      body: comment.slice(0, 100),
      actionUrl: `/u/${reviewerRole === 'buyer' ? deal.seller_username : deal.buyer_username}`
    });

    const review = await db.get('SELECT * FROM reviews WHERE id = ?', Number(resInsert.lastInsertRowid));
    res.status(201).json({ review });
  })
);

export default router;
