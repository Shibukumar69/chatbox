const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
      maxlength: 24,
      trim: true,
    },
    online: {
      type: Boolean,
      default: false,
    },
    lastSeen: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const roomSchema = new mongoose.Schema({
  // Human-readable room name chosen by the creator
  roomName: {
    type: String,
    trim: true,
    maxlength: 40,
    default: 'Private Room',
  },
  // HMAC-SHA256 keyed lookup token (never stores plaintext PIN)
  pinLookup: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  // bcrypt hash of the 6-digit PIN
  pinHash: {
    type: String,
    required: true,
  },
  // Per-room random salt (hex) used by clients for PBKDF2 AES-GCM key derivation
  salt: {
    type: String,
    required: true,
  },
  // Only this userId is allowed to disband (permanently delete) the room
  creatorId: {
    type: String,
    required: true,
  },
  // SHA-256 hash of a random secret returned once to the creator so they can
  // reclaim creator rights if they close the tab and rejoin from the same device
  creatorKeyHash: {
    type: String,
    default: '',
  },
  members: {
    type: [memberSchema],
    default: [],
  },
  // Rooms persist permanently until explicitly disbanded by the creator (no TTL)
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

module.exports = mongoose.model('Room', roomSchema);
