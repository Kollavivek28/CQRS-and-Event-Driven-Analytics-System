const amqplib = require('amqplib');

const EXCHANGE = 'ecommerce.events';
const EXCHANGE_TYPE = 'topic';
const QUEUE_NAME = 'ecommerce.consumer';

let connection = null;
let channel = null;

async function connect(brokerUrl, messageHandler) {
  let attempts = 0;
  const maxAttempts = 15;

  while (attempts < maxAttempts) {
    try {
      console.log(`[Broker] Connecting (attempt ${attempts + 1})...`);
      connection = await amqplib.connect(brokerUrl);
      channel = await connection.createChannel();
      channel.prefetch(10); // process up to 10 messages concurrently

      await channel.assertExchange(EXCHANGE, EXCHANGE_TYPE, { durable: true });

      const { queue } = await channel.assertQueue(QUEUE_NAME, {
        durable: true,
        arguments: { 'x-queue-type': 'classic' },
      });

      // Bind to all event types via wildcard
      await channel.bindQueue(queue, EXCHANGE, '#');

      console.log(`[Broker] Listening on queue: ${queue}`);

      channel.consume(queue, async (msg) => {
        if (!msg) return;

        try {
          const envelope = JSON.parse(msg.content.toString());
          console.log(`[Broker] Received event: ${envelope.eventType} id=${envelope.eventId}`);
          await messageHandler(envelope);
          channel.ack(msg);
        } catch (err) {
          console.error(`[Broker] Handler error: ${err.message}`);
          // Nack without requeue if it's a permanent error (e.g., parse failure)
          // Requeue for transient errors (e.g., DB connection issues)
          const requeue = !err.message.includes('SyntaxError');
          channel.nack(msg, false, requeue);
        }
      });

      connection.on('error', (err) => {
        console.error('[Broker] Connection error:', err.message);
      });
      connection.on('close', () => {
        console.warn('[Broker] Connection closed. Will attempt reconnect...');
        setTimeout(() => reconnect(brokerUrl, messageHandler), 5000);
      });

      return;
    } catch (err) {
      attempts++;
      console.error(`[Broker] Failed: ${err.message}. Retrying in 5s...`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  throw new Error('[Broker] Could not connect after max attempts.');
}

async function reconnect(brokerUrl, messageHandler) {
  console.log('[Broker] Reconnecting...');
  try {
    await connect(brokerUrl, messageHandler);
  } catch (err) {
    console.error('[Broker] Reconnect failed:', err.message);
  }
}

async function close() {
  try {
    if (channel) await channel.close();
    if (connection) await connection.close();
  } catch (_) {}
}

module.exports = { connect, close };
