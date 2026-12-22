const Room = require('./models/Room');
const Message = require('./models/Message');
const generateUniquePin = require('./utils/generatePin');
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
  verifyRoomToken,
} = require('./utils/crypto');
const {
  isValidPin,
  isValidObjectId,
  sanitizeName,
  sanitizeRoomName,
  isValidCiphertext,
  isValidIv,
  sanitizeReplyTo,
} = require('./utils/sanitize');
const { verifySocketSession } = require('./middleware/auth');
const {
  getSocketClientIp,
  checkPinBlock,
  recordFailedPin,
  clearPinAttempts,
  createSocketEventLimiter,
} = require('./middleware/rateLimit');

const MAX_ROOM_USERS = parseInt(process.env.MAX_ROOM_USERS, 10) || 10;
// Strict 1-minute window for sender to edit or delete a message for everyone
const MESSAGE_ACTION_WINDOW_MS = 60 * 1000;

// Track users whose "joined the room" system message was already broadcast
const announcedUsers = new Map();
// Track typing users per room so disconnects clear stale indicators
const roomTypingUsers = new Map();

const allowMessageEvent = createSocketEventLimiter(25, 10000);
const allowTypingEvent = createSocketEventLimiter(40, 10000);
const allowStatusEvent = createSocketEventLimiter(120, 10000);

async function deleteRoomAndMessages(roomId) {
  announcedUsers.delete(roomId);
  roomTypingUsers.delete(roomId);
  try {
    await Promise.all([
      Message.deleteMany({ roomId }),
      Room.deleteOne({ _id: roomId }),
    ]);
  } catch (err) {
    console.error('[Socket] Room cleanup error:', err.message);
  }
}

function markUserAnnounced(roomId, userId) {
  let set = announcedUsers.get(roomId);
  if (!set) {
    set = new Set();
    announcedUsers.set(roomId, set);
  }
  const isFirst = !set.has(userId);
  set.add(userId);
  return isFirst;
}

function clearUserAnnounced(roomId, userId) {
  const set = announcedUsers.get(roomId);
  if (set) set.delete(userId);
}

function setUserTyping(roomId, userId, isTyping) {
  let set = roomTypingUsers.get(roomId);
  if (isTyping) {
    if (!set) {
      set = new Set();
      roomTypingUsers.set(roomId, set);
    }
    set.add(userId);
  } else if (set) {
    set.delete(userId);
  }
}

/**
 * Check if a userId still has at least one connected socket in the room.
 */
async function userHasOtherSockets(io, roomId, userId, excludeSocketId = null) {
  const sockets = await io.in(roomId).fetchSockets();
  return sockets.some(
    (s) => s.id !== excludeSocketId && s.data?.userId === userId
  );
}

/**
 * Bind a socket to a verified room session, mark member online, and notify room.
 */
async function attachSocketToRoom(io, socket, { roomId, userId, userName, token, salt, shouldAnnounceJoin }) {
  socket.data.token = token;
  socket.data.roomId = roomId;
  socket.data.userId = userId;
  socket.data.userName = userName;

  await socket.join(roomId);

  const now = new Date();
  // Try updating existing member online flag
  let room = await Room.findOneAndUpdate(
    { _id: roomId, 'members.userId': userId },
    {
      $set: {
        'members.$.online': true,
        'members.$.lastSeen': now,
        'members.$.name': userName,
      },
    },
    { new: true }
  );

  // If member wasn't in the array yet (e.g. removed after grace), re-add only if under capacity
  if (!room) {
    const existing = await Room.findById(roomId);
    if (!existing) {
      return { error: 'Room no longer exists.' };
    }
    if (existing.members.length >= MAX_ROOM_USERS) {
      return { error: `Room is full (maximum ${MAX_ROOM_USERS} users).` };
    }
    existing.members.push({ userId, name: userName, online: true, lastSeen: now });
    await existing.save();
    room = existing;
  }

  const members = room.members;
  const resolvedSalt = salt || room.salt;

  socket.emit('joinSuccess', {
    roomId: String(room._id),
    roomName: room.roomName || 'Private Room',
    salt: resolvedSalt,
    token,
    userId,
    userName,
    isCreator: room.creatorId === userId,
    creatorId: room.creatorId,
    maxUsers: MAX_ROOM_USERS,
    members,
  });

  // Notify room of online status and updated member list
  socket.to(roomId).emit('userOnline', {
    userId,
    userName,
    lastSeen: now.toISOString(),
  });
  io.to(roomId).emit('memberList', { members });

  // Send "joined the room" system message only once per user entry (not on refresh)
  const isFirstAnnounce = markUserAnnounced(roomId, userId);
  if (shouldAnnounceJoin && isFirstAnnounce) {
    socket.to(roomId).emit('systemMessage', {
      id: `sys-${Date.now()}-${userId.slice(0, 6)}`,
      text: `${userName} joined the room`,
      timestamp: now.toISOString(),
    });
  }

  return { room };
}

function registerSocketHandlers(io) {
  io.on('connection', (socket) => {
    const clientIp = getSocketClientIp(socket);

    /**
     * CREATE ROOM (Socket flow)
     * Client emits: createRoom { name, pin? }
     * Server emits: roomCreated { roomId, pin, salt, token, userId, userName, isCreator, creatorKey, maxUsers, members }
     */
    socket.on('createRoom', async (payload = {}, callback) => {
      try {
        const userName = sanitizeName(payload.name);
        const roomName = sanitizeRoomName(payload.roomName);
        const customPinRaw = typeof payload.pin === 'string' ? payload.pin.trim() : '';

        let pin;
        let pinLookup;
        if (customPinRaw.length > 0) {
          if (!isValidPin(customPinRaw)) {
            const errorMsg = 'Custom PIN must be exactly 6 numeric digits.';
            socket.emit('joinError', { error: errorMsg });
            if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
            return;
          }
          pin = customPinRaw;
          pinLookup = computePinLookup(pin);
          const exists = await Room.exists({ pinLookup });
          if (exists) {
            const errorMsg = 'This PIN is already in use. Please choose a different 6-digit PIN.';
            socket.emit('joinError', { error: errorMsg });
            if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
            return;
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
        const now = new Date();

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
              online: true,
              lastSeen: now,
            },
          ],
        });

        const roomId = String(room._id);
        const token = signRoomToken({ roomId, userId, userName });

        socket.data.token = token;
        socket.data.roomId = roomId;
        socket.data.userId = userId;
        socket.data.userName = userName;

        await socket.join(roomId);
        markUserAnnounced(roomId, userId);

        const response = {
          roomId,
          roomName: room.roomName,
          pin, // Returned once to creator
          salt,
          token,
          userId,
          userName,
          isCreator: true,
          creatorKey,
          maxUsers: MAX_ROOM_USERS,
          members: room.members,
        };

        socket.emit('roomCreated', response);
        if (typeof callback === 'function') callback({ ok: true, ...response });
      } catch (err) {
        console.error('[Socket] createRoom error:', err.message);
        const errorMsg =
          err && err.code === 11000
            ? 'This PIN is already in use. Please choose a different 6-digit PIN.'
            : 'Failed to create room. Please try again.';
        socket.emit('joinError', { error: errorMsg });
        if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
      }
    });

    /**
     * JOIN ROOM (Socket flow)
     * Supports two modes:
     *   a) { token } — authenticates and joins socket to room (after REST create/join or page refresh)
     *   b) { pin, name } — verifies 6-digit PIN with bcrypt + brute-force protection and issues JWT
     */
    socket.on('joinRoom', async (payload = {}, callback) => {
      try {
        // Mode A: Join/rejoin using an existing short-lived JWT token
        if (typeof payload.token === 'string' && payload.token.length > 0) {
          let decoded;
          try {
            decoded = verifyRoomToken(payload.token);
          } catch {
            const errorMsg = 'Session expired. Please rejoin with the PIN.';
            socket.emit('joinError', { error: errorMsg, code: 'TOKEN_EXPIRED' });
            if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
            return;
          }

          if (!isValidObjectId(decoded.roomId)) {
            socket.emit('joinError', { error: 'Invalid room session.' });
            return;
          }

          const room = await Room.findById(decoded.roomId);
          if (!room) {
            const errorMsg = 'This room has expired or been closed.';
            socket.emit('joinError', { error: errorMsg, code: 'ROOM_NOT_FOUND' });
            if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
            return;
          }

          // Re-check room membership or capacity
          const isMember = room.members.some((m) => m.userId === decoded.userId);
          if (!isMember && room.members.length >= MAX_ROOM_USERS) {
            const errorMsg = `Room is full (maximum ${MAX_ROOM_USERS} users).`;
            socket.emit('joinError', { error: errorMsg });
            if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
            return;
          }

          const result = await attachSocketToRoom(io, socket, {
            roomId: decoded.roomId,
            userId: decoded.userId,
            userName: sanitizeName(decoded.userName),
            token: payload.token,
            salt: room.salt,
            shouldAnnounceJoin: true,
          });

          if (result.error) {
            socket.emit('joinError', { error: result.error });
            if (typeof callback === 'function') callback({ ok: false, error: result.error });
            return;
          }

          if (typeof callback === 'function') callback({ ok: true, roomId: decoded.roomId });
          return;
        }

        // Mode B: Join using 6-digit PIN (strict rate limiting)
        const blockStatus = checkPinBlock(clientIp);
        if (blockStatus.blocked) {
          const minutes = Math.ceil(blockStatus.retryAfterSeconds / 60);
          const errorMsg = `Too many wrong attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
          socket.emit('joinError', {
            error: errorMsg,
            retryAfterSeconds: blockStatus.retryAfterSeconds,
          });
          if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
          return;
        }

        const pin = typeof payload.pin === 'string' ? payload.pin.trim() : '';
        if (!isValidPin(pin)) {
          const errorMsg = 'Please enter a valid 6-digit PIN.';
          socket.emit('joinError', { error: errorMsg });
          if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
          return;
        }

        const pinLookup = computePinLookup(pin);
        const room = await Room.findOne({ pinLookup });
        const valid = room ? await verifyPin(pin, room.pinHash) : false;

        if (!room || !valid) {
          const attempt = recordFailedPin(clientIp);
          if (attempt.blocked) {
            const errorMsg = 'Too many wrong attempts. Blocked for 15 minutes.';
            socket.emit('joinError', {
              error: errorMsg,
              retryAfterSeconds: attempt.retryAfterSeconds,
            });
            if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
            return;
          }
          const errorMsg = 'Invalid PIN';
          socket.emit('joinError', {
            error: errorMsg,
            remainingAttempts: attempt.remainingAttempts,
          });
          if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
          return;
        }

        clearPinAttempts(clientIp);

        const roomId = String(room._id);
        const candidateCreatorKey = typeof payload.creatorKey === 'string' ? payload.creatorKey : '';
        const isCreator = verifyCreatorKey(candidateCreatorKey, room.creatorKeyHash);
        const userId = isCreator ? room.creatorId : generateUserId();
        const userName = sanitizeName(payload.name);
        const token = signRoomToken({ roomId, userId, userName });

        const existingMember = room.members.find((m) => m.userId === userId);
        if (!existingMember) {
          if (room.members.length >= MAX_ROOM_USERS) {
            const errorMsg = `Room is full (maximum ${MAX_ROOM_USERS} users).`;
            socket.emit('joinError', { error: errorMsg });
            if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
            return;
          }
          room.members.push({
            userId,
            name: userName,
            online: true,
            lastSeen: new Date(),
          });
        } else {
          existingMember.name = userName;
          existingMember.online = true;
          existingMember.lastSeen = new Date();
        }
        await room.save();

        await attachSocketToRoom(io, socket, {
          roomId,
          userId,
          userName,
          token,
          salt: room.salt,
          shouldAnnounceJoin: true,
        });

        if (typeof callback === 'function') callback({ ok: true, roomId });
      } catch (err) {
        console.error('[Socket] joinRoom error:', err.message);
        const errorMsg = 'Failed to join room. Please try again.';
        socket.emit('joinError', { error: errorMsg });
        if (typeof callback === 'function') callback({ ok: false, error: errorMsg });
      }
    });

    /**
     * SEND MESSAGE (End-to-End Encrypted)
     * Client emits: sendMessage { ciphertext, iv, replyTo?, clientTempId? }
     * Server NEVER sees or logs plaintext.
     */
    socket.on('sendMessage', async (payload = {}, callback) => {
      const auth = verifySocketSession(socket);
      if (!auth.ok) {
        socket.emit('joinError', { error: auth.error, code: 'UNAUTHORIZED' });
        if (typeof callback === 'function') callback({ ok: false, error: auth.error });
        return;
      }

      if (!allowMessageEvent(socket.id)) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Sending too fast. Please wait a moment.' });
        }
        return;
      }

      const { roomId, userId, userName } = auth.session;
      const { ciphertext, iv, replyTo, clientTempId } = payload;

      if (!isValidCiphertext(ciphertext) || !isValidIv(iv)) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Invalid message payload.' });
        }
        return;
      }

      try {
        const sanitizedReply = sanitizeReplyTo(replyTo);

        const message = await Message.create({
          roomId,
          senderId: userId,
          senderName: userName,
          ciphertext,
          iv,
          replyTo: sanitizedReply,
          status: 'sent',
          seenBy: [userId],
          deleted: false,
          deletedFor: [],
        });

        // Clear sender typing state immediately upon sending
        setUserTyping(roomId, userId, false);
        socket.to(roomId).emit('userStoppedTyping', { userId, userName });

        const outbound = {
          _id: String(message._id),
          roomId: String(message.roomId),
          senderId: message.senderId,
          senderName: message.senderName,
          ciphertext: message.ciphertext,
          iv: message.iv,
          replyTo: message.replyTo,
          status: message.status,
          seenBy: message.seenBy,
          edited: false,
          editedAt: null,
          deleted: false,
          createdAt: message.createdAt,
          clientTempId: typeof clientTempId === 'string' ? clientTempId : undefined,
        };

        io.to(roomId).emit('newMessage', outbound);
        if (typeof callback === 'function') callback({ ok: true, messageId: outbound._id });
      } catch (err) {
        console.error('[Socket] sendMessage error:', err.message);
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Failed to send message.' });
        }
      }
    });

    /**
     * TYPING START
     */
    socket.on('typingStart', () => {
      const auth = verifySocketSession(socket);
      if (!auth.ok || !allowTypingEvent(socket.id)) return;

      const { roomId, userId, userName } = auth.session;
      setUserTyping(roomId, userId, true);
      socket.to(roomId).emit('userTyping', { userId, userName });
    });

    /**
     * TYPING STOP
     */
    socket.on('typingStop', () => {
      const auth = verifySocketSession(socket);
      if (!auth.ok || !allowTypingEvent(socket.id)) return;

      const { roomId, userId, userName } = auth.session;
      setUserTyping(roomId, userId, false);
      socket.to(roomId).emit('userStoppedTyping', { userId, userName });
    });

    /**
     * MESSAGE DELIVERED
     * Upgrades message status from "sent" -> "delivered" (never downgrades from "seen").
     */
    socket.on('messageDelivered', async (payload = {}) => {
      const auth = verifySocketSession(socket);
      if (!auth.ok || !allowStatusEvent(socket.id)) return;

      const { roomId, userId } = auth.session;
      const { messageId } = payload;
      if (!isValidObjectId(messageId)) return;

      try {
        const updated = await Message.findOneAndUpdate(
          {
            _id: messageId,
            roomId,
            senderId: { $ne: userId },
            status: 'sent',
            deleted: false,
          },
          { $set: { status: 'delivered' } },
          { new: true }
        ).select('_id status seenBy');

        if (updated) {
          io.to(roomId).emit('statusUpdate', {
            messageId: String(updated._id),
            status: updated.status,
            seenBy: updated.seenBy,
          });
        }
      } catch (err) {
        console.error('[Socket] messageDelivered error:', err.message);
      }
    });

    /**
     * MESSAGE SEEN
     * Triggered when the receiver's client detects the message is visible in their viewport.
     */
    socket.on('messageSeen', async (payload = {}) => {
      const auth = verifySocketSession(socket);
      if (!auth.ok || !allowStatusEvent(socket.id)) return;

      const { roomId, userId } = auth.session;
      const { messageId } = payload;
      if (!isValidObjectId(messageId)) return;

      try {
        const updated = await Message.findOneAndUpdate(
          {
            _id: messageId,
            roomId,
            senderId: { $ne: userId },
            deleted: false,
            seenBy: { $ne: userId },
          },
          {
            $addToSet: { seenBy: userId },
            $set: { status: 'seen' },
          },
          { new: true }
        ).select('_id status seenBy');

        if (updated) {
          io.to(roomId).emit('statusUpdate', {
            messageId: String(updated._id),
            status: updated.status,
            seenBy: updated.seenBy,
          });
        }
      } catch (err) {
        console.error('[Socket] messageSeen error:', err.message);
      }
    });

    /**
     * EDIT MESSAGE (Sender ONLY, strictly within 1 minute of sending)
     * Client emits: editMessage { messageId, ciphertext, iv }
     * Server broadcasts: messageEdited { messageId, ciphertext, iv, edited: true, editedAt }
     */
    socket.on('editMessage', async (payload = {}, callback) => {
      const auth = verifySocketSession(socket);
      if (!auth.ok) {
        socket.emit('joinError', { error: auth.error, code: 'UNAUTHORIZED' });
        if (typeof callback === 'function') callback({ ok: false, error: auth.error });
        return;
      }

      if (!allowMessageEvent(socket.id)) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Too many requests. Please wait a moment.' });
        }
        return;
      }

      const { roomId, userId } = auth.session;
      const { messageId, ciphertext, iv } = payload;

      if (!isValidObjectId(messageId) || !isValidCiphertext(ciphertext) || !isValidIv(iv)) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Invalid edit payload.' });
        }
        return;
      }

      try {
        const message = await Message.findOne({ _id: messageId, roomId });
        if (!message || message.deleted) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Message not found or already deleted.' });
          }
          return;
        }

        // Strict server-side ownership check
        if (message.senderId !== userId) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Only the sender can edit this message.' });
          }
          return;
        }

        // Strict server-side 1-minute edit window check
        const ageMs = Date.now() - new Date(message.createdAt).getTime();
        if (ageMs > MESSAGE_ACTION_WINDOW_MS) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Messages can only be edited within 1 minute of sending.' });
          }
          return;
        }

        const editedAt = new Date();
        message.ciphertext = ciphertext;
        message.iv = iv;
        message.edited = true;
        message.editedAt = editedAt;
        await message.save();

        io.to(roomId).emit('messageEdited', {
          messageId: String(message._id),
          ciphertext: message.ciphertext,
          iv: message.iv,
          edited: true,
          editedAt: editedAt.toISOString(),
        });

        if (typeof callback === 'function') callback({ ok: true });
      } catch (err) {
        console.error('[Socket] editMessage error:', err.message);
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Failed to edit message.' });
        }
      }
    });

    /**
     * DELETE MESSAGE
     * Client emits: deleteMessage { messageId, mode: "everyone" | "me" }
     *
     * Security: "everyone" permission check AND 1-minute time window are STRICTLY
     * enforced on the server using the verified JWT token's userId and createdAt.
     */
    socket.on('deleteMessage', async (payload = {}, callback) => {
      const auth = verifySocketSession(socket);
      if (!auth.ok) {
        socket.emit('joinError', { error: auth.error, code: 'UNAUTHORIZED' });
        if (typeof callback === 'function') callback({ ok: false, error: auth.error });
        return;
      }

      const { roomId, userId } = auth.session;
      const { messageId, mode } = payload;

      if (!isValidObjectId(messageId) || (mode !== 'everyone' && mode !== 'me')) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Invalid delete request.' });
        }
        return;
      }

      try {
        const message = await Message.findOne({ _id: messageId, roomId });
        if (!message) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Message not found.' });
          }
          return;
        }

        if (mode === 'everyone') {
          // Server-side ownership check: ONLY the original sender can delete for everyone
          if (message.senderId !== userId) {
            if (typeof callback === 'function') {
              callback({ ok: false, error: 'Only the sender can delete this message for everyone.' });
            }
            return;
          }

          // Strict server-side 1-minute window check
          const ageMs = Date.now() - new Date(message.createdAt).getTime();
          if (ageMs > MESSAGE_ACTION_WINDOW_MS) {
            if (typeof callback === 'function') {
              callback({
                ok: false,
                error: 'Delete for everyone is only allowed within 1 minute of sending.',
              });
            }
            return;
          }

          // Permanently wipe ciphertext, IV, and encrypted reply preview from MongoDB
          message.ciphertext = '';
          message.iv = '';
          message.replyTo = null;
          message.deleted = true;
          await message.save();

          // Also wipe encrypted previews inside any messages that quoted this message
          await Message.updateMany(
            { roomId, 'replyTo.messageId': String(message._id) },
            {
              $set: {
                'replyTo.ciphertext': '',
                'replyTo.iv': '',
              },
            }
          );

          io.to(roomId).emit('messageDeleted', {
            messageId: String(message._id),
            mode: 'everyone',
          });

          if (typeof callback === 'function') callback({ ok: true });
          return;
        }

        // Mode: "me" — hide only for this user
        await Message.updateOne(
          { _id: messageId, roomId },
          { $addToSet: { deletedFor: userId } }
        );

        // Emit only to sockets owned by this userId inside the room
        const roomSockets = await io.in(roomId).fetchSockets();
        for (const s of roomSockets) {
          if (s.data?.userId === userId) {
            s.emit('messageDeleted', {
              messageId: String(message._id),
              mode: 'me',
            });
          }
        }

        if (typeof callback === 'function') callback({ ok: true });
      } catch (err) {
        console.error('[Socket] deleteMessage error:', err.message);
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Failed to delete message.' });
        }
      }
    });

    /**
     * CLEAR CHAT FOR EVERYONE (Creator ONLY)
     * Strictly verifies room.creatorId === verifiedToken.userId on the server.
     * Permanently deletes ALL messages in MongoDB while keeping the room open.
     */
    socket.on('clearChatForEveryone', async (callback) => {
      const auth = verifySocketSession(socket);
      if (!auth.ok) {
        socket.emit('joinError', { error: auth.error, code: 'UNAUTHORIZED' });
        if (typeof callback === 'function') callback({ ok: false, error: auth.error });
        return;
      }

      const { roomId, userId, userName } = auth.session;
      try {
        const room = await Room.findById(roomId).select('creatorId');
        if (!room) {
          if (typeof callback === 'function') callback({ ok: false, error: 'Room no longer exists.' });
          return;
        }

        if (room.creatorId !== userId) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Only the room creator can clear the chat for everyone.' });
          }
          return;
        }

        await Message.deleteMany({ roomId });

        io.to(roomId).emit('chatCleared', {
          roomId,
          mode: 'everyone',
          by: userName,
          message: 'Chat was cleared for everyone by the creator.',
        });

        if (typeof callback === 'function') callback({ ok: true });
      } catch (err) {
        console.error('[Socket] clearChatForEveryone error:', err.message);
        if (typeof callback === 'function') {
          callback({ ok: false, error: 'Failed to clear chat for everyone.' });
        }
      }
    });

    /**
     * DISBAND ROOM (Creator ONLY)
     * Strictly verifies room.creatorId === verifiedToken.userId on the server.
     * Permanently deletes the room and all its messages, and notifies everyone.
     */
    socket.on('disbandRoom', async (callback) => {
      const auth = verifySocketSession(socket);
      if (!auth.ok) {
        if (typeof callback === 'function') callback({ ok: false, error: auth.error });
        return;
      }

      const { roomId, userId } = auth.session;
      try {
        const room = await Room.findById(roomId).select('creatorId');
        if (!room) {
          if (typeof callback === 'function') callback({ ok: false, error: 'Room no longer exists.' });
          return;
        }

        if (room.creatorId !== userId) {
          if (typeof callback === 'function') {
            callback({ ok: false, error: 'Only the room creator can disband this room.' });
          }
          return;
        }

        await deleteRoomAndMessages(roomId);

        io.to(roomId).emit('roomDisbanded', {
          roomId,
          message: 'This room has been disbanded by the creator.',
        });

        if (typeof callback === 'function') callback({ ok: true });
      } catch (err) {
        console.error('[Socket] disbandRoom error:', err.message);
        if (typeof callback === 'function') callback({ ok: false, error: 'Failed to disband room.' });
      }
    });

    /**
     * LEAVE ROOM (Explicit exit)
     * Does NOT disband/delete the room — only the creator can disband the room.
     */
    socket.on('leaveRoom', async () => {
      const auth = verifySocketSession(socket);
      if (!auth.ok) return;

      const { roomId, userId, userName } = auth.session;
      try {
        await socket.leave(roomId);
        socket.data.roomId = null;
        socket.data.token = null;

        setUserTyping(roomId, userId, false);
        socket.to(roomId).emit('userStoppedTyping', { userId, userName });

        const stillConnected = await userHasOtherSockets(io, roomId, userId, socket.id);
        if (stillConnected) return;

        clearUserAnnounced(roomId, userId);

        const now = new Date();
        const room = await Room.findByIdAndUpdate(
          roomId,
          { $pull: { members: { userId } } },
          { new: true }
        );

        if (!room) return;

        socket.to(roomId).emit('userOffline', {
          userId,
          userName,
          lastSeen: now.toISOString(),
        });
        socket.to(roomId).emit('systemMessage', {
          id: `sys-${Date.now()}-${userId.slice(0, 6)}`,
          text: `${userName} left the room`,
          timestamp: now.toISOString(),
        });
        io.to(roomId).emit('memberList', { members: room.members });
      } catch (err) {
        console.error('[Socket] leaveRoom error:', err.message);
      }
    });

    /**
     * DISCONNECT (tab closed, network drop, or page refresh)
     * Marks the member offline — does NOT disband/delete the room.
     */
    socket.on('disconnect', async () => {
      const { roomId, userId, userName } = socket.data || {};
      if (!roomId || !userId) return;

      try {
        setUserTyping(roomId, userId, false);
        socket.to(roomId).emit('userStoppedTyping', { userId, userName });

        const stillConnected = await userHasOtherSockets(io, roomId, userId, socket.id);
        if (stillConnected) return;

        const now = new Date();
        const room = await Room.findOneAndUpdate(
          { _id: roomId, 'members.userId': userId },
          {
            $set: {
              'members.$.online': false,
              'members.$.lastSeen': now,
            },
          },
          { new: true }
        );

        if (room) {
          socket.to(roomId).emit('userOffline', {
            userId,
            userName,
            lastSeen: now.toISOString(),
          });
          io.to(roomId).emit('memberList', { members: room.members });
        }
      } catch (err) {
        console.error('[Socket] disconnect error:', err.message);
      }
    });
  });
}

module.exports = registerSocketHandlers;
