import { io } from 'socket.io-client';

const SERVER_URL = import.meta.env.VITE_SERVER_URL?.replace(/\/+$/, '') || window.location.origin;

/**
 * Singleton Socket.io client configured for explicit connection management.
 * In production, VITE_SERVER_URL should use https:// so WebSocket upgrades to wss://.
 */
const socket = io(SERVER_URL, {
  autoConnect: false,
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionAttempts: 10,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  withCredentials: true,
});

export { SERVER_URL };
export default socket;
