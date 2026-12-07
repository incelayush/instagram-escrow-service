import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');

fs.mkdirSync(DATA_DIR, { recursive: true });

const secretsFile = path.join(DATA_DIR, '.secrets.json');
let persistedSecrets = {};
if (fs.existsSync(secretsFile)) {
  try {
    persistedSecrets = JSON.parse(fs.readFileSync(secretsFile, 'utf8'));
  } catch {
    persistedSecrets = {};
  }
}

let updatedSecrets = false;
if (!process.env.JWT_SECRET && !persistedSecrets.jwtSecret) {
  persistedSecrets.jwtSecret = crypto.randomBytes(48).toString('hex');
  updatedSecrets = true;
}
if (!process.env.ENCRYPTION_SECRET && !persistedSecrets.encryptionSecret) {
  persistedSecrets.encryptionSecret = crypto.randomBytes(32).toString('hex');
  updatedSecrets = true;
}
if (!process.env.ADMIN_PASSWORD && !persistedSecrets.defaultAdminPassword) {
  persistedSecrets.defaultAdminPassword = crypto.randomBytes(12).toString('base64url');
  updatedSecrets = true;
}
if (updatedSecrets) {
  fs.writeFileSync(secretsFile, JSON.stringify(persistedSecrets, null, 2), 'utf8');
}

export const config = {
  port: Number(process.env.PORT || 3000),
  dbPath: process.env.DB_PATH || path.join(DATA_DIR, 'escrow.db'),
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  databaseCaCert: (process.env.DATABASE_CA_CERT || '').trim(),
  jwtSecret: process.env.JWT_SECRET || persistedSecrets.jwtSecret,
  encryptionSecret: process.env.ENCRYPTION_SECRET || persistedSecrets.encryptionSecret,
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@transferly.local').trim().toLowerCase(),
  adminUsername: (process.env.ADMIN_USERNAME || 'escrow_admin').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || persistedSecrets.defaultAdminPassword
};
