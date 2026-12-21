const crypto = require('crypto');
const Room = require('../models/Room');
const { computePinLookup } = require('./crypto');

const MAX_COLLISION_RETRIES = 25;

/**
 * Generate a cryptographically secure random 6-digit numeric PIN
 * guaranteed not to collide with any active room.
 */
async function generateUniquePin() {
  for (let attempt = 0; attempt < MAX_COLLISION_RETRIES; attempt += 1) {
    const pin = crypto.randomInt(0, 1000000).toString().padStart(6, '0');
    const pinLookup = computePinLookup(pin);
    const exists = await Room.exists({ pinLookup });
    if (!exists) {
      return { pin, pinLookup };
    }
  }
  throw new Error('Unable to generate a unique room PIN. Please try again.');
}

module.exports = generateUniquePin;
