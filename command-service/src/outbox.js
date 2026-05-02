const { v4: uuidv4 } = require('uuid');

/**
 * Insert a row into the outbox table within an existing client transaction.
 */
async function appendToOutbox(client, eventType, aggregateId, payload) {
  const id = uuidv4();
  await client.query(
    `INSERT INTO outbox (id, event_type, aggregate_id, payload)
     VALUES ($1, $2, $3, $4)`,
    [id, eventType, aggregateId, JSON.stringify(payload)]
  );
  return id;
}

module.exports = { appendToOutbox };
