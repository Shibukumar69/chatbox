const mongoose = require('mongoose');

const replyToSchema = new mongoose.Schema(
  {
    messageId: {
      type: String,
      required: true,
    },
    senderName: {
      type: String,
      required: true,
      maxlength: 24,
    },
    // Reply preview stays end-to-end encrypted; server never sees plaintext
    ciphertext: {
      type: String,
      default: '',
    },
    iv: {
      type: String,
      default: '',
    },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema({
  roomId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Room',
    required: true,
    index: true,
  },
  senderId: {
    type: String,
    required: true,
    index: true,
  },
  senderName: {
    type: String,
    required: true,
    maxlength: 24,
    trim: true,
  },
  // Encrypted message payload (base64 AES-GCM ciphertext). Wiped on "delete for everyone".
  ciphertext: {
    type: String,
    default: '',
  },
  // Random 12-byte initialization vector (base64). Wiped on "delete for everyone".
  iv: {
    type: String,
    default: '',
  },
  replyTo: {
    type: replyToSchema,
    default: null,
  },
  status: {
    type: String,
    enum: ['sent', 'delivered', 'seen'],
    default: 'sent',
  },
  seenBy: {
    type: [String],
    default: [],
  },
  // True when edited by the sender (allowed within 1 minute of sending)
  edited: {
    type: Boolean,
    default: false,
  },
  editedAt: {
    type: Date,
    default: null,
  },
  // True when deleted for everyone (ciphertext permanently wiped)
  deleted: {
    type: Boolean,
    default: false,
  },
  // Users who selected "delete for me" or "clear all chat"
  deletedFor: {
    type: [String],
    default: [],
  },
  // Messages persist until explicitly deleted or room is disbanded by the creator (no TTL)
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

// Fast chronological history lookup per room
messageSchema.index({ roomId: 1, createdAt: 1 });

module.exports = mongoose.model('Message', messageSchema);
