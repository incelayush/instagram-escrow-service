import { Router } from 'express';
import { db } from '../db.js';
import { asyncHandler, requireAuth } from '../middleware.js';

const router = Router();

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rows = await db.all(
      `SELECT id, user_id AS "userId", type, title, body, action_url AS "actionUrl", is_read AS "isRead", created_at AS "createdAt"
       FROM notifications
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 50`,
      req.user.id
    );
    const notifications = rows.map((n) => ({ ...n, isRead: Boolean(n.isRead) }));
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    res.json({ notifications, unreadCount });
  })
);

router.post(
  '/read-all',
  requireAuth,
  asyncHandler(async (req, res) => {
    await db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', req.user.id);
    res.json({ ok: true });
  })
);

router.post(
  '/:id/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    await db.run(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
      Number(req.params.id),
      req.user.id
    );
    res.json({ ok: true });
  })
);

export default router;
