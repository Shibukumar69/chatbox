const crypto = require('crypto');
const mongoose = require('mongoose');

const PIN_REGEX = /^\d{6}$/;
const BASE64_REGEX = /^[A-Za-z0-9+/=]+$/;

// Max ciphertext length (~3.5 MB to accommodate encrypted 2 MB image data URL + JSON overhead)
const MAX_CIPHERTEXT_LENGTH = 3_600_000;
const MAX_IV_LENGTH = 64;
const MAX_REPLY_CIPHERTEXT_LENGTH = 2048;

function isValidPin(pin) {
  return typeof pin === 'string' && PIN_REGEX.test(pin);
}

function isValidObjectId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

function generateGuestName() {
  const suffix = crypto.randomInt(1000, 10000);
  return `Guest-${suffix}`;
}

/**
 * Sanitize a display name: strip HTML brackets & control characters, cap at 24 chars.
 */
function sanitizeName(raw) {
  if (typeof raw !== 'string') return generateGuestName();
  const cleaned = raw
    // Remove ASCII control characters
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]/g, '')
    // Strip HTML tags and stray angle brackets to mitigate XSS
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return cleaned || generateGuestName();
}

/**
 * Sanitize a room name: strip HTML tags & control characters, cap at 40 chars.
 */
function sanitizeRoomName(raw) {
  if (typeof raw !== 'string') return 'Private Room';
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return cleaned || 'Private Room';
}

function isValidCiphertext(ciphertext, maxLen = MAX_CIPHERTEXT_LENGTH) {
  return (
    typeof ciphertext === 'string' &&
    ciphertext.length > 0 &&
    ciphertext.length <= maxLen &&
    BASE64_REGEX.test(ciphertext)
  );
}

function isValidIv(iv) {
  return (
    typeof iv === 'string' &&
    iv.length >= 12 &&
    iv.length <= MAX_IV_LENGTH &&
    BASE64_REGEX.test(iv)
  );
}

function sanitizeReplyTo(replyTo) {
  if (!replyTo || typeof replyTo !== 'object') return null;
  const { messageId, senderName, ciphertext, iv } = replyTo;
  if (!isValidObjectId(messageId)) return null;

  const safeCiphertext =
    typeof ciphertext === 'string' && ciphertext.length <= MAX_REPLY_CIPHERTEXT_LENGTH && BASE64_REGEX.test(ciphertext)
      ? ciphertext
      : '';
  const safeIv = isValidIv(iv) ? iv : '';

  return {
    messageId,
    senderName: sanitizeName(senderName),
    ciphertext: safeCiphertext,
    iv: safeIv,
  };
}

module.exports = {
  isValidPin,
  isValidObjectId,
  generateGuestName,
  sanitizeName,
  sanitizeRoomName,
  isValidCiphertext,
  isValidIv,
  sanitizeReplyTo,
  MAX_CIPHERTEXT_LENGTH,
};
