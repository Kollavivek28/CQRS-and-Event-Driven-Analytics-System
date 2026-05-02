const amqplib = require('amqplib');

const EXCHANGE = 'ecommerce.events';
const EXCHANGE_TYPE = 'topic';

let connection = null;
let channel = null;

async function connect(brokerUrl) {
  let attempts = 0;
  const maxAttempts = 10;

  while (attempts < maxAttempts) {
    try {
      console.log(`[Broker] Connecting (attempt ${attempts + 1})...`);
      connection = await amqplib.connect(brokerUrl);
      channel = await connection.createConfirmChannel();
      await channel.assertExchange(EXCHANGE, EXCHANGE_TYPE, { durable: true });
      console.log('[Broker] Connected and exchange asserted.');

      connection.on('error', (err) => {
        console.error('[Broker] Connection error:', err.message);
        connection = null;
        channel = null;
      });
      connection.on('close', () => {
        console.warn('[Broker] Connection closed.');
        connection = null;
        channel = null;
      });

      return;
    } catch (err) {
      attempts++;
      console.error(`[Broker] Connection failed: ${err.message}. Retrying in 5s...`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  throw new Error('[Broker] Could not connect after max attempts.');
}

/**
 * Publish an event to the topic exchange.
 * routingKey format: <eventType>  e.g. "OrderCreated"
 */
async function publish(eventType, payload) {
  if (!channel) throw new Error('[Broker] Channel not available.');

  const routingKey = eventType;
  const message = Buffer.from(JSON.stringify(payload));

  await new Promise((resolve, reject) => {
    channel.publish(
      EXCHANGE,
      routingKey,
      message,
      { persistent: true, contentType: 'application/json' },
      (err) => {
        if (err) reject(err);
        else resolve();
      }
    );
  });

  console.log(`[Broker] Published event: ${eventType}`);
}

function isConnected() {
  return connection !== null && channel !== null;
}

async function close() {
  try {
    if (channel) await channel.close();
    if (connection) await connection.close();
  } catch (_) {}
}

module.exports = { connect, publish, isConnected, close, EXCHANGE };
