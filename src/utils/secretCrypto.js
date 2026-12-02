const crypto = require('crypto');

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;

function deriveKey() {
  const secret = String(process.env.JWT_SECRET || 'fallback-dev-only-secret-key-at-least-32-chars');
  return crypto.scryptSync(secret, 'jobradar-freelance-vault-v1', 32);
}

/**
 * Encrypt sensitive user credentials (OAuth tokens, webhook URLs, bot tokens) at rest in SQLite.
 */
function encryptSecret(plaintext) {
  const raw = String(plaintext || '').trim();
  if (!raw) return '';
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, deriveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypt a stored secret string. Returns empty string if empty or invalid.
 */
function decryptSecret(ciphertext) {
  const raw = String(ciphertext || '').trim();
  if (!raw) return '';
  if (!raw.startsWith('v1:')) return raw;
  try {
    const parts = raw.split(':');
    if (parts.length !== 4) return '';
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv(ALGO, deriveKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/**
 * Return a safe masked preview (never expose full secret in API responses).
 */
function maskSecret(plaintextOrCipher) {
  const raw = decryptSecret(plaintextOrCipher);
  if (!raw) return '';
  if (raw.length <= 6) return '••••••';
  return `••••••${raw.slice(-4)}`;
}

module.exports = {
  encryptSecret,
  decryptSecret,
  maskSecret
};
