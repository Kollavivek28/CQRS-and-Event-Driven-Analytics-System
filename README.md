# 🛒 E-Commerce Analytics System — CQRS + Event-Driven Architecture

> A production-grade backend demonstrating **Command Query Responsibility Segregation (CQRS)**, the **Transactional Outbox Pattern**, and **Event-Driven Architecture** using Node.js, PostgreSQL, and RabbitMQ.

![Architecture](./docs/data-flow.png)

---

## 📋 Table of Contents

- [Architecture Overview](#architecture-overview)
- [Key Design Patterns](#key-design-patterns)
- [Project Structure](#project-structure)
- [Services & Ports](#services--ports)
- [API Reference](#api-reference)
- [Quick Start](#quick-start)
- [Running Tests](#running-tests)
- [Eventual Consistency Demo](#eventual-consistency-demo)
- [Database Schemas](#database-schemas)

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        CQRS + Event-Driven Architecture                      │
│                                                                               │
│  Client ──►  Command Service ──► Write DB ──► Outbox Poller ──► RabbitMQ    │
│              (port 8080)         (PostgreSQL)                    (AMQP)       │
│                                                                    │          │
│  Client ◄──  Query Service ◄──── Read DB ◄──── Consumer Service ◄┘          │
│              (port 8081)         (PostgreSQL)   (Idempotent)                  │
└─────────────────────────────────────────────────────────────────────────────┘
```

The system is split into **three independent microservices** that communicate asynchronously:

| Service | Responsibility |
|---------|----------------|
| **Command Service** | Handles writes (orders, products, customers). Writes to Write DB + Outbox atomically. |
| **Consumer Service** | Subscribes to RabbitMQ events, builds/maintains denormalized materialized views in Read DB. Fully idempotent. |
| **Query Service** | Serves read-only analytics REST API from pre-computed materialized views. Zero joins needed. |

---

## Key Design Patterns

### 1. CQRS (Command Query Responsibility Segregation)
- **Write model**: Normalized PostgreSQL schema — focused on transactional integrity and validation.
- **Read model**: Denormalized materialized views — tailored for specific analytics queries with zero joins.

### 2. Transactional Outbox Pattern
Instead of directly publishing to RabbitMQ (which could fail), every successful write **atomically** inserts a row into an `outbox` table in the same DB transaction. A background poller then:
1. Reads unpublished rows (with `FOR UPDATE SKIP LOCKED` for multi-instance safety)
2. Publishes to RabbitMQ
3. Marks as `published`

This guarantees **at-least-once delivery** even if the broker is temporarily unavailable.

### 3. Idempotent Consumers
Every consumer handler:
1. Checks `processed_events` table for the `eventId`
2. If already processed → skip (safe to replay)
3. If new → process and record `eventId` in the same transaction

This enables **safe message replay** without data corruption.

### 4. Eventual Consistency
The read models are **eventually consistent** with the write model. The `/api/analytics/sync-status` endpoint exposes the real-time lag between the write and read models.

---

## Project Structure

```
week24/
├── docker-compose.yml            # One-command orchestration
├── .env.example                  # Environment variable documentation
├── submission.json               # Evaluation configuration
├── package.json                  # Root Jest config
├── README.md
│
├── db/
│   ├── init/                     # Write DB SQL scripts
│   │   └── 01_schema.sql         # Tables: products, customers, orders, outbox
│   └── read-init/                # Read DB SQL scripts
│       └── 01_read_schema.sql    # Materialized views + idempotency table
│
├── command-service/
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── index.js              # App entry point, graceful shutdown
│       ├── db.js                 # PostgreSQL pool + withTransaction
│       ├── broker.js             # RabbitMQ publisher with retry
│       ├── outbox.js             # appendToOutbox helper
│       ├── outboxPoller.js       # Background outbox → broker poller
│       └── routes/
│           ├── products.js       # POST/GET/PUT product endpoints
│           ├── orders.js         # POST/GET/PUT order endpoints
│           └── customers.js      # POST/GET customer endpoints
│
├── consumer-service/
│   ├── Dockerfile
│   ├── package.json
│   ├── healthcheck.js            # Docker health check sentinel
│   └── src/
│       ├── index.js              # Event router + bootstrap
│       ├── db.js                 # Read DB pool
│       ├── broker.js             # RabbitMQ consumer with reconnect
│       ├── idempotency.js        # Processed events guard
│       └── handlers/
│           ├── orderCreated.js   # Updates all 4 materialized views
│           └── productHandlers.js # ProductCreated, PriceChanged
│
├── query-service/
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── index.js              # App entry point
│       ├── db.js                 # Dual pool (read + write for sync-status)
│       └── routes/
│           └── analytics.js      # All analytics endpoints
│
├── tests/
│   ├── command.test.js           # Command service unit tests
│   ├── consumer.test.js          # Consumer handler unit tests
│   └── query.test.js             # Query service unit tests
│
└── docs/
    └── data-flow.png             # Architecture diagram
```

---

## Services & Ports

| Service | Port | URL |
|---------|------|-----|
| Command Service | 8080 | http://localhost:8080 |
| Query Service | 8081 | http://localhost:8081 |
| Write DB (PostgreSQL) | 5432 | postgresql://localhost:5432/write_db |
| Read DB (PostgreSQL) | 5433 | postgresql://localhost:5433/read_db |
| RabbitMQ AMQP | 5672 | amqp://localhost:5672 |
| RabbitMQ Management UI | 15672 | http://localhost:15672 (guest/guest) |

---

## API Reference

### Command Service (`:8080`)

#### Products
| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/products` | Create a product (publishes `ProductCreated`) |
| `GET` | `/api/products` | List all products |
| `GET` | `/api/products/:id` | Get product by ID |
| `PUT` | `/api/products/:id/price` | Update price (publishes `PriceChanged`) |
| `PUT` | `/api/products/:id/stock` | Update stock quantity |

#### Orders
| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/orders` | Place order (validates stock, publishes `OrderCreated`) |
| `GET` | `/api/orders` | List recent orders |
| `GET` | `/api/orders/:id` | Get order with items |
| `PUT` | `/api/orders/:id/status` | Update status (publishes `OrderStatusChanged`) |

#### Customers
| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/customers` | Register customer |
| `GET` | `/api/customers` | List customers |
| `GET` | `/api/customers/:id` | Get customer by ID |

---

### Query Service (`:8081`)

| Method | Path | Description | View |
|--------|------|-------------|------|
| `GET` | `/api/analytics/sales` | Top products by revenue | `mv_sales_summary` |
| `GET` | `/api/analytics/categories` | Category performance | `mv_category_performance` |
| `GET` | `/api/analytics/customers` | Customer LTV rankings | `mv_customer_ltv` |
| `GET` | `/api/analytics/hourly?hours=24` | Hourly sales aggregation | `mv_hourly_sales` |
| `GET` | `/api/analytics/products` | Product catalog snapshot | `mv_product_catalog` |
| `GET` | `/api/analytics/sync-status` | **Eventual consistency lag** | Both DBs |
| `GET` | `/api/analytics/summary` | High-level KPI dashboard | All views |

---

## Quick Start

### Prerequisites
- [Docker](https://www.docker.com/) and [Docker Compose](https://docs.docker.com/compose/)

### 1. Clone and Configure

```bash
cd week24
cp .env.example .env
```

### 2. Start All Services

```bash
docker-compose up --build
```

All services will start in the correct order due to health-check dependencies:
1. PostgreSQL (write) and PostgreSQL (read) start first
2. RabbitMQ starts
3. Command Service starts (connects to both DB and broker, starts outbox poller)
4. Consumer Service starts (connects to read DB and broker)
5. Query Service starts (connects to both DBs for analytics)

### 3. Seed Some Data

```bash
# Create a customer
curl -X POST http://localhost:8080/api/customers \
  -H "Content-Type: application/json" \
  -d '{"name": "Alice Smith", "email": "alice@example.com"}'

# Create a product (get category_id from /api/customers/categories/all first)
curl -X POST http://localhost:8080/api/products \
  -H "Content-Type: application/json" \
  -d '{"sku": "WIDGET-001", "name": "Super Widget", "price": 29.99, "stock": 500}'

# Place an order (use IDs from above responses)
curl -X POST http://localhost:8080/api/orders \
  -H "Content-Type: application/json" \
  -d '{
    "customer_id": "<CUSTOMER_ID>",
    "items": [{"product_id": "<PRODUCT_ID>", "quantity": 3}]
  }'
```

### 4. Query Analytics

```bash
# Top selling products
curl http://localhost:8081/api/analytics/sales

# Hourly revenue (last 24h)
curl http://localhost:8081/api/analytics/hourly?hours=24

# Check eventual consistency lag
curl http://localhost:8081/api/analytics/sync-status

# KPI summary
curl http://localhost:8081/api/analytics/summary
```

### 5. Stop Services

```bash
docker-compose down -v   # -v removes volumes (clean slate)
```

---

## Running Tests

Tests use Jest and mock all infrastructure dependencies (no Docker required):

```bash
# Install root dependencies
npm install

# Run all tests
npx jest

# Run specific test suite
npx jest tests/command.test.js
npx jest tests/consumer.test.js
npx jest tests/query.test.js
```

---

## Eventual Consistency Demo

1. Start all services with `docker-compose up --build`
2. Place several orders rapidly:
   ```bash
   for i in {1..10}; do
     curl -s -X POST http://localhost:8080/api/orders -H "Content-Type: application/json" \
       -d '{"customer_id": "...", "items": [...]}' &
   done
   ```
3. Immediately check sync status:
   ```bash
   curl http://localhost:8081/api/analytics/sync-status
   ```
4. Observe `pending_events > 0` and `lag_ms > 0` — the read model is catching up!
5. Wait 2-3 seconds and check again — the lag will converge to `0` as the outbox poller publishes and the consumer processes.

---

## Database Schemas

### Write Model (Normalized)

```sql
customers      → id, email, name, created_at
categories     → id, name, slug
products       → id, sku, name, price, stock, category_id
orders         → id, customer_id, status, total_amount
order_items    → id, order_id, product_id, quantity, unit_price, subtotal
outbox         → id, event_type, aggregate_id, payload, published, published_at
```

### Read Model (Denormalized Materialized Views)

```sql
processed_events        → event_id, event_type (idempotency)
mv_sales_summary        → per-product revenue, units sold, order count
mv_category_performance → per-category revenue, orders, product count
mv_customer_ltv         → per-customer spend, order count, first/last order
mv_hourly_sales         → hourly revenue buckets, order count, units sold
mv_product_catalog      → product snapshot with current price and stock
```

---

## Tech Stack

| Component | Technology |
|-----------|------------|
| Runtime | Node.js 18 |
| Web Framework | Express.js |
| Write Database | PostgreSQL 14 |
| Read Database | PostgreSQL 14 |
| Message Broker | RabbitMQ 3 |
| Containerization | Docker + Docker Compose |
| Testing | Jest + Supertest |

---

*Built as a portfolio project demonstrating CQRS, Event Sourcing fundamentals, and distributed systems resilience patterns.*
