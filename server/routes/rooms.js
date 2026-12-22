const express = require('express');
const Room = require('../models/Room');
const Message = require('../models/Message');
const generateUniquePin = require('../utils/generatePin');
const {
  computePinLookup,
  hashPin,
  verifyPin,
  generateSalt,
  generateUserId,
  generateCreatorKey,
  hashCreatorKey,
  verifyCreatorKey,
  signRoomToken,
} = require('../utils/crypto');
const { isValidPin, sanitizeName, sanitizeRoomName } = require('../utils/sanitize');
const { requireRoomAuth } = require('../middleware/auth');
const {
  normalizeIp,
  checkPinBlock,
  recordFailedPin,
  clearPinAttempts,
  pinHttpLimiter,
  createRoomLimiter,
} = require('../middleware/rateLimit');

const router = express.Router();
const MAX_ROOM_USERS = parseInt(process.env.MAX_ROOM_USERS, 10) || 10;

/**
 * POST /api/rooms/create
 * Accepts an optional custom 6-digit PIN from the creator, or generates a unique random one.
 * Hashes the PIN with bcrypt, stores creatorId + creatorKeyHash, and issues a short-lived JWT.
 */
router.post('/create', createRoomLimiter, async (req, res) => {
  try {
    const userName = sanitizeName(req.body?.name);
    const roomName = sanitizeRoomName(req.body?.roomName);
    const customPinRaw = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';

    let pin;
    let pinLookup;

    if (customPinRaw.length > 0) {
      if (!isValidPin(customPinRaw)) {
        return res.status(400).json({ error: 'Custom PIN must be exactly 6 numeric digits.' });
      }
      pin = customPinRaw;
      pinLookup = computePinLookup(pin);
      const exists = await Room.exists({ pinLookup });
      if (exists) {
        return res.status(409).json({
          error: 'This PIN is already in use. Please choose a different 6-digit PIN.',
        });
      }
    } else {
      const generated = await generateUniquePin();
      pin = generated.pin;
      pinLookup = generated.pinLookup;
    }

    const pinHash = await hashPin(pin);
    const salt = generateSalt();
    const userId = generateUserId();
    const creatorKey = generateCreatorKey();
    const creatorKeyHash = hashCreatorKey(creatorKey);

    const room = await Room.create({
      roomName,
      pinLookup,
      pinHash,
      salt,
      creatorId: userId,
      creatorKeyHash,
      members: [
        {
          userId,
          name: userName,
          online: false, // Flipped to true once the socket connects
          lastSeen: new Date(),
        },
      ],
    });

    const token = signRoomToken({
      roomId: room._id,
      userId,
      userName,
    });

    return res.status(201).json({
      roomId: String(room._id),
      roomName: room.roomName,
      pin, // Returned once to the creator so they can share it
      salt,
      token,
      userId,
      userName,
      isCreator: true,
      creatorKey, // Stored locally on creator's device to reclaim creator rights after closing tab
      maxUsers: MAX_ROOM_USERS,
      members: room.members,
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({
        error: 'This PIN is already in use. Please choose a different 6-digit PIN.',
      });
    }
    console.error('[Rooms] Create error:', err.message);
    return res.status(500).json({ error: 'Failed to create room. Please try again.' });
  }
});

/**
 * POST /api/rooms/join
 * Validates the 6-digit PIN against bcrypt hash with brute-force protection.
 */
router.post('/join', pinHttpLimiter, async (req, res) => {
  try {
    const ip = normalizeIp(req.ip);
    const blockStatus = checkPinBlock(ip);
    if (blockStatus.blocked) {
      const minutes = Math.ceil(blockStatus.retryAfterSeconds / 60);
      return res.status(429).json({
        error: `Too many wrong attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        retryAfterSeconds: blockStatus.retryAfterSeconds,
      });
    }

    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!isValidPin(pin)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit PIN.' });
    }

    const pinLookup = computePinLookup(pin);
    const room = await Room.findOne({ pinLookup });

    // Constant-shape failure response whether room exists or hash fails
    const valid = room ? await verifyPin(pin, room.pinHash) : false;
    if (!room || !valid) {
      const result = recordFailedPin(ip);
      if (result.blocked) {
        return res.status(429).json({
          error: 'Too many wrong attempts. Blocked for 15 minutes.',
          retryAfterSeconds: result.retryAfterSeconds,
        });
      }
      return res.status(401).json({
        error: 'Invalid PIN',
        remainingAttempts: result.remainingAttempts,
      });
    }

    clearPinAttempts(ip);

    const userName = sanitizeName(req.body?.name);
    const candidateCreatorKey = typeof req.body?.creatorKey === 'string' ? req.body.creatorKey : '';
    const isCreator = verifyCreatorKey(candidateCreatorKey, room.creatorKeyHash);

    // If the creator is rejoining from the same device, restore their original creatorId
    const userId = isCreator ? room.creatorId : generateUserId();
    const existingMember = room.members.find((m) => m.userId === userId);

    if (!existingMember) {
      // Enforce room capacity for new members
      if (room.members.length >= MAX_ROOM_USERS) {
        return res.status(403).json({
          error: `Room is full (maximum ${MAX_ROOM_USERS} users).`,
        });
      }
      room.members.push({
        userId,
        name: userName,
        online: false,
        lastSeen: new Date(),
      });
    } else {
      existingMember.name = userName;
      existingMember.lastSeen = new Date();
    }

    await room.save();

    const token = signRoomToken({
      roomId: room._id,
      userId,
      userName,
    });

    return res.status(200).json({
      roomId: String(room._id),
      roomName: room.roomName || 'Private Room',
      salt: room.salt,
      token,
      userId,
      userName,
      isCreator,
      maxUsers: MAX_ROOM_USERS,
      members: room.members,
    });
  } catch (err) {
    console.error('[Rooms] Join error:', err.message);
    return res.status(500).json({ error: 'Failed to join room. Please try again.' });
  }
});

/**
 * DELETE /api/rooms/:roomId
 * Permanently disbands (deletes) the room and all its messages.
 * Strictly restricted to the room creator (verified server-side via JWT).
 */
router.delete('/:roomId', requireRoomAuth, async (req, res) => {
  try {
    const { roomId, userId } = req.roomAuth;
    const room = await Room.findById(roomId).select('creatorId');
    if (!room) {
      return res.status(404).json({ error: 'Room no longer exists.' });
    }

    if (room.creatorId !== userId) {
      return res.status(403).json({ error: 'Only the room creator can disband this room.' });
    }

    await Promise.all([
      Message.deleteMany({ roomId }),
      Room.deleteOne({ _id: roomId }),
    ]);

    const io = req.app.get('io');
    if (io) {
      io.to(roomId).emit('roomDisbanded', {
        roomId,
        message: 'This room has been disbanded by the creator.',
      });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('[Rooms] Disband error:', err.message);
    return res.status(500).json({ error: 'Failed to disband room.' });
  }
});

/**
 * GET /api/rooms/:roomId/messages
 * Returns encrypted message history filtered for the authenticated user
 * (excludes messages where deletedFor contains userId).
 */
router.get('/:roomId/messages', requireRoomAuth, async (req, res) => {
  try {
    const { roomId, userId } = req.roomAuth;
    const room = await Room.findById(roomId).select('roomName members salt creatorId createdAt');
    if (!room) {
      return res.status(404).json({ error: 'Room no longer exists.' });
    }

    const messages = await Message.find({
      roomId,
      deletedFor: { $ne: userId },
    })
      .sort({ createdAt: 1 })
      .limit(500)
      .lean();

    const sanitized = messages.map((msg) => ({
      _id: String(msg._id),
      roomId: String(msg.roomId),
      senderId: msg.senderId,
      senderName: msg.senderName,
      ciphertext: msg.deleted ? '' : msg.ciphertext,
      iv: msg.deleted ? '' : msg.iv,
      replyTo: msg.deleted ? null : msg.replyTo,
      status: msg.status,
      seenBy: msg.seenBy || [],
      edited: Boolean(msg.edited),
      editedAt: msg.editedAt || null,
      deleted: Boolean(msg.deleted),
      createdAt: msg.createdAt,
    }));

    return res.json({
      messages: sanitized,
      members: room.members,
      salt: room.salt,
      roomName: room.roomName || 'Private Room',
      isCreator: room.creatorId === userId,
    });
  } catch (err) {
    console.error('[Rooms] Fetch messages error:', err.message);
    return res.status(500).json({ error: 'Failed to load messages.' });
  }
});

/**
 * POST /api/rooms/:roomId/clear
 * "Clear all chat" (for me only) — adds userId to deletedFor on all current messages.
 */
router.post('/:roomId/clear', requireRoomAuth, async (req, res) => {
  try {
    const { roomId, userId } = req.roomAuth;
    await Message.updateMany(
      { roomId },
      { $addToSet: { deletedFor: userId } }
    );
    return res.json({ success: true });
  } catch (err) {
    console.error('[Rooms] Clear chat error:', err.message);
    return res.status(500).json({ error: 'Failed to clear chat history.' });
  }
});

/**
 * POST /api/rooms/:roomId/clear-everyone
 * Permanently deletes ALL messages in the room for everyone (keeps room open).
 * Strictly restricted to the room creator (verified server-side via JWT).
 */
router.post('/:roomId/clear-everyone', requireRoomAuth, async (req, res) => {
  try {
    const { roomId, userId, userName } = req.roomAuth;
    const room = await Room.findById(roomId).select('creatorId');
    if (!room) {
      return res.status(404).json({ error: 'Room no longer exists.' });
    }

    if (room.creatorId !== userId) {
      return res.status(403).json({
        error: 'Only the room creator can clear the chat for everyone.',
      });
    }

    await Message.deleteMany({ roomId });

    const io = req.app.get('io');
    if (io) {
      io.to(roomId).emit('chatCleared', {
        roomId,
        mode: 'everyone',
        by: userName,
        message: 'Chat was cleared for everyone by the creator.',
      });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('[Rooms] Clear chat for everyone error:', err.message);
    return res.status(500).json({ error: 'Failed to clear chat for everyone.' });
  }
});

module.exports = router;
