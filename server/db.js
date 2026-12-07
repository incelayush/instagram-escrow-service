import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { emitToUsers } from './realtime.js';

const { Pool } = pg;

export const isPostgres = Boolean(config.databaseUrl);

let sqliteDb = null;
let pgPool = null;

function convertPlaceholders(sql) {
  let out = '';
  let idx = 1;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      out += `$${idx++}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function shouldReturnId(sql) {
  const trimmed = sql.trim();
  if (!/^insert\s+into\s+/i.test(trimmed)) return false;
  if (/\breturning\b/i.test(trimmed)) return false;
  const match = trimmed.match(/^insert\s+into\s+([a-z0-9_]+)/i);
  const table = match ? match[1].toLowerCase() : '';
  return !['settings', 'deal_credentials'].includes(table);
}

function buildPgPool() {
  const parsed = new URL(config.databaseUrl);
  parsed.searchParams.delete('sslmode');
  return new Pool({
    connectionString: parsed.toString(),
    ssl: config.databaseCaCert
      ? { ca: config.databaseCaCert, rejectUnauthorized: true }
      : { rejectUnauthorized: false }
  });
}

if (isPostgres) {
  pgPool = buildPgPool();
} else {
  sqliteDb = new DatabaseSync(config.dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA foreign_keys = ON;');
}

function makePgAdapter(queryable) {
  return {
    async get(sql, ...params) {
      const res = await queryable.query(convertPlaceholders(sql), params);
      return res.rows[0];
    },
    async all(sql, ...params) {
      const res = await queryable.query(convertPlaceholders(sql), params);
      return res.rows;
    },
    async run(sql, ...params) {
      let q = convertPlaceholders(sql);
      const wantsId = shouldReturnId(sql);
      if (wantsId) {
        q = `${q.trim().replace(/;$/, '')} RETURNING id`;
      }
      const res = await queryable.query(q, params);
      return {
        lastInsertRowid: wantsId ? Number(res.rows[0]?.id || 0) : 0,
        changes: Number(res.rowCount || 0)
      };
    },
    async exec(sql) {
      await queryable.query(sql);
    }
  };
}

function makeSqliteAdapter() {
  return {
    async get(sql, ...params) {
      return sqliteDb.prepare(sql).get(...params);
    },
    async all(sql, ...params) {
      return sqliteDb.prepare(sql).all(...params);
    },
    async run(sql, ...params) {
      const info = sqliteDb.prepare(sql).run(...params);
      return {
        lastInsertRowid: Number(info.lastInsertRowid || 0),
        changes: Number(info.changes || 0)
      };
    },
    async exec(sql) {
      sqliteDb.exec(sql);
    }
  };
}

const baseAdapter = isPostgres ? makePgAdapter(pgPool) : makeSqliteAdapter();

export const db = {
  ...baseAdapter,
  async transaction(fn) {
    if (isPostgres) {
      const client = await pgPool.connect();
      const tx = makePgAdapter(client);
      try {
        await client.query('BEGIN');
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } else {
      sqliteDb.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(baseAdapter);
        sqliteDb.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK');
        } catch {
          // ignore if already rolled back
        }
        throw err;
      }
    }
  }
};

export function createSqliteBackupFile(escapedTargetPath) {
  if (isPostgres || !sqliteDb) {
    throw new Error('SQLite file backup is only available in local SQLite mode.');
  }
  sqliteDb.exec(`VACUUM INTO '${escapedTargetPath}'`);
}

export const DEFAULT_SETTINGS = {
  brand_name: 'Transferly',
  escrow_fee_percent: '5',
  min_withdrawal_usd: '10',
  withdrawal_sla_days: '7',
  supported_platforms:
    'Instagram, TikTok, YouTube, X (Twitter), Facebook, Snapchat, Telegram, Twitch, Discord, Other',
  payment_instructions:
    'Message the Escrow Admin directly inside your Deal Payment Chat to receive live manual payment details (USDT / PayPal / Bank / UPI). Never pay outside your verified deal room.',
  hero_headline: 'Middleman-Protected Social Media Account Escrow',
  hero_subheadline:
    'Buy and sell Instagram, TikTok, YouTube, X, and all social media accounts safely. Negotiate by @username and transfer credentials only after funds are secured.',
  what_we_do_title: 'What We Do & How It Works',
  what_we_do_subtitle:
    'Transferly is a middleman-operated escrow desk for all social media accounts. We connect buyers and sellers by @username — no public listings — and protect both money and login access.',
  step1_title: 'Find & Message by @username',
  step1_body:
    'Use the global @username search bar to check any trader rating, accounts bought/sold, total earned, and message them to finalize the price.',
  step2_title: 'Buyer Pays Admin in Chat',
  step2_body:
    'Open an Escrow Deal for any social media platform. Buyer talks directly with Admin in the private Payment Chat to send payment manually (Buyer covers the escrow fee).',
  step3_title: 'Seller Notified & Transfers Account',
  step3_body:
    'Once Admin confirms payment, the seller receives a Payment Received alert and clicks it to submit AES-256 encrypted account + email credentials.',
  step4_title: 'Access Released & Balance Paid',
  step4_body:
    'Admin verifies and releases access to the buyer. When confirmed, 100% of the agreed price goes to the seller Balance for USDT or PayPal withdrawal.',
  footer_tagline: 'Middleman-Protected Social Media Escrow stored safely.'
};

export function nowIso() {
  return new Date().toISOString();
}

export async function getSettings() {
  const rows = await db.all('SELECT key, value FROM settings');
  const map = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}

export async function setSetting(key, value) {
  await db.run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    String(value)
  );
}

export async function createNotification({ userId, type, title, body, actionUrl = '' }) {
  const createdAt = nowIso();
  const res = await db.run(
    'INSERT INTO notifications (user_id, type, title, body, action_url, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    userId,
    type,
    title,
    body,
    actionUrl,
    createdAt
  );

  const notification = {
    id: Number(res.lastInsertRowid),
    userId,
    type,
    title,
    body,
    actionUrl,
    isRead: false,
    createdAt
  };
  emitToUsers([userId], 'notification', notification);
  return notification;
}

export async function addLedgerEntry(
  { userId, type, amountUsd, balanceAfterUsd, referenceId = '', description },
  executor = db
) {
  await executor.run(
    `INSERT INTO balance_ledger (user_id, type, amount_usd, balance_after_usd, reference_id, description, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    userId,
    type,
    amountUsd,
    balanceAfterUsd,
    String(referenceId),
    description,
    nowIso()
  );
}

export async function recordAuthEvent({
  userId = null,
  eventType,
  enteredIdentifier = '',
  email = '',
  username = '',
  displayName = '',
  authProvider = 'gmail',
  status = 'success',
  detail = '',
  req = null
}) {
  const ip = req
    ? String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim()
    : '';
  const ua = req ? String(req.headers['user-agent'] || '').slice(0, 220) : '';
  await db.run(
    `INSERT INTO auth_logs (user_id, event_type, entered_identifier, email, username, display_name, auth_provider, status, detail, ip_address, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId,
    eventType,
    String(enteredIdentifier || '').slice(0, 160),
    String(email || '').slice(0, 160),
    String(username || '').slice(0, 60),
    String(displayName || '').slice(0, 120),
    String(authProvider || 'gmail').slice(0, 30),
    status,
    String(detail || '').slice(0, 240),
    ip,
    ua,
    nowIso()
  );
}

export async function getAdminUsers() {
  return db.all("SELECT id, username, email, display_name FROM users WHERE role = 'admin'");
}

export async function getUserStats(userId) {
  const sold = await db.get(
    "SELECT COUNT(*) AS cnt, COALESCE(SUM(seller_payout_usd), 0) AS earned FROM deals WHERE seller_id = ? AND status = 'completed'",
    userId
  );
  const bought = await db.get(
    "SELECT COUNT(*) AS cnt, COALESCE(SUM(agreed_price_usd), 0) AS spent FROM deals WHERE buyer_id = ? AND status = 'completed'",
    userId
  );
  const totalDeals = await db.get(
    'SELECT COUNT(*) AS cnt FROM deals WHERE buyer_id = ? OR seller_id = ?',
    userId,
    userId
  );
  const rating = await db.get(
    'SELECT COUNT(*) AS cnt, COALESCE(AVG(rating), 0) AS avg FROM reviews WHERE reviewee_id = ?',
    userId
  );
  const overrides = await db.get(
    `SELECT override_earned_usd, override_sold_count, override_bought_count,
            override_spent_usd, override_rating, override_review_count
     FROM users WHERE id = ?`,
    userId
  );

  const autoSold = Number(sold?.cnt || 0);
  const autoEarned = Number(sold?.earned || 0);
  const autoBought = Number(bought?.cnt || 0);
  const autoSpent = Number(bought?.spent || 0);
  const autoRevCount = Number(rating?.cnt || 0);
  const autoAvg = autoRevCount ? Number(Number(rating.avg).toFixed(2)) : 0;

  return {
    accountsSold: overrides?.override_sold_count ?? autoSold,
    totalEarnedUsd: overrides?.override_earned_usd ?? autoEarned,
    accountsBought: overrides?.override_bought_count ?? autoBought,
    totalSpentUsd: overrides?.override_spent_usd ?? autoSpent,
    totalDealsCount: Number(totalDeals?.cnt || 0),
    reviewCount: overrides?.override_review_count ?? autoRevCount,
    averageRating: overrides?.override_rating ?? autoAvg
  };
}

async function initPostgresSchema() {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      google_sub TEXT UNIQUE,
      auth_provider TEXT NOT NULL DEFAULT 'gmail',
      username TEXT UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      avatar_color TEXT NOT NULL DEFAULT '#125BFB',
      contact_note TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user',
      balance_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      override_earned_usd DOUBLE PRECISION,
      override_sold_count INTEGER,
      override_bought_count INTEGER,
      override_spent_usd DOUBLE PRECISION,
      override_rating DOUBLE PRECISION,
      override_review_count INTEGER,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS direct_threads (
      id SERIAL PRIMARY KEY,
      user1_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user2_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      updated_at TEXT NOT NULL,
      UNIQUE(user1_id, user2_id)
    );

    CREATE TABLE IF NOT EXISTS deals (
      id SERIAL PRIMARY KEY,
      deal_code TEXT UNIQUE NOT NULL,
      buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ig_handle TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'Instagram',
      agreed_price_usd DOUBLE PRECISION NOT NULL,
      fee_percent DOUBLE PRECISION NOT NULL,
      fee_amount_usd DOUBLE PRECISION NOT NULL,
      buyer_total_usd DOUBLE PRECISION NOT NULL,
      seller_payout_usd DOUBLE PRECISION NOT NULL,
      buyer_pays_fee INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'awaiting_payment',
      notes TEXT NOT NULL DEFAULT '',
      dispute_reason TEXT NOT NULL DEFAULT '',
      dispute_opened_by INTEGER REFERENCES users(id),
      admin_resolution_note TEXT NOT NULL DEFAULT '',
      admin_login_code TEXT NOT NULL DEFAULT '',
      admin_login_note TEXT NOT NULL DEFAULT '',
      admin_code_updated_at TEXT,
      seller_otp_code TEXT NOT NULL DEFAULT '',
      seller_code_status TEXT NOT NULL DEFAULT '',
      seller_code_updated_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS deal_credentials (
      deal_id INTEGER PRIMARY KEY REFERENCES deals(id) ON DELETE CASCADE,
      encrypted_payload TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      submitted_by INTEGER NOT NULL REFERENCES users(id),
      submitted_at TEXT NOT NULL,
      released_to_buyer INTEGER NOT NULL DEFAULT 0,
      released_at TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      thread_type TEXT NOT NULL,
      thread_id INTEGER NOT NULL,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_lookup ON messages(thread_type, thread_id, id);

    CREATE TABLE IF NOT EXISTS reviews (
      id SERIAL PRIMARY KEY,
      deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
      reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reviewee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reviewer_role TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL,
      custom_platform TEXT NOT NULL DEFAULT '',
      custom_handle TEXT NOT NULL DEFAULT '',
      custom_deal_code TEXT NOT NULL DEFAULT '',
      featured_on_home INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(deal_id, reviewer_id)
    );

    CREATE TABLE IF NOT EXISTS balance_ledger (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      amount_usd DOUBLE PRECISION NOT NULL,
      balance_after_usd DOUBLE PRECISION NOT NULL,
      reference_id TEXT,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS withdrawals (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount_usd DOUBLE PRECISION NOT NULL,
      method TEXT NOT NULL,
      usdt_network TEXT,
      destination TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      admin_tx_ref TEXT NOT NULL DEFAULT '',
      admin_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      processed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      action_url TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, id);

    CREATE TABLE IF NOT EXISTS auth_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      entered_identifier TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT '',
      auth_provider TEXT NOT NULL DEFAULT 'gmail',
      status TEXT NOT NULL DEFAULT 'success',
      detail TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_auth_logs_created ON auth_logs(id DESC);
  `);
}

async function initSqliteSchema() {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      google_sub TEXT UNIQUE,
      auth_provider TEXT NOT NULL DEFAULT 'gmail',
      username TEXT UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      avatar_color TEXT NOT NULL DEFAULT '#125BFB',
      contact_note TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user',
      balance_usd REAL NOT NULL DEFAULT 0,
      override_earned_usd REAL,
      override_sold_count INTEGER,
      override_bought_count INTEGER,
      override_spent_usd REAL,
      override_rating REAL,
      override_review_count INTEGER,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS direct_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user1_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user2_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      updated_at TEXT NOT NULL,
      UNIQUE(user1_id, user2_id)
    );

    CREATE TABLE IF NOT EXISTS deals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      deal_code TEXT UNIQUE NOT NULL,
      buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ig_handle TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'Instagram',
      agreed_price_usd REAL NOT NULL,
      fee_percent REAL NOT NULL,
      fee_amount_usd REAL NOT NULL,
      buyer_total_usd REAL NOT NULL,
      seller_payout_usd REAL NOT NULL,
      buyer_pays_fee INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'awaiting_payment',
      notes TEXT NOT NULL DEFAULT '',
      dispute_reason TEXT NOT NULL DEFAULT '',
      dispute_opened_by INTEGER REFERENCES users(id),
      admin_resolution_note TEXT NOT NULL DEFAULT '',
      admin_login_code TEXT NOT NULL DEFAULT '',
      admin_login_note TEXT NOT NULL DEFAULT '',
      admin_code_updated_at TEXT,
      seller_otp_code TEXT NOT NULL DEFAULT '',
      seller_code_status TEXT NOT NULL DEFAULT '',
      seller_code_updated_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS deal_credentials (
      deal_id INTEGER PRIMARY KEY REFERENCES deals(id) ON DELETE CASCADE,
      encrypted_payload TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      submitted_by INTEGER NOT NULL REFERENCES users(id),
      submitted_at TEXT NOT NULL,
      released_to_buyer INTEGER NOT NULL DEFAULT 0,
      released_at TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_type TEXT NOT NULL,
      thread_id INTEGER NOT NULL,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_lookup ON messages(thread_type, thread_id, id);

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
      reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reviewee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reviewer_role TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL,
      custom_platform TEXT NOT NULL DEFAULT '',
      custom_handle TEXT NOT NULL DEFAULT '',
      custom_deal_code TEXT NOT NULL DEFAULT '',
      featured_on_home INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(deal_id, reviewer_id)
    );

    CREATE TABLE IF NOT EXISTS balance_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      amount_usd REAL NOT NULL,
      balance_after_usd REAL NOT NULL,
      reference_id TEXT,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS withdrawals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount_usd REAL NOT NULL,
      method TEXT NOT NULL,
      usdt_network TEXT,
      destination TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      admin_tx_ref TEXT NOT NULL DEFAULT '',
      admin_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      processed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      action_url TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, id);

    CREATE TABLE IF NOT EXISTS auth_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      entered_identifier TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT '',
      auth_provider TEXT NOT NULL DEFAULT 'gmail',
      status TEXT NOT NULL DEFAULT 'success',
      detail TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_auth_logs_created ON auth_logs(id DESC);
  `);

  const dealCols = sqliteDb.prepare('PRAGMA table_info(deals)').all().map((c) => c.name);
  const newDealCols = [
    ['platform', "TEXT NOT NULL DEFAULT 'Instagram'"],
    ['admin_login_code', "TEXT NOT NULL DEFAULT ''"],
    ['admin_login_note', "TEXT NOT NULL DEFAULT ''"],
    ['admin_code_updated_at', 'TEXT'],
    ['seller_otp_code', "TEXT NOT NULL DEFAULT ''"],
    ['seller_code_status', "TEXT NOT NULL DEFAULT ''"],
    ['seller_code_updated_at', 'TEXT']
  ];
  for (const [colName, colDef] of newDealCols) {
    if (!dealCols.includes(colName)) {
      sqliteDb.exec(`ALTER TABLE deals ADD COLUMN ${colName} ${colDef}`);
    }
  }

  const userCols = sqliteDb.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  const overrideCols = [
    ['override_earned_usd', 'REAL'],
    ['override_sold_count', 'INTEGER'],
    ['override_bought_count', 'INTEGER'],
    ['override_spent_usd', 'REAL'],
    ['override_rating', 'REAL'],
    ['override_review_count', 'INTEGER']
  ];
  for (const [colName, colType] of overrideCols) {
    if (!userCols.includes(colName)) {
      sqliteDb.exec(`ALTER TABLE users ADD COLUMN ${colName} ${colType}`);
    }
  }

  const reviewCols = sqliteDb.prepare('PRAGMA table_info(reviews)').all();
  const dealIdCol = reviewCols.find((c) => c.name === 'deal_id');
  if (dealIdCol && dealIdCol.notnull === 1) {
    sqliteDb.exec('PRAGMA foreign_keys = OFF;');
    sqliteDb.exec('BEGIN IMMEDIATE;');
    try {
      sqliteDb.exec(`
        CREATE TABLE reviews_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
          reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          reviewee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          reviewer_role TEXT NOT NULL,
          rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
          comment TEXT NOT NULL,
          custom_platform TEXT NOT NULL DEFAULT '',
          custom_handle TEXT NOT NULL DEFAULT '',
          custom_deal_code TEXT NOT NULL DEFAULT '',
          featured_on_home INTEGER NOT NULL DEFAULT 1,
          is_demo INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          UNIQUE(deal_id, reviewer_id)
        );
        INSERT INTO reviews_new (id, deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, featured_on_home, is_demo, created_at)
        SELECT id, deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, featured_on_home, is_demo, created_at FROM reviews;
        DROP TABLE reviews;
        ALTER TABLE reviews_new RENAME TO reviews;
      `);
      sqliteDb.exec('COMMIT;');
    } catch (err) {
      sqliteDb.exec('ROLLBACK;');
      throw err;
    } finally {
      sqliteDb.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

export async function initDatabase() {
  if (isPostgres) {
    await initPostgresSchema();
  } else {
    await initSqliteSchema();
  }

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await db.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING',
      key,
      value
    );
  }

  const oldDefaults = [
    ['brand_name', 'HandleVault', DEFAULT_SETTINGS.brand_name],
    ['hero_headline', 'Middleman-Protected Instagram Page Escrow', DEFAULT_SETTINGS.hero_headline],
    [
      'hero_subheadline',
      'Negotiate by @username, pay safely through our escrow desk, and transfer Instagram credentials only after funds are secured.',
      DEFAULT_SETTINGS.hero_subheadline
    ]
  ];
  for (const [k, oldVal, newVal] of oldDefaults) {
    await db.run('UPDATE settings SET value = ? WHERE key = ? AND value = ?', newVal, k, oldVal);
  }

  await db.run(
    `UPDATE users
     SET email = ?,
         bio = 'Official Transferly middleman desk. Message me inside your deal room to complete manual escrow payment.',
         contact_note = 'Always verify you are chatting with @escrow_admin inside Transferly.'
     WHERE email = 'admin@handlevault.local'`,
    config.adminEmail
  );

  const existingAdmin = await db.get(
    'SELECT id FROM users WHERE email = ? OR username = ?',
    config.adminEmail,
    config.adminUsername
  );

  if (!existingAdmin) {
    const hash = bcrypt.hashSync(config.adminPassword, 10);
    await db.run(
      `INSERT INTO users (email, password_hash, auth_provider, username, display_name, bio, avatar_color, contact_note, role, balance_usd, is_demo, created_at)
       VALUES (?, ?, 'gmail', ?, 'Escrow Desk Admin', 'Official Transferly middleman desk. Message me inside your deal room to complete manual escrow payment.', '#1953D6', 'Always verify you are chatting with @escrow_admin inside Transferly.', 'admin', 0, 0, ?)`,
      config.adminEmail,
      hash,
      config.adminUsername,
      nowIso()
    );
  }

  const dealCount = Number((await db.get('SELECT COUNT(*) AS cnt FROM deals')).cnt || 0);
  const userCount = Number((await db.get('SELECT COUNT(*) AS cnt FROM users')).cnt || 0);

  if (dealCount === 0 && userCount <= 1) {
    const demoPass = bcrypt.hashSync('DemoUser!123', 10);
    const created = nowIso();

    const mayaRes = await db.run(
      `INSERT INTO users (email, password_hash, auth_provider, username, display_name, bio, avatar_color, contact_note, role, balance_usd, is_demo, created_at)
       VALUES (?, ?, 'gmail', 'maya_media', 'Maya Lin', 'Curating niche travel & minimal architecture Instagram & TikTok pages since 2022. Original email always included.', '#125BFB', 'Available 9am–9pm UTC for smooth transfers', 'user', 420, 1, ?)`,
      'maya.demo@gmail.com',
      demoPass,
      created
    );

    const alexRes = await db.run(
      `INSERT INTO users (email, password_hash, auth_provider, username, display_name, bio, avatar_color, contact_note, role, balance_usd, is_demo, created_at)
       VALUES (?, ?, 'gmail', 'alex_growth', 'Alex Rivera', 'Acquiring high-engagement Instagram, TikTok, and YouTube channels. Fast manual escrow payments.', '#3E7FE9', 'Always pays escrow fee for fast verification', 'user', 0, 1, ?)`,
      'alex.demo@gmail.com',
      demoPass,
      created
    );

    const soraRes = await db.run(
      `INSERT INTO users (email, password_hash, auth_provider, username, display_name, bio, avatar_color, contact_note, role, balance_usd, is_demo, created_at)
       VALUES (?, ?, 'gmail', 'sora_studio', 'Sora Patel', 'Buying and flipping aesthetic social media handles cleanly with Transferly.', '#1953D6', 'Verified repeat trader', 'user', 850, 1, ?)`,
      'sora.demo@gmail.com',
      demoPass,
      created
    );

    const mayaId = mayaRes.lastInsertRowid;
    const alexId = alexRes.lastInsertRowid;
    const soraId = soraRes.lastInsertRowid;

    const d1 = await db.run(
      `INSERT INTO deals (deal_code, buyer_id, seller_id, ig_handle, platform, agreed_price_usd, fee_percent, fee_amount_usd, buyer_total_usd, seller_payout_usd, buyer_pays_fee, status, notes, is_demo, created_at, updated_at, completed_at)
       VALUES ('TR-1001', ?, ?, '@wanderlust.frame', 'Instagram', 420, 5, 21, 441, 420, 1, 'completed', 'Travel photography page (64k followers) with OGE', 1, ?, ?, ?)`,
      alexId,
      mayaId,
      created,
      created,
      created
    );

    const d2 = await db.run(
      `INSERT INTO deals (deal_code, buyer_id, seller_id, ig_handle, platform, agreed_price_usd, fee_percent, fee_amount_usd, buyer_total_usd, seller_payout_usd, buyer_pays_fee, status, notes, is_demo, created_at, updated_at, completed_at)
       VALUES ('TR-1002', ?, ?, '@daily.ui.drops', 'TikTok', 850, 5, 42.5, 892.5, 850, 1, 'completed', 'Design & UI creator account (112k followers)', 1, ?, ?, ?)`,
      alexId,
      soraId,
      created,
      created,
      created
    );

    const d1Id = d1.lastInsertRowid;
    const d2Id = d2.lastInsertRowid;

    await addLedgerEntry({
      userId: mayaId,
      type: 'deal_credit',
      amountUsd: 420,
      balanceAfterUsd: 420,
      referenceId: 'TR-1001',
      description: 'Escrow payout for Instagram @wanderlust.frame (100% of agreed price — buyer paid fee)'
    });
    await addLedgerEntry({
      userId: soraId,
      type: 'deal_credit',
      amountUsd: 850,
      balanceAfterUsd: 850,
      referenceId: 'TR-1002',
      description: 'Escrow payout for TikTok @daily.ui.drops (100% of agreed price — buyer paid fee)'
    });

    await db.run(
      `INSERT INTO reviews (deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, featured_on_home, is_demo, created_at)
       VALUES (?, ?, ?, 'buyer', 5, 'Paid the admin directly in chat, got instant confirmation, and received verified Instagram + original email credentials in under 20 minutes. Zero stress.', 1, 1, ?)`,
      d1Id,
      alexId,
      mayaId,
      created
    );

    await db.run(
      `INSERT INTO reviews (deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, featured_on_home, is_demo, created_at)
       VALUES (?, ?, ?, 'seller', 5, 'I got the notification that payment was received and that the buyer covered the escrow fee. Submitted credentials on the transfer page and my full $420 hit my balance right away.', 1, 1, ?)`,
      d1Id,
      mayaId,
      alexId,
      created
    );

    await db.run(
      `INSERT INTO reviews (deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, featured_on_home, is_demo, created_at)
       VALUES (?, ?, ?, 'buyer', 5, 'Checked @sora_studio trade history before starting. Transferly verified 2FA backup codes and original email before releasing the TikTok account to me.', 1, 1, ?)`,
      d2Id,
      alexId,
      soraId,
      created
    );

    await db.run(
      `INSERT INTO reviews (deal_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, featured_on_home, is_demo, created_at)
       VALUES (?, ?, ?, 'seller', 5, 'Super transparent escrow workflow across all social accounts. Everything was recorded in the deal room and my balance updated automatically.', 1, 1, ?)`,
      d2Id,
      soraId,
      alexId,
      created
    );
  }
}
