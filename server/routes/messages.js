import { Router } from 'express';
import { createNotification, db, nowIso } from '../db.js';
import { insertMessage, listThreadMessages } from '../escrowService.js';
import { normalizeUsername, requireAuth, sanitizeUser } from '../middleware.js';
import { emitToUsers } from '../realtime.js';

const router = Router();

function formatThreadForUser(thread, currentUserId) {
  const otherId = thread.user1_id === currentUserId ? thread.user2_id : thread.user1_id;
  const otherUser = db.prepare('SELECT * FROM users WHERE id = ?').get(otherId);
  const lastMsg = db
    .prepare(
      `SELECT body, created_at, sender_id FROM messages
       WHERE thread_type = 'direct' AND thread_id = ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(thread.id);

  return {
    id: thread.id,
    updatedAt: thread.updated_at,
    counterparty: sanitizeUser(otherUser),
    lastMessage: lastMsg || null
  };
}

router.get('/threads', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM direct_threads
       WHERE user1_id = ? OR user2_id = ?
       ORDER BY updated_at DESC`
    )
    .all(req.user.id, req.user.id);

  const threads = rows.map((t) => formatThreadForUser(t, req.user.id));
  res.json({ threads });
});

router.post('/direct', requireAuth, (req, res) => {
  const targetUsername = normalizeUsername(req.body?.username || '');
  if (!targetUsername) {
    return res.status(400).json({ error: 'Target @username is required.' });
  }

  const targetUser = db.prepare('SELECT * FROM users WHERE username = ?').get(targetUsername);
  if (!targetUser) {
    return res.status(404).json({ error: `User @${targetUsername} not found.` });
  }
  if (targetUser.id === req.user.id) {
    return res.status(400).json({ error: 'You cannot start a direct chat with yourself.' });
  }

  const user1Id = Math.min(req.user.id, targetUser.id);
  const user2Id = Math.max(req.user.id, targetUser.id);

  let thread = db
    .prepare('SELECT * FROM direct_threads WHERE user1_id = ? AND user2_id = ?')
    .get(user1Id, user2Id);

  if (!thread) {
    const resInsert = db
      .prepare('INSERT INTO direct_threads (user1_id, user2_id, updated_at) VALUES (?, ?, ?)')
      .run(user1Id, user2Id, nowIso());
    thread = db.prepare('SELECT * FROM direct_threads WHERE id = ?').get(Number(resInsert.lastInsertRowid));
  }

  const messages = listThreadMessages('direct', thread.id);
  res.json({ thread: formatThreadForUser(thread, req.user.id), messages });
});

router.get('/direct/:threadId', requireAuth, (req, res) => {
  const threadId = Number(req.params.threadId);
  const thread = db.prepare('SELECT * FROM direct_threads WHERE id = ?').get(threadId);
  if (!thread) {
    return res.status(404).json({ error: 'Chat thread not found.' });
  }
  if (thread.user1_id !== req.user.id && thread.user2_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied to this conversation.' });
  }

  const messages = listThreadMessages('direct', threadId);
  res.json({ thread: formatThreadForUser(thread, req.user.id), messages });
});

router.post('/direct/:threadId', requireAuth, (req, res) => {
  const threadId = Number(req.params.threadId);
  const body = String(req.body?.body || '').trim();
  if (!body) {
    return res.status(400).json({ error: 'Message text cannot be empty.' });
  }
  if (body.length > 2000) {
    return res.status(400).json({ error: 'Message cannot exceed 2000 characters.' });
  }

  const thread = db.prepare('SELECT * FROM direct_threads WHERE id = ?').get(threadId);
  if (!thread) {
    return res.status(404).json({ error: 'Chat thread not found.' });
  }
  if (thread.user1_id !== req.user.id && thread.user2_id !== req.user.id) {
    return res.status(403).json({ error: 'Only thread participants can send messages here.' });
  }

  const message = insertMessage({
    threadType: 'direct',
    threadId,
    senderId: req.user.id,
    body
  });

  db.prepare('UPDATE direct_threads SET updated_at = ? WHERE id = ?').run(nowIso(), threadId);

  const recipientId = thread.user1_id === req.user.id ? thread.user2_id : thread.user1_id;
  emitToUsers([thread.user1_id, thread.user2_id], 'direct_message', message);

  createNotification({
    userId: recipientId,
    type: 'new_message',
    title: `New message from @${req.user.username || 'trader'}`,
    body: body.length > 90 ? `${body.slice(0, 90)}…` : body,
    actionUrl: `/messages?thread=${threadId}`
  });

  res.status(201).json({ message });
});

export default router;
