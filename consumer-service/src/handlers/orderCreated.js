const db = require('../db');
const { isAlreadyProcessed, markProcessed } = require('../idempotency');

/**
 * Handle OrderCreated event.
 * Updates: mv_sales_summary, mv_category_performance, mv_customer_ltv, mv_hourly_sales
 */
async function handleOrderCreated(envelope) {
  const { eventId, eventType, data } = envelope;
  const { orderId, customerId, customerName, customerEmail, totalAmount, items, createdAt } = data;

  await db.withTransaction(async (client) => {
    // ── Idempotency guard ─────────────────────────────────
    if (await isAlreadyProcessed(client, eventId, eventType)) {
      console.log(`[Consumer] Skipping duplicate event: ${eventId}`);
      return;
    }

    // ── 1. Update mv_customer_ltv ─────────────────────────
    await client.query(
      `INSERT INTO mv_customer_ltv
         (customer_id, customer_name, email, total_spent, order_count, avg_order_value, first_order_at, last_order_at, last_updated)
       VALUES ($1, $2, $3, $4, 1, $4, $5, $5, NOW())
       ON CONFLICT (customer_id) DO UPDATE SET
         customer_name   = EXCLUDED.customer_name,
         total_spent     = mv_customer_ltv.total_spent + EXCLUDED.total_spent,
         order_count     = mv_customer_ltv.order_count + 1,
         avg_order_value = (mv_customer_ltv.total_spent + EXCLUDED.total_spent) / (mv_customer_ltv.order_count + 1),
         last_order_at   = GREATEST(mv_customer_ltv.last_order_at, EXCLUDED.last_order_at),
         last_updated    = NOW()`,
      [customerId, customerName, customerEmail, totalAmount, createdAt]
    );

    // ── 2. Update per-product sales & category aggregates ──
    for (const item of items) {
      const { productId, productName, sku, categoryId, categoryName, quantity, unitPrice, subtotal } = item;

      // mv_sales_summary
      await client.query(
        `INSERT INTO mv_sales_summary
           (product_id, product_name, sku, category_name, total_units_sold, total_revenue, order_count, avg_order_value, last_updated)
         VALUES ($1, $2, $3, $4, $5, $6, 1, $6, NOW())
         ON CONFLICT (product_id) DO UPDATE SET
           product_name     = EXCLUDED.product_name,
           total_units_sold = mv_sales_summary.total_units_sold + EXCLUDED.total_units_sold,
           total_revenue    = mv_sales_summary.total_revenue + EXCLUDED.total_revenue,
           order_count      = mv_sales_summary.order_count + 1,
           avg_order_value  = (mv_sales_summary.total_revenue + EXCLUDED.total_revenue) / (mv_sales_summary.order_count + 1),
           last_updated     = NOW()`,
        [productId, productName, sku, categoryName, quantity, subtotal]
      );

      // mv_category_performance
      if (categoryId) {
        await client.query(
          `INSERT INTO mv_category_performance
             (category_id, category_name, total_revenue, total_orders, total_units_sold, product_count, last_updated)
           VALUES ($1, $2, $3, 1, $4, 1, NOW())
           ON CONFLICT (category_id) DO UPDATE SET
             category_name    = EXCLUDED.category_name,
             total_revenue    = mv_category_performance.total_revenue + EXCLUDED.total_revenue,
             total_orders     = mv_category_performance.total_orders + 1,
             total_units_sold = mv_category_performance.total_units_sold + EXCLUDED.total_units_sold,
             last_updated     = NOW()`,
          [categoryId, categoryName || 'Uncategorized', subtotal, quantity]
        );
      }
    }

    // ── 3. Update mv_hourly_sales ─────────────────────────
    const hourBucket = new Date(createdAt);
    hourBucket.setMinutes(0, 0, 0);

    const totalUnits = items.reduce((s, i) => s + i.quantity, 0);
    await client.query(
      `INSERT INTO mv_hourly_sales (hour_bucket, total_revenue, order_count, units_sold, last_updated)
       VALUES ($1, $2, 1, $3, NOW())
       ON CONFLICT (hour_bucket) DO UPDATE SET
         total_revenue = mv_hourly_sales.total_revenue + EXCLUDED.total_revenue,
         order_count   = mv_hourly_sales.order_count + 1,
         units_sold    = mv_hourly_sales.units_sold + EXCLUDED.units_sold,
         last_updated  = NOW()`,
      [hourBucket.toISOString(), totalAmount, totalUnits]
    );

    // ── Mark as processed ─────────────────────────────────
    await markProcessed(client, eventId, eventType);
  });

  console.log(`[Consumer] OrderCreated processed: ${data.orderId}`);
}

module.exports = { handleOrderCreated };
