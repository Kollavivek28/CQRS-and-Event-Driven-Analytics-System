// env vars injected by Docker
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const db = require('./db');
const broker = require('./broker');
const outboxPoller = require('./outboxPoller');

const productsRouter = require('./routes/products');
const ordersRouter = require('./routes/orders');
const customersRouter = require('./routes/customers');

const app = express();
const PORT = process.env.PORT || 8080;

// ── Middleware ──────────────────────────────────────────────
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(morgan('combined'));

// ── Health Check ────────────────────────────────────────────
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    const brokerStatus = broker.isConnected() ? 'ok' : 'degraded';
    res.json({
      status: brokerStatus === 'ok' ? 'ok' : 'degraded',
      service: 'command-service',
      db: 'ok',
      broker: brokerStatus,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({ status: 'error', error: err.message });
  }
});

// ── Routes ──────────────────────────────────────────────────
app.use('/api/products', productsRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/customers', customersRouter);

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
  console.log('[App] Starting Command Service...');

  // Connect to broker with retries
  await broker.connect(process.env.BROKER_URL);

  // Start outbox poller
  outboxPoller.start();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[App] Command Service listening on port ${PORT}`);
  });
}

// ── Graceful Shutdown ───────────────────────────────────────
async function shutdown() {
  console.log('[App] Shutting down...');
  outboxPoller.stop();
  await broker.close();
  await db.end();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((err) => {
  console.error('[App] Fatal startup error:', err);
  process.exit(1);
});

module.exports = app; // for testing
