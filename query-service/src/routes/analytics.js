const express = require('express');
const db = require('../db');

const router = express.Router();

// ── GET /api/analytics/sales ───────────────────────────────
// Top products by revenue (read-view-sales)
router.get('/sales', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit || '10', 10), 100);
    const { rows } = await db.readQuery(
      `SELECT
         product_id,
         product_name,
         sku,
         category_name,
         total_units_sold,
         total_revenue,
         avg_order_value,
         order_count,
         last_updated
       FROM mv_sales_summary
       ORDER BY total_revenue DESC
       LIMIT $1`,
      [limit]
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    console.error('[Query] /sales error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/analytics/categories ─────────────────────────
// Category performance (read-view-category)
router.get('/categories', async (req, res) => {
  try {
    const { rows } = await db.readQuery(
      `SELECT
         category_id,
         category_name,
         total_revenue,
         total_orders,
         total_units_sold,
         product_count,
         last_updated
       FROM mv_category_performance
       ORDER BY total_revenue DESC`
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/analytics/customers ──────────────────────────
// Customer LTV rankings (read-view-customer)
router.get('/customers', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit || '20', 10), 100);
    const { rows } = await db.readQuery(
      `SELECT
         customer_id,
         customer_name,
         email,
         total_spent,
         order_count,
         avg_order_value,
         first_order_at,
         last_order_at,
         last_updated
       FROM mv_customer_ltv
       ORDER BY total_spent DESC
       LIMIT $1`,
      [limit]
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/analytics/hourly ──────────────────────────────
// Hourly sales aggregation (read-view-hourly)
router.get('/hourly', async (req, res) => {
  try {
    const hours = Math.min(parseInt(req.query.hours || '24', 10), 168);
    const { rows } = await db.readQuery(
      `SELECT
         hour_bucket,
         total_revenue,
         order_count,
         units_sold,
         last_updated
       FROM mv_hourly_sales
       WHERE hour_bucket >= NOW() - ($1 || ' hours')::INTERVAL
       ORDER BY hour_bucket ASC`,
      [hours]
    );
    res.json({ success: true, count: rows.length, hours, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/analytics/products ───────────────────────────
// Product catalog snapshot
router.get('/products', async (req, res) => {
  try {
    const { rows } = await db.readQuery(
      `SELECT
         product_id,
         sku,
         name,
         current_price,
         stock,
         category_name,
         created_at,
         last_updated
       FROM mv_product_catalog
       ORDER BY name ASC`
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/analytics/sync-status ────────────────────────
// Observe eventual consistency lag between write and read models
router.get('/sync-status', async (req, res) => {
  try {
    // Count unpublished outbox events (write-side lag)
    const outbox = await db.writeQuery(
      `SELECT
         COUNT(*) FILTER (WHERE published = FALSE)   AS pending_count,
         COUNT(*) FILTER (WHERE published = TRUE)    AS published_count,
         MAX(created_at)  FILTER (WHERE published = FALSE) AS oldest_pending_at,
         MAX(published_at)                           AS last_published_at
       FROM outbox`
    );

    // Count processed events in read DB
    const processed = await db.readQuery(
      `SELECT COUNT(*) AS processed_count FROM processed_events`
    );

    // Read model freshness
    const freshness = await db.readQuery(
      `SELECT
         MAX(last_updated) AS last_sales_update     FROM mv_sales_summary
       UNION ALL
       SELECT MAX(last_updated) FROM mv_category_performance
       UNION ALL
       SELECT MAX(last_updated) FROM mv_customer_ltv
       UNION ALL
       SELECT MAX(last_updated) FROM mv_hourly_sales`
    );

    const lastUpdated = freshness.rows
      .map((r) => r.max)
      .filter(Boolean)
      .sort()
      .reverse()[0];

    const outboxRow = outbox.rows[0];
    const lagMs =
      outboxRow.oldest_pending_at
        ? Date.now() - new Date(outboxRow.oldest_pending_at).getTime()
        : 0;

    res.json({
      success: true,
      data: {
        write_model: {
          pending_events: parseInt(outboxRow.pending_count, 10),
          published_events: parseInt(outboxRow.published_count, 10),
          oldest_pending_at: outboxRow.oldest_pending_at,
          last_published_at: outboxRow.last_published_at,
        },
        read_model: {
          processed_events: parseInt(processed.rows[0].processed_count, 10),
          last_updated: lastUpdated || null,
        },
        consistency: {
          lag_ms: lagMs,
          status: lagMs === 0 ? 'up_to_date' : lagMs < 5000 ? 'converging' : 'lagging',
        },
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('[Query] /sync-status error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/analytics/summary ────────────────────────────
// High-level KPI dashboard summary
router.get('/summary', async (req, res) => {
  try {
    const [salesKpi, catCount, custCount, hourlyLast24] = await Promise.all([
      db.readQuery(
        `SELECT
           COALESCE(SUM(total_revenue), 0)    AS total_revenue,
           COALESCE(SUM(order_count), 0)      AS total_orders,
           COALESCE(SUM(total_units_sold), 0) AS total_units
         FROM mv_sales_summary`
      ),
      db.readQuery(`SELECT COUNT(*) AS count FROM mv_category_performance`),
      db.readQuery(`SELECT COUNT(*) AS count FROM mv_customer_ltv`),
      db.readQuery(
        `SELECT
           COALESCE(SUM(total_revenue), 0) AS revenue_24h,
           COALESCE(SUM(order_count), 0)   AS orders_24h
         FROM mv_hourly_sales
         WHERE hour_bucket >= NOW() - INTERVAL '24 hours'`
      ),
    ]);

    res.json({
      success: true,
      data: {
        all_time: {
          total_revenue: parseFloat(salesKpi.rows[0].total_revenue),
          total_orders: parseInt(salesKpi.rows[0].total_orders, 10),
          total_units_sold: parseInt(salesKpi.rows[0].total_units, 10),
          active_categories: parseInt(catCount.rows[0].count, 10),
          total_customers: parseInt(custCount.rows[0].count, 10),
        },
        last_24h: {
          revenue: parseFloat(hourlyLast24.rows[0].revenue_24h),
          orders: parseInt(hourlyLast24.rows[0].orders_24h, 10),
        },
        generated_at: new Date().toISOString(),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
