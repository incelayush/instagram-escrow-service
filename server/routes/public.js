import { Router } from 'express';
import { db, getSettings } from '../db.js';
import { asyncHandler } from '../middleware.js';

const router = Router();

router.get(
  '/home',
  asyncHandler(async (req, res) => {
    const settings = await getSettings();

    const [completedRow, volRow, tradersRow, avgRow, reviews] = await Promise.all([
      db.get("SELECT COUNT(*) AS cnt FROM deals WHERE status = 'completed'"),
      db.get("SELECT COALESCE(SUM(agreed_price_usd), 0) AS vol FROM deals WHERE status = 'completed'"),
      db.get("SELECT COUNT(*) AS cnt FROM users WHERE role = 'user' AND username IS NOT NULL"),
      db.get('SELECT COALESCE(AVG(rating), 5) AS avg FROM reviews'),
      db.all(
        `SELECT r.id, r.rating, r.comment, r.reviewer_role, r.created_at,
                reviewer.username AS reviewer_username, reviewer.display_name AS reviewer_name,
                reviewer.avatar_color AS reviewer_color,
                reviewee.username AS reviewee_username,
                COALESCE(d.deal_code, r.custom_deal_code, 'ADMIN-REV') AS deal_code,
                COALESCE(d.ig_handle, r.custom_handle, 'Account') AS ig_handle,
                COALESCE(d.platform, r.custom_platform, 'Social Media') AS platform,
                COALESCE(d.agreed_price_usd, 0) AS agreed_price_usd
         FROM reviews r
         JOIN users reviewer ON reviewer.id = r.reviewer_id
         JOIN users reviewee ON reviewee.id = r.reviewee_id
         LEFT JOIN deals d ON d.id = r.deal_id
         WHERE r.featured_on_home = 1
         ORDER BY r.id DESC
         LIMIT 12`
      )
    ]);

    const stats = {
      completedDeals: Number(completedRow?.cnt || 0),
      protectedVolumeUsd: Number(volRow?.vol || 0),
      verifiedTraders: Number(tradersRow?.cnt || 0),
      averageRating: Number(Number(avgRow?.avg || 5).toFixed(2))
    };

    res.json({ settings, stats, reviews });
  })
);

export default router;
