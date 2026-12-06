import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, getSettings, nowIso, recordAuthEvent } from '../db.js';
import {
  isValidUsername,
  normalizeUsername,
  requireAuth,
  sanitizeUser,
  signAuthToken
} from '../middleware.js';

const router = Router();

const AVATAR_PALETTE = ['#125BFB', '#1953D6', '#3E7FE9', '#2563EB', '#0F4C81'];

function pickAvatarColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

router.get('/config', (req, res) => {
  const settings = getSettings();
  res.json({
    brandName: settings.brand_name,
    supportedPlatforms: settings.supported_platforms,
    footerTagline: settings.footer_tagline
  });
});

router.post('/signup', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.displayName || '').trim();
  const username = normalizeUsername(req.body?.username || '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid Gmail or email address.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  if (!isValidUsername(username)) {
    return res.status(400).json({
      error: 'Username must be 3–24 characters using lowercase letters, numbers, or underscores.'
    });
  }

  const emailTaken = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (emailTaken) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }
  const usernameTaken = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (usernameTaken) {
    return res.status(409).json({ error: `Username @${username} is already taken.` });
  }

  const hash = bcrypt.hashSync(password, 10);
  const resInsert = db
    .prepare(
      `INSERT INTO users (email, password_hash, auth_provider, username, display_name, avatar_color, role, balance_usd, created_at)
       VALUES (?, ?, 'gmail', ?, ?, ?, 'user', 0, ?)`
    )
    .run(email, hash, username, displayName || username, pickAvatarColor(username), nowIso());

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(resInsert.lastInsertRowid));
  recordAuthEvent({
    userId: user.id,
    eventType: 'signup_gmail',
    enteredIdentifier: email,
    email: user.email,
    username: user.username,
    displayName: user.display_name,
    authProvider: 'gmail',
    status: 'success',
    detail: 'Signed up with Gmail & password',
    req
  });

  const token = signAuthToken(user);
  res.status(201).json({ token, user: sanitizeUser(user, { includePrivate: true }) });
});

router.post('/login', (req, res) => {
  const identifier = String(req.body?.identifier || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!identifier || !password) {
    return res.status(400).json({ error: 'Gmail / email or @username and password are required.' });
  }

  const normalizedUser = normalizeUsername(identifier);
  const user = db
    .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
    .get(identifier, normalizedUser);

  if (!user || !user.password_hash) {
    recordAuthEvent({
      userId: user?.id || null,
      eventType: 'login_failed',
      enteredIdentifier: identifier,
      email: user?.email || '',
      username: user?.username || '',
      displayName: user?.display_name || '',
      authProvider: 'gmail',
      status: 'failed',
      detail: 'Account not found',
      req
    });
    return res.status(401).json({ error: 'Invalid email/@username or password.' });
  }

  const valid = bcrypt.compareSync(password, user.password_hash);
  if (!valid) {
    recordAuthEvent({
      userId: user.id,
      eventType: 'login_failed',
      enteredIdentifier: identifier,
      email: user.email,
      username: user.username || '',
      displayName: user.display_name,
      authProvider: user.role === 'admin' ? 'admin' : 'gmail',
      status: 'failed',
      detail: 'Incorrect password',
      req
    });
    return res.status(401).json({ error: 'Incorrect password.' });
  }

  recordAuthEvent({
    userId: user.id,
    eventType: user.role === 'admin' ? 'login_admin' : 'login_password',
    enteredIdentifier: identifier,
    email: user.email,
    username: user.username || '',
    displayName: user.display_name,
    authProvider: user.role === 'admin' ? 'admin' : 'gmail',
    status: 'success',
    detail: user.role === 'admin' ? 'Admin signed in' : 'Signed in with Gmail/@username & password',
    req
  });

  const token = signAuthToken(user);
  res.json({ token, user: sanitizeUser(user, { includePrivate: true }) });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: sanitizeUser(req.user, { includePrivate: true }) });
});

export default router;
