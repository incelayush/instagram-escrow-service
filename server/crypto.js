import crypto from 'node:crypto';
import { config } from './config.js';

/**
 * Derive a deterministic 32-byte AES-256 key from the configured secret.
 */
function getAesKey() {
  return crypto.createHash('sha256').update(config.encryptionSecret).digest();
}

/**
 * Encrypt a JSON-serializable credential object using AES-256-GCM.
 */
export function encryptCredentials(payload) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedPayload: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64')
  };
}

/**
 * Decrypt an AES-256-GCM encrypted credential payload.
 */
export function decryptCredentials(encryptedPayload, ivBase64, authTagBase64) {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getAesKey(),
    Buffer.from(ivBase64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(authTagBase64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedPayload, 'base64')),
    decipher.final()
  ]);
  return JSON.parse(decrypted.toString('utf8'));
}
