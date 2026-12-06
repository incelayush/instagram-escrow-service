import { Router } from 'express';
import { db, getSettings } from '../db.js';

const router = Router();

router.get('/home', (req, res) => {
  const settings = getSettings();

  const stats = {
    completedDeals: Number(
      db.prepare("SELECT COUNT(*) AS cnt FROM deals WHERE status = 'completed'").get().cnt || 0
    ),
    protectedVolumeUsd: Number(
      db
        .prepare("SELECT COALESCE(SUM(agreed_price_usd), 0) AS vol FROM deals WHERE status = 'completed'")
        .get().vol || 0
    ),
    verifiedTraders: Number(
      db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'user' AND username IS NOT NULL").get()
        .cnt || 0
    ),
    averageRating: Number(
      Number(db.prepare('SELECT COALESCE(AVG(rating), 5) AS avg FROM reviews').get().avg || 5).toFixed(
        2
      )
    )
  };

  const reviews = db
    .prepare(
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
    .all();

  res.json({ settings, stats, reviews });
});

export default router;
