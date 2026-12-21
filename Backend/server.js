const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');

const roomRoutes = require('./routes/roomRoutes');
const registerGameSocket = require('./sockets/gameSocket');
const { getRedisClient, sharedStateMiddleware } = require('./services/gameStateStore');
const { clearRoomTimer, clearCleanupTimer } = registerGameSocket;

const PORT = Number(process.env.PORT) || 3000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || '*';

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  path: '/api/socket.io',
  cors: {
    origin: CLIENT_ORIGIN,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  },
});

let adapterReady = Promise.resolve();
const redisClient = getRedisClient();
if (redisClient) {
  const pubClient = redisClient.duplicate();
  const subClient = redisClient.duplicate();
  adapterReady = Promise.all([
    redisClient.ping(),
    pubClient.ping(),
    subClient.ping(),
  ]).then(() => {
    io.adapter(
      createAdapter(pubClient, subClient, {
        key: `just-saying-game:${process.env.VERCEL_ENV || 'development'}:socket.io`,
      })
    );
  });

  adapterReady.catch((err) => {
    console.error('[Socket.IO Redis Adapter Error]', err);
  });
  io.use((_socket, next) => {
    adapterReady.then(
      () => next(),
      () => next(new Error('Realtime service is unavailable.'))
    );
  });
} else if (process.env.VERCEL) {
  io.use((_socket, next) => {
    next(new Error('Realtime service is unavailable because Redis is not configured.'));
  });
}

function restoreVercelApiPath(req) {
  const requestUrl = new URL(req.url, 'http://localhost');
  const originalPath = requestUrl.searchParams.get('__vercel_path');
  if (!originalPath || !originalPath.startsWith('/api/')) return;

  requestUrl.searchParams.delete('__vercel_path');
  req.url = `${originalPath}${requestUrl.search}`;
}

server.prependListener('request', restoreVercelApiPath);
server.prependListener('upgrade', restoreVercelApiPath);

app.set('io', io);
app.set('clearRoomTimer', clearRoomTimer);
app.set('clearCleanupTimer', clearCleanupTimer);

// Middleware
app.use(
  cors({
    origin: CLIENT_ORIGIN,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  })
);
app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    game: 'Just Saying!',
    timestamp: new Date().toISOString(),
  });
});

// API routes
app.use('/api/rooms', (_req, _res, next) => {
  adapterReady.then(
    () => next(),
    (err) => next(err)
  );
});
app.use('/api/rooms', sharedStateMiddleware);
app.use('/api/rooms', roomRoutes);

// Optional: serve sibling ../frontend folder if present
const frontendCandidates = [
  path.resolve(__dirname, '../frontend'),
  path.resolve(__dirname, '../Frontend'),
];
const frontendDir = frontendCandidates.find((dir) => fs.existsSync(dir));

if (frontendDir) {
  app.use(express.static(frontendDir));
}

// 404 handler for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// Global error handler
app.use((err, req, res, _next) => {
  console.error('[Server Error]', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error.',
  });
});

// Socket.IO handlers
registerGameSocket(io);

if (!process.env.VERCEL) {
  server.listen(PORT, () => {
    console.log(`Just Saying! backend running on http://localhost:${PORT}`);
    if (frontendDir) {
      console.log(`Serving static frontend from: ${frontendDir}`);
    } else {
      console.log('No sibling frontend/ folder found — API & Socket.IO mode active.');
    }
  });
}

// Graceful shutdown
function shutdown() {
  io.close(() => {
    server.close(() => {
      process.exit(0);
    });
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { app, server, io };
