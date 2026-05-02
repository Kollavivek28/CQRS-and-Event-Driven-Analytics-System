const db = require('../db');
const { isAlreadyProcessed, markProcessed } = require('../idempotency');

/**
 * Handle ProductCreated event.
 * Updates: mv_product_catalog, mv_category_performance (product_count)
 */
async function handleProductCreated(envelope) {
  const { eventId, eventType, data } = envelope;
  const { product, categoryName } = data;

  await db.withTransaction(async (client) => {
    if (await isAlreadyProcessed(client, eventId, eventType)) {
      console.log(`[Consumer] Skipping duplicate ProductCreated: ${eventId}`);
      return;
    }

    await client.query(
      `INSERT INTO mv_product_catalog
         (product_id, sku, name, current_price, stock, category_name, created_at, last_updated)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (product_id) DO UPDATE SET
         name          = EXCLUDED.name,
         current_price = EXCLUDED.current_price,
         stock         = EXCLUDED.stock,
         category_name = EXCLUDED.category_name,
         last_updated  = NOW()`,
      [
        product.id,
        product.sku,
        product.name,
        product.price,
        product.stock,
        categoryName || null,
        product.created_at || new Date().toISOString(),
      ]
    );

    // Increment product count in category view
    if (product.category_id && categoryName) {
      await client.query(
        `INSERT INTO mv_category_performance
           (category_id, category_name, total_revenue, total_orders, total_units_sold, product_count, last_updated)
         VALUES ($1, $2, 0, 0, 0, 1, NOW())
         ON CONFLICT (category_id) DO UPDATE SET
           category_name = EXCLUDED.category_name,
           product_count = mv_category_performance.product_count + 1,
           last_updated  = NOW()`,
        [product.category_id, categoryName]
      );
    }

    await markProcessed(client, eventId, eventType);
  });

  console.log(`[Consumer] ProductCreated processed: ${product.id}`);
}

/**
 * Handle PriceChanged event.
 * Updates: mv_product_catalog
 */
async function handlePriceChanged(envelope) {
  const { eventId, eventType, data } = envelope;
  const { productId, newPrice } = data;

  await db.withTransaction(async (client) => {
    if (await isAlreadyProcessed(client, eventId, eventType)) return;

    await client.query(
      `UPDATE mv_product_catalog SET current_price = $1, last_updated = NOW() WHERE product_id = $2`,
      [newPrice, productId]
    );

    // Also update the product name in sales summary (price doesn't affect revenue history)
    await markProcessed(client, eventId, eventType);
  });

  console.log(`[Consumer] PriceChanged processed: ${productId} -> ${newPrice}`);
}

module.exports = { handleProductCreated, handlePriceChanged };
