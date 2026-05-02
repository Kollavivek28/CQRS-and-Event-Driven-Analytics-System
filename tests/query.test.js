const request = require('supertest');

jest.mock('../src/db', () => ({
  readQuery: jest.fn(),
  writeQuery: jest.fn(),
  end: jest.fn(),
  readPool: {},
  writePool: {},
}));

const db = require('../src/db');

describe('Query Service – Analytics Endpoints', () => {
  let app;

  beforeAll(() => {
    process.env.READ_DATABASE_URL = 'postgresql://user:password@localhost:5433/read_db';
    process.env.WRITE_DATABASE_URL = 'postgresql://user:password@localhost:5432/write_db';
    app = require('../src/index');
  });

  beforeEach(() => {
    db.readQuery.mockReset();
    db.writeQuery.mockReset();
  });

  test('GET /health returns 200', async () => {
    db.readQuery.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.service).toBe('query-service');
  });

  test('GET /api/analytics/sales returns sales data', async () => {
    db.readQuery.mockResolvedValue({
      rows: [
        {
          product_id: 'p1',
          product_name: 'Widget',
          sku: 'W001',
          category_name: 'Electronics',
          total_units_sold: 100,
          total_revenue: 9999.99,
          avg_order_value: 99.99,
          order_count: 100,
          last_updated: new Date().toISOString(),
        },
      ],
    });

    const res = await request(app).get('/api/analytics/sales');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].product_name).toBe('Widget');
  });

  test('GET /api/analytics/categories returns category data', async () => {
    db.readQuery.mockResolvedValue({
      rows: [
        {
          category_id: 'c1',
          category_name: 'Electronics',
          total_revenue: 50000,
          total_orders: 500,
          total_units_sold: 1000,
          product_count: 25,
          last_updated: new Date().toISOString(),
        },
      ],
    });

    const res = await request(app).get('/api/analytics/categories');
    expect(res.status).toBe(200);
    expect(res.body.data[0].category_name).toBe('Electronics');
  });

  test('GET /api/analytics/customers returns LTV data', async () => {
    db.readQuery.mockResolvedValue({
      rows: [
        {
          customer_id: 'u1',
          customer_name: 'Alice',
          email: 'alice@example.com',
          total_spent: 12345.67,
          order_count: 42,
          avg_order_value: 294.18,
          first_order_at: new Date().toISOString(),
          last_order_at: new Date().toISOString(),
        },
      ],
    });

    const res = await request(app).get('/api/analytics/customers');
    expect(res.status).toBe(200);
    expect(res.body.data[0].customer_name).toBe('Alice');
  });

  test('GET /api/analytics/hourly returns hourly buckets', async () => {
    db.readQuery.mockResolvedValue({
      rows: Array.from({ length: 24 }, (_, i) => ({
        hour_bucket: new Date(Date.now() - i * 3600000).toISOString(),
        total_revenue: Math.random() * 1000,
        order_count: Math.floor(Math.random() * 50),
        units_sold: Math.floor(Math.random() * 100),
        last_updated: new Date().toISOString(),
      })),
    });

    const res = await request(app).get('/api/analytics/hourly?hours=24');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(24);
  });

  test('GET /api/analytics/sync-status returns consistency info', async () => {
    db.writeQuery.mockResolvedValue({
      rows: [{
        pending_count: '2',
        published_count: '98',
        oldest_pending_at: new Date().toISOString(),
        last_published_at: new Date().toISOString(),
      }],
    });
    db.readQuery
      .mockResolvedValueOnce({ rows: [{ processed_count: '98' }] })
      .mockResolvedValue({ rows: [{ max: new Date().toISOString() }] });

    const res = await request(app).get('/api/analytics/sync-status');
    expect(res.status).toBe(200);
    expect(res.body.data.write_model).toBeDefined();
    expect(res.body.data.read_model).toBeDefined();
    expect(res.body.data.consistency.status).toMatch(/up_to_date|converging|lagging/);
  });

  test('GET /api/analytics/summary returns KPIs', async () => {
    db.readQuery
      .mockResolvedValueOnce({ rows: [{ total_revenue: '99999', total_orders: '500', total_units: '2000' }] })
      .mockResolvedValueOnce({ rows: [{ count: '5' }] })
      .mockResolvedValueOnce({ rows: [{ count: '120' }] })
      .mockResolvedValueOnce({ rows: [{ revenue_24h: '5000', orders_24h: '30' }] });

    const res = await request(app).get('/api/analytics/summary');
    expect(res.status).toBe(200);
    expect(res.body.data.all_time.total_orders).toBe(500);
  });

  test('Returns 404 for unknown routes', async () => {
    const res = await request(app).get('/api/nonexistent');
    expect(res.status).toBe(404);
  });
});
