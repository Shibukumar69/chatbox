const rateLimit = require('express-rate-limit');

const MAX_FAILED_PIN_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const BLOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

// Shared attempt store so HTTP and Socket.io share the exact same brute-force limit
const failedAttempts = new Map();

// Periodic cleanup to prevent unbounded memory growth
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of failedAttempts.entries()) {
    const windowExpired = now - entry.firstAttempt > ATTEMPT_WINDOW_MS;
    const blockExpired = !entry.blockedUntil || now > entry.blockedUntil;
    if (windowExpired && blockExpired) {
      failedAttempts.delete(key);
    }
  }
}, 5 * 60 * 1000);
cleanupTimer.unref();

/**
 * Normalize client IP address from Express request or Socket.io handshake.
 */
function normalizeIp(ip) {
  if (!ip || typeof ip !== 'string') return 'unknown';
  return ip.replace(/^::ffff:/, '').trim();
}

function getSocketClientIp(socket) {
  const forwarded = socket.handshake.headers?.['x-forwarded-for'];
  if (process.env.TRUST_PROXY === 'true' && typeof forwarded === 'string') {
    return normalizeIp(forwarded.split(',')[0]);
  }
  return normalizeIp(socket.handshake.address);
}

/**
 * Check whether an IP/key is currently blocked due to repeated failed PIN attempts.
 * Returns { blocked: boolean, retryAfterSeconds: number }.
 */
function checkPinBlock(key) {
  const entry = failedAttempts.get(key);
  if (!entry) return { blocked: false, retryAfterSeconds: 0 };

  const now = Date.now();
  if (entry.blockedUntil && now < entry.blockedUntil) {
    return {
      blocked: true,
      retryAfterSeconds: Math.ceil((entry.blockedUntil - now) / 1000),
    };
  }

  // Clear expired block or window
  if (entry.blockedUntil && now >= entry.blockedUntil) {
    failedAttempts.delete(key);
  } else if (now - entry.firstAttempt > ATTEMPT_WINDOW_MS) {
    failedAttempts.delete(key);
  }

  return { blocked: false, retryAfterSeconds: 0 };
}

/**
 * Record a failed PIN attempt. Blocks for 15 minutes after 5 wrong attempts.
 * Returns { blocked: boolean, remainingAttempts: number, retryAfterSeconds: number }.
 */
function recordFailedPin(key) {
  const now = Date.now();
  let entry = failedAttempts.get(key);

  if (!entry || now - entry.firstAttempt > ATTEMPT_WINDOW_MS) {
    entry = { count: 0, firstAttempt: now, blockedUntil: null };
  }

  entry.count += 1;

  if (entry.count >= MAX_FAILED_PIN_ATTEMPTS) {
    entry.blockedUntil = now + BLOCK_DURATION_MS;
    failedAttempts.set(key, entry);
    return {
      blocked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(BLOCK_DURATION_MS / 1000),
    };
  }

  failedAttempts.set(key, entry);
  return {
    blocked: false,
    remainingAttempts: MAX_FAILED_PIN_ATTEMPTS - entry.count,
    retryAfterSeconds: 0,
  };
}

/**
 * Reset failed PIN attempts after a successful join.
 */
function clearPinAttempts(key) {
  failedAttempts.delete(key);
}

// Express general API rate limiter
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' },
});

// Express PIN join limiter (extra layer alongside shared tracker)
const pinHttpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // generous overall cap; actual 5-wrong-attempt block enforced by shared tracker
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many PIN attempts. Please try again in 15 minutes.' },
});

// Express room creation limiter
const createRoomLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many rooms created. Please try again later.' },
});

// Simple per-socket event flood limiter (for sendMessage, typing, etc.)
function createSocketEventLimiter(maxEvents = 40, windowMs = 10000) {
  const buckets = new Map();
  return function allowEvent(socketId) {
    const now = Date.now();
    let bucket = buckets.get(socketId);
    if (!bucket || now - bucket.start > windowMs) {
      bucket = { start: now, count: 0 };
    }
    bucket.count += 1;
    buckets.set(socketId, bucket);
    if (buckets.size > 5000) {
      for (const [id, b] of buckets.entries()) {
        if (now - b.start > windowMs) buckets.delete(id);
      }
    }
    return bucket.count <= maxEvents;
  };
}

module.exports = {
  MAX_FAILED_PIN_ATTEMPTS,
  normalizeIp,
  getSocketClientIp,
  checkPinBlock,
  recordFailedPin,
  clearPinAttempts,
  apiLimiter,
  pinHttpLimiter,
  createRoomLimiter,
  createSocketEventLimiter,
};
