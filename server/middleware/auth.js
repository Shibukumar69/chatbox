const { verifyRoomToken } = require('../utils/crypto');
const { isValidObjectId } = require('../utils/sanitize');

/**
 * Express middleware that validates the short-lived JWT room token
 * from the Authorization header: "Bearer <token>".
 */
function requireRoomAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return res.status(401).json({ error: 'Authentication token required.' });
  }

  try {
    const payload = verifyRoomToken(token);
    if (!payload.roomId || !payload.userId || !isValidObjectId(payload.roomId)) {
      return res.status(401).json({ error: 'Invalid room token.' });
    }

    // Ensure token matches the roomId requested in the URL parameter
    if (req.params.roomId && req.params.roomId !== payload.roomId) {
      return res.status(403).json({ error: 'Token does not grant access to this room.' });
    }

    req.roomAuth = {
      roomId: payload.roomId,
      userId: payload.userId,
      userName: payload.userName,
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Session expired or invalid token.' });
  }
}

/**
 * Extract and verify the JWT room token attached to a Socket.io instance.
 * Called on EVERY authenticated socket event (not only on connect).
 */
function verifySocketSession(socket) {
  const token = socket.data?.token || socket.handshake?.auth?.token;
  if (!token) {
    return { ok: false, error: 'Not authenticated. Please rejoin the room.' };
  }

  try {
    const payload = verifyRoomToken(token);
    if (!payload.roomId || !payload.userId || !isValidObjectId(payload.roomId)) {
      return { ok: false, error: 'Invalid session token.' };
    }
    return {
      ok: true,
      session: {
        roomId: payload.roomId,
        userId: payload.userId,
        userName: payload.userName,
      },
    };
  } catch (err) {
    return { ok: false, error: 'Session expired. Please rejoin the room.' };
  }
}

module.exports = {
  requireRoomAuth,
  verifySocketSession,
};
