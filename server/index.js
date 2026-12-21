require('dotenv').config();

const http = require('http');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { Server } = require('socket.io');

const connectDB = require('./config/db');
const roomsRouter = require('./routes/rooms');
const registerSocketHandlers = require('./socket');
const { apiLimiter } = require('./middleware/rateLimit');

const PORT = parseInt(process.env.PORT, 10) || 5000;
const isProduction = process.env.NODE_ENV === 'production';

// Strict CORS whitelist from CLIENT_ORIGIN (comma-separated origins)
const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

function corsOriginValidator(origin, callback) {
  // Allow same-origin / server-to-server / curl requests with no Origin header
  if (!origin) return callback(null, true);
  if (allowedOrigins.includes(origin)) return callback(null, true);
  return callback(new Error('Origin not allowed by CORS policy'));
}

const app = express();

// Enable trust proxy when deployed behind Render, Railway, or Nginx
if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

// Security HTTP headers (HSTS enabled in production for HTTPS enforcement)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: isProduction
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
  })
);

// Strict CORS
app.use(
  cors({
    origin: corsOriginValidator,
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    maxAge: 600,
  })
);

// Strict JSON body size limit
app.use(express.json({ limit: '100kb' }));

// General API rate limiter
app.use('/api', apiLimiter);

// Health check endpoint (used by Render/Railway monitors)
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// Room routes
app.use('/api/rooms', roomsRouter);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint not found.' });
});

// Central error handler (never leaks stack traces or sensitive payloads)
app.use((err, _req, res, _next) => {
  if (err && err.message === 'Origin not allowed by CORS policy') {
    return res.status(403).json({ error: 'CORS origin denied.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload too large.' });
  }
  console.error('[Server] Error:', err?.message || 'Unknown error');
  return res.status(500).json({ error: 'Internal server error.' });
});

const server = http.createServer(app);

// Socket.io server with strict CORS and max payload size for encrypted 2 MB images
const io = new Server(server, {
  cors: {
    origin: corsOriginValidator,
    methods: ['GET', 'POST'],
    credentials: true,
  },
  // Accommodate base64 encrypted 2 MB image + JSON/AES-GCM overhead (~3.8 MB)
  maxHttpBufferSize: 4 * 1024 * 1024,
  pingTimeout: 20000,
  pingInterval: 10000,
});

app.set('io', io);
registerSocketHandlers(io);

// Connect to MongoDB and start listening
async function start() {
  try {
    await connectDB();
    server.listen(PORT, () => {
      console.log(`[Server] SecretChat backend running on port ${PORT} (${isProduction ? 'production' : 'development'})`);
      console.log(`[Server] Allowed CORS origins: ${allowedOrigins.join(', ')}`);
    });
  } catch (err) {
    console.error('[Server] Startup failed:', err.message);
    process.exit(1);
  }
}

// Graceful shutdown
function shutdown(signal) {
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
  io.close(() => {
    server.close(() => {
      process.exit(0);
    });
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();
