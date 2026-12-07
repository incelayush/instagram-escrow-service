import { Router } from 'express';
import { createNotification, db, nowIso } from '../db.js';
import { insertMessage, listThreadMessages } from '../escrowService.js';
import { asyncHandler, normalizeUsername, requireAuth, sanitizeUser } from '../middleware.js';
import { emitToUsers } from '../realtime.js';

const router = Router();

async function formatThreadForUser(thread, currentUserId) {
  const otherId = thread.user1_id === currentUserId ? thread.user2_id : thread.user1_id;
  const [otherUser, lastMsg] = await Promise.all([
    db.get('SELECT * FROM users WHERE id = ?', otherId),
    db.get(
      `SELECT body, created_at, sender_id FROM messages
       WHERE thread_type = 'direct' AND thread_id = ?
       ORDER BY id DESC LIMIT 1`,
      thread.id
    )
  ]);

  return {
    id: thread.id,
    updatedAt: thread.updated_at,
    counterparty: await sanitizeUser(otherUser),
    lastMessage: lastMsg || null
  };
}

router.get(
  '/threads',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rows = await db.all(
      `SELECT * FROM direct_threads
       WHERE user1_id = ? OR user2_id = ?
       ORDER BY updated_at DESC`,
      req.user.id,
      req.user.id
    );

    const threads = await Promise.all(rows.map((t) => formatThreadForUser(t, req.user.id)));
    res.json({ threads });
  })
);

router.post(
  '/direct',
  requireAuth,
  asyncHandler(async (req, res) => {
    const targetUsername = normalizeUsername(req.body?.username || '');
    if (!targetUsername) {
      return res.status(400).json({ error: 'Target @username is required.' });
    }

    const targetUser = await db.get('SELECT * FROM users WHERE username = ?', targetUsername);
    if (!targetUser) {
      return res.status(404).json({ error: `User @${targetUsername} not found.` });
    }
    if (targetUser.id === req.user.id) {
      return res.status(400).json({ error: 'You cannot start a direct chat with yourself.' });
    }

    const user1Id = Math.min(req.user.id, targetUser.id);
    const user2Id = Math.max(req.user.id, targetUser.id);

    let thread = await db.get(
      'SELECT * FROM direct_threads WHERE user1_id = ? AND user2_id = ?',
      user1Id,
      user2Id
    );

    if (!thread) {
      const resInsert = await db.run(
        'INSERT INTO direct_threads (user1_id, user2_id, updated_at) VALUES (?, ?, ?)',
        user1Id,
        user2Id,
        nowIso()
      );
      thread = await db.get('SELECT * FROM direct_threads WHERE id = ?', Number(resInsert.lastInsertRowid));
    }

    const [formattedThread, messages] = await Promise.all([
      formatThreadForUser(thread, req.user.id),
      listThreadMessages('direct', thread.id)
    ]);
    res.json({ thread: formattedThread, messages });
  })
);

router.get(
  '/direct/:threadId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const threadId = Number(req.params.threadId);
    const thread = await db.get('SELECT * FROM direct_threads WHERE id = ?', threadId);
    if (!thread) {
      return res.status(404).json({ error: 'Chat thread not found.' });
    }
    if (thread.user1_id !== req.user.id && thread.user2_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied to this conversation.' });
    }

    const [formattedThread, messages] = await Promise.all([
      formatThreadForUser(thread, req.user.id),
      listThreadMessages('direct', threadId)
    ]);
    res.json({ thread: formattedThread, messages });
  })
);

router.post(
  '/direct/:threadId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const threadId = Number(req.params.threadId);
    const body = String(req.body?.body || '').trim();
    if (!body) {
      return res.status(400).json({ error: 'Message text cannot be empty.' });
    }
    if (body.length > 2000) {
      return res.status(400).json({ error: 'Message cannot exceed 2000 characters.' });
    }

    const thread = await db.get('SELECT * FROM direct_threads WHERE id = ?', threadId);
    if (!thread) {
      return res.status(404).json({ error: 'Chat thread not found.' });
    }
    if (thread.user1_id !== req.user.id && thread.user2_id !== req.user.id) {
      return res.status(403).json({ error: 'Only thread participants can send messages here.' });
    }

    const message = await insertMessage({
      threadType: 'direct',
      threadId,
      senderId: req.user.id,
      body
    });

    await db.run('UPDATE direct_threads SET updated_at = ? WHERE id = ?', nowIso(), threadId);

    const recipientId = thread.user1_id === req.user.id ? thread.user2_id : thread.user1_id;
    emitToUsers([thread.user1_id, thread.user2_id], 'direct_message', message);

    await createNotification({
      userId: recipientId,
      type: 'new_message',
      title: `New message from @${req.user.username || 'trader'}`,
      body: body.length > 90 ? `${body.slice(0, 90)}…` : body,
      actionUrl: `/messages?thread=${threadId}`
    });

    res.status(201).json({ message });
  })
);

export default router;
