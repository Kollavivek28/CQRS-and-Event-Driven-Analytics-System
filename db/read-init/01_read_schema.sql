-- =============================================================
-- Read Database Schema (Denormalized Materialized Views)
-- =============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ── Idempotency – processed event IDs ─────────────────────────
CREATE TABLE IF NOT EXISTS processed_events (
  event_id    UUID PRIMARY KEY,
  event_type  VARCHAR(100) NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── View: Sales Summary (per product) ─────────────────────────
-- Requirement: read-view-sales
CREATE TABLE IF NOT EXISTS mv_sales_summary (
  product_id      UUID PRIMARY KEY,
  product_name    VARCHAR(255) NOT NULL,
  sku             VARCHAR(100),
  category_name   VARCHAR(255),
  total_units_sold BIGINT NOT NULL DEFAULT 0,
  total_revenue   NUMERIC(14, 2) NOT NULL DEFAULT 0,
  avg_order_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  order_count     BIGINT NOT NULL DEFAULT 0,
  last_updated    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── View: Category Performance ────────────────────────────────
-- Requirement: read-view-category
CREATE TABLE IF NOT EXISTS mv_category_performance (
  category_id     UUID PRIMARY KEY,
  category_name   VARCHAR(255) NOT NULL,
  total_revenue   NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_orders    BIGINT NOT NULL DEFAULT 0,
  total_units_sold BIGINT NOT NULL DEFAULT 0,
  product_count   BIGINT NOT NULL DEFAULT 0,
  last_updated    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── View: Customer Lifetime Value ─────────────────────────────
-- Requirement: read-view-customer
CREATE TABLE IF NOT EXISTS mv_customer_ltv (
  customer_id    UUID PRIMARY KEY,
  customer_name  VARCHAR(255) NOT NULL,
  email          VARCHAR(255),
  total_spent    NUMERIC(14, 2) NOT NULL DEFAULT 0,
  order_count    BIGINT NOT NULL DEFAULT 0,
  avg_order_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  first_order_at  TIMESTAMPTZ,
  last_order_at   TIMESTAMPTZ,
  last_updated    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── View: Hourly Sales Aggregation ────────────────────────────
-- Requirement: read-view-hourly
CREATE TABLE IF NOT EXISTS mv_hourly_sales (
  hour_bucket    TIMESTAMPTZ NOT NULL,
  total_revenue  NUMERIC(14, 2) NOT NULL DEFAULT 0,
  order_count    BIGINT NOT NULL DEFAULT 0,
  units_sold     BIGINT NOT NULL DEFAULT 0,
  last_updated   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (hour_bucket)
);

-- ── View: Product Inventory Snapshot ─────────────────────────
CREATE TABLE IF NOT EXISTS mv_product_catalog (
  product_id    UUID PRIMARY KEY,
  sku           VARCHAR(100),
  name          VARCHAR(255) NOT NULL,
  current_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  stock         INTEGER NOT NULL DEFAULT 0,
  category_name VARCHAR(255),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_updated  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Indexes ───────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_mv_hourly_bucket ON mv_hourly_sales (hour_bucket DESC);
CREATE INDEX IF NOT EXISTS idx_mv_sales_revenue ON mv_sales_summary (total_revenue DESC);
CREATE INDEX IF NOT EXISTS idx_mv_category_revenue ON mv_category_performance (total_revenue DESC);
CREATE INDEX IF NOT EXISTS idx_mv_customer_spent ON mv_customer_ltv (total_spent DESC);
