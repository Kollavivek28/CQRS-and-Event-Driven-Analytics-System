const request = require('supertest');

// Mock DB and broker before loading app
jest.mock('../src/db', () => ({
  query: jest.fn(),
  withTransaction: jest.fn(),
  end: jest.fn(),
  pool: { query: jest.fn() },
}));

jest.mock('../src/broker', () => ({
  connect: jest.fn().mockResolvedValue(undefined),
  publish: jest.fn().mockResolvedValue(undefined),
  isConnected: jest.fn().mockReturnValue(true),
  close: jest.fn(),
  EXCHANGE: 'ecommerce.events',
}));

jest.mock('../src/outboxPoller', () => ({
  start: jest.fn(),
  stop: jest.fn(),
}));

const db = require('../src/db');

describe('Command Service – Health', () => {
  let app;

  beforeAll(() => {
    process.env.DATABASE_URL = 'postgresql://user:password@localhost:5432/write_db';
    process.env.BROKER_URL = 'amqp://guest:guest@localhost:5672/';
    // Require after mocks are set up
    app = require('../src/index');
  });

  beforeEach(() => {
    db.query.mockReset();
    db.withTransaction.mockReset();
  });

  test('GET /health returns 200 when DB is reachable', async () => {
    db.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });

    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toMatch(/ok|degraded/);
    expect(res.body.service).toBe('command-service');
  });
});

describe('Command Service – Products', () => {
  let app;

  beforeAll(() => {
    app = require('../src/index');
  });

  test('POST /api/products – validates required fields', async () => {
    const res = await request(app).post('/api/products').send({});
    expect(res.status).toBe(400);
    expect(res.body.errors).toBeDefined();
  });

  test('POST /api/products – creates product successfully', async () => {
    const mockProduct = {
      id: '11111111-1111-1111-1111-111111111111',
      sku: 'SKU-001',
      name: 'Test Product',
      price: 29.99,
      stock: 100,
      category_id: null,
      created_at: new Date().toISOString(),
    };

    db.withTransaction.mockImplementation(async (fn) => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({ rows: [mockProduct] })   // INSERT product
          .mockResolvedValue({ rows: [] }),                  // outbox insert
      };
      return fn(mockClient);
    });

    const res = await request(app).post('/api/products').send({
      sku: 'SKU-001',
      name: 'Test Product',
      price: 29.99,
      stock: 100,
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.sku).toBe('SKU-001');
  });

  test('POST /api/products – rejects negative price', async () => {
    const res = await request(app).post('/api/products').send({
      sku: 'BAD-001',
      name: 'Bad Product',
      price: -5,
      stock: 10,
    });
    expect(res.status).toBe(400);
  });
});

describe('Command Service – Orders', () => {
  let app;

  beforeAll(() => {
    app = require('../src/index');
  });

  test('POST /api/orders – validates customer_id', async () => {
    const res = await request(app).post('/api/orders').send({
      customer_id: 'not-a-uuid',
      items: [{ product_id: '11111111-1111-1111-1111-111111111111', quantity: 1 }],
    });
    expect(res.status).toBe(400);
  });

  test('POST /api/orders – validates items array', async () => {
    const res = await request(app).post('/api/orders').send({
      customer_id: '11111111-1111-1111-1111-111111111111',
      items: [],
    });
    expect(res.status).toBe(400);
  });

  test('POST /api/orders – returns 404 for unknown customer', async () => {
    db.withTransaction.mockImplementation(async (fn) => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({ rows: [] }), // customer not found
      };
      return fn(mockClient);
    });

    const res = await request(app).post('/api/orders').send({
      customer_id: '11111111-1111-1111-1111-111111111111',
      items: [{ product_id: '22222222-2222-2222-2222-222222222222', quantity: 1 }],
    });
    expect(res.status).toBe(404);
  });

  test('POST /api/orders – returns 422 for insufficient stock', async () => {
    db.withTransaction.mockImplementation(async (fn) => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({ rows: [{ id: 'c1', name: 'Alice', email: 'a@b.com' }] })
          .mockResolvedValueOnce({
            rows: [{
              id: 'p1',
              name: 'Gadget',
              sku: 'G001',
              price: 50,
              stock: 0,
              category_id: null,
            }],
          }),
      };
      return fn(mockClient);
    });

    const res = await request(app).post('/api/orders').send({
      customer_id: '11111111-1111-1111-1111-111111111111',
      items: [{ product_id: '22222222-2222-2222-2222-222222222222', quantity: 5 }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/Insufficient stock/i);
  });
});
