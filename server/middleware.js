import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { db, getUserStats } from './db.js';

export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export function signAuthToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      email: user.email
    },
    config.jwtSecret,
    { expiresIn: '14d' }
  );
}

export async function sanitizeUser(user, { includePrivate = false } = {}) {
  if (!user) return null;
  const stats = await getUserStats(user.id);
  const base = {
    id: user.id,
    username: user.username,
    displayName: user.display_name || user.username || 'New Trader',
    bio: user.bio || '',
    avatarColor: user.avatar_color || '#125BFB',
    contactNote: user.contact_note || '',
    role: user.role,
    isDemo: Boolean(user.is_demo),
    createdAt: user.created_at,
    usernameLocked: stats.totalDealsCount > 0,
    stats
  };
  if (includePrivate) {
    base.email = user.email;
    base.authProvider = user.auth_provider;
    base.balanceUsd = Number(user.balance_usd || 0);
    base.needsUsername = !user.username;
    base.overrides = {
      earnedUsd: user.override_earned_usd ?? '',
      soldCount: user.override_sold_count ?? '',
      boughtCount: user.override_bought_count ?? '',
      spentUsd: user.override_spent_usd ?? '',
      rating: user.override_rating ?? '',
      reviewCount: user.override_review_count ?? ''
    };
  }
  return base;
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    const user = await db.get('SELECT * FROM users WHERE id = ?', Number(payload.sub));
    if (!user) {
      return res.status(401).json({ error: 'Account not found' });
    }
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

export function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    next();
  }).catch(next);
}

export function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export function isValidUsername(username) {
  return /^[a-z0-9_]{3,24}$/.test(username);
}
