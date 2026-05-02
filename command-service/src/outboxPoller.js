const db = require('./db');
const broker = require('./broker');

const POLL_INTERVAL = parseInt(process.env.OUTBOX_POLL_INTERVAL_MS || '2000', 10);
const BATCH_SIZE = 50;

let running = false;
let timer = null;

async function pollAndPublish() {
  // Fetch unpublished outbox entries, lock with SKIP LOCKED to support multiple instances
  const { rows } = await db.query(
    `SELECT id, event_type, aggregate_id, payload
       FROM outbox
      WHERE published = FALSE
      ORDER BY created_at ASC
      LIMIT $1
        FOR UPDATE SKIP LOCKED`,
    [BATCH_SIZE]
  );

  if (rows.length === 0) return;

  for (const row of rows) {
    try {
      const payload = {
        eventId: row.id,
        eventType: row.event_type,
        aggregateId: row.aggregate_id,
        occurredAt: new Date().toISOString(),
        data: row.payload,
      };

      await broker.publish(row.event_type, payload);

      await db.query(
        `UPDATE outbox SET published = TRUE, published_at = NOW() WHERE id = $1`,
        [row.id]
      );
    } catch (err) {
      console.error(`[Outbox] Failed to publish event ${row.id}: ${err.message}`);
      // Leave as unpublished so it is retried next cycle
    }
  }

  console.log(`[Outbox] Published ${rows.length} event(s).`);
}

async function tick() {
  if (!broker.isConnected()) {
    console.warn('[Outbox] Broker not connected, skipping poll.');
    scheduleNext();
    return;
  }
  try {
    await db.pool.query('BEGIN');
    await pollAndPublish();
    await db.pool.query('COMMIT');
  } catch (err) {
    await db.pool.query('ROLLBACK').catch(() => {});
    console.error('[Outbox] Poll error:', err.message);
  }
  scheduleNext();
}

function scheduleNext() {
  if (running) {
    timer = setTimeout(tick, POLL_INTERVAL);
  }
}

function start() {
  if (running) return;
  running = true;
  console.log(`[Outbox] Poller started (interval=${POLL_INTERVAL}ms)`);
  tick();
}

function stop() {
  running = false;
  if (timer) clearTimeout(timer);
  console.log('[Outbox] Poller stopped.');
}

module.exports = { start, stop };
