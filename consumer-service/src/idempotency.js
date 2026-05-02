const db = require('./db');

/**
 * Check idempotency: returns true if event has already been processed.
 * If not, records it within the provided client transaction.
 */
async function isAlreadyProcessed(client, eventId, eventType) {
  const { rows } = await client.query(
    `SELECT event_id FROM processed_events WHERE event_id = $1`,
    [eventId]
  );
  return rows.length > 0;
}

async function markProcessed(client, eventId, eventType) {
  await client.query(
    `INSERT INTO processed_events (event_id, event_type) VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [eventId, eventType]
  );
}

module.exports = { isAlreadyProcessed, markProcessed };
