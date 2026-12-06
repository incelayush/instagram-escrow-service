import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware.js';

const router = Router();

router.get('/', requireAuth, (req, res) => {
  const notifications = db
    .prepare(
      `SELECT id, user_id AS userId, type, title, body, action_url AS actionUrl, is_read AS isRead, created_at AS createdAt
       FROM notifications
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 50`
    )
    .all(req.user.id)
    .map((n) => ({ ...n, isRead: Boolean(n.isRead) }));

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  res.json({ notifications, unreadCount });
});

router.post('/read-all', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

router.post('/:id/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    Number(req.params.id),
    req.user.id
  );
  res.json({ ok: true });
});

export default router;
