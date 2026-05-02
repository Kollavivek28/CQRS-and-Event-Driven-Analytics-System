const fs = require('fs');
const path = require('path');

const db = require('./db');
const broker = require('./broker');
const { handleOrderCreated } = require('./handlers/orderCreated');
const { handleProductCreated, handlePriceChanged } = require('./handlers/productHandlers');

const HEALTH_FILE = '/tmp/consumer-healthy';

// ── Event Router ─────────────────────────────────────────────
async function onMessage(envelope) {
  switch (envelope.eventType) {
    case 'OrderCreated':
      await handleOrderCreated(envelope);
      break;
    case 'ProductCreated':
      await handleProductCreated(envelope);
      break;
    case 'PriceChanged':
      await handlePriceChanged(envelope);
      break;
    case 'OrderStatusChanged':
      // Could update a dashboard view; log for now
      console.log(`[Consumer] OrderStatusChanged: ${envelope.data?.orderId} -> ${envelope.data?.newStatus}`);
      break;
    default:
      console.warn(`[Consumer] Unknown event type: ${envelope.eventType}`);
  }
}

// ── Bootstrap ─────────────────────────────────────────────────
async function start() {
  console.log('[Consumer] Starting Consumer Service...');

  // Wait for DB to be ready
  let dbReady = false;
  for (let i = 0; i < 10; i++) {
    try {
      await db.query('SELECT 1');
      dbReady = true;
      break;
    } catch (err) {
      console.warn(`[Consumer] DB not ready yet (${i + 1}/10): ${err.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  if (!dbReady) throw new Error('[Consumer] Could not connect to read DB.');

  // Connect to broker and start consuming
  await broker.connect(process.env.BROKER_URL, onMessage);

  // Write health sentinel file
  fs.writeFileSync(HEALTH_FILE, 'ok');
  console.log('[Consumer] Service is healthy and consuming events.');
}

// ── Graceful Shutdown ─────────────────────────────────────────
async function shutdown() {
  console.log('[Consumer] Shutting down...');
  try { fs.unlinkSync(HEALTH_FILE); } catch (_) {}
  await broker.close();
  await db.end();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((err) => {
  console.error('[Consumer] Fatal error:', err);
  process.exit(1);
});
