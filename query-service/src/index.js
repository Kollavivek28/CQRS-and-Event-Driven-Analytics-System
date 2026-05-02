// env vars injected by Docker
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const db = require('./db');
const analyticsRouter = require('./routes/analytics');

const app = express();
const PORT = process.env.PORT || 8081;

// ── Middleware ──────────────────────────────────────────────
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(morgan('combined'));

// ── Health Check ────────────────────────────────────────────
app.get('/health', async (req, res) => {
  try {
    await db.readQuery('SELECT 1');
    res.json({
      status: 'ok',
      service: 'query-service',
      db: 'ok',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({ status: 'error', error: err.message });
  }
});

// ── Routes ──────────────────────────────────────────────────
app.use('/api/analytics', analyticsRouter);

// ── 404 Handler ─────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found.` });
});

// ── Error Handler ───────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[App] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// ── Bootstrap ───────────────────────────────────────────────
async function start() {
  console.log('[App] Starting Query Service...');

  let dbReady = false;
  for (let i = 0; i < 10; i++) {
    try {
      await db.readQuery('SELECT 1');
      dbReady = true;
      break;
    } catch (err) {
      console.warn(`[App] Read DB not ready (${i + 1}/10): ${err.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  if (!dbReady) throw new Error('Could not connect to read DB.');

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[App] Query Service listening on port ${PORT}`);
  });
}

// ── Graceful Shutdown ───────────────────────────────────────
async function shutdown() {
  console.log('[App] Shutting down...');
  await db.end();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((err) => {
  console.error('[App] Fatal startup error:', err);
  process.exit(1);
});

module.exports = app;
