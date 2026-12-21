const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const BCRYPT_ROUNDS = 10;

// Fail safely in production if secrets are missing; allow dev fallback for convenience
function getJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set to a strong secret in production.');
  }
  return 'dev-only-insecure-jwt-secret-change-me';
}

function getPinPepper() {
  if (process.env.PIN_PEPPER && process.env.PIN_PEPPER.length >= 16) {
    return process.env.PIN_PEPPER;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PIN_PEPPER must be set to a strong secret in production.');
  }
  // Derive deterministic dev pepper from JWT secret so lookups work consistently
  return crypto.createHash('sha256').update(`pin-pepper:${getJwtSecret()}`).digest('hex');
}

/**
 * Compute an HMAC-SHA256 keyed lookup token from the 6-digit PIN.
 * Allows O(1) indexed lookup in MongoDB without storing plaintext PINs.
 * Security is still enforced via bcrypt.compare() on join and strict rate limits.
 */
function computePinLookup(pin) {
  return crypto.createHmac('sha256', getPinPepper()).update(String(pin)).digest('hex');
}

/**
 * Hash a 6-digit PIN using bcrypt.
 */
async function hashPin(pin) {
  return bcrypt.hash(String(pin), BCRYPT_ROUNDS);
}

/**
 * Verify a candidate PIN against the stored bcrypt hash.
 */
async function verifyPin(pin, pinHash) {
  return bcrypt.compare(String(pin), pinHash);
}

/**
 * Generate a random 16-byte hex salt for client-side PBKDF2 key derivation.
 */
function generateSalt() {
  return crypto.randomBytes(16).toString('hex');
}

/**
 * Generate a unique opaque userId for a session.
 */
function generateUserId() {
  return crypto.randomUUID();
}

/**
 * Generate a random secret key proving room creator ownership across tab closes.
 */
function generateCreatorKey() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Hash a creator key with SHA-256 for storage in MongoDB.
 */
function hashCreatorKey(creatorKey) {
  return crypto.createHash('sha256').update(String(creatorKey)).digest('hex');
}

/**
 * Constant-time verification of a candidate creatorKey against stored hash.
 */
function verifyCreatorKey(candidate, storedHash) {
  if (!candidate || typeof candidate !== 'string' || !storedHash) return false;
  const candidateBuf = Buffer.from(hashCreatorKey(candidate), 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (candidateBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

/**
 * Issue a short-lived JWT room access token.
 */
function signRoomToken({ roomId, userId, userName }) {
  return jwt.sign(
    {
      roomId: String(roomId),
      userId: String(userId),
      userName: String(userName),
    },
    getJwtSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '6h',
      algorithm: 'HS256',
    }
  );
}

/**
 * Verify and decode a room JWT token.
 */
function verifyRoomToken(token) {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing authentication token.');
  }
  return jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
}

module.exports = {
  computePinLookup,
  hashPin,
  verifyPin,
  generateSalt,
  generateUserId,
  generateCreatorKey,
  hashCreatorKey,
  verifyCreatorKey,
  signRoomToken,
  verifyRoomToken,
};
