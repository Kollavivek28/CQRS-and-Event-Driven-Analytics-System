/**
 * Consumer Event Handler Tests
 * Tests idempotency and view update logic
 */

const { handleOrderCreated } = require('../consumer-service/src/handlers/orderCreated');
const { handleProductCreated, handlePriceChanged } = require('../consumer-service/src/handlers/productHandlers');

// Mock the read DB
jest.mock('../consumer-service/src/db', () => ({
  query: jest.fn(),
  withTransaction: jest.fn(),
  end: jest.fn(),
  pool: { query: jest.fn() },
}));

jest.mock('../consumer-service/src/idempotency', () => ({
  isAlreadyProcessed: jest.fn().mockResolvedValue(false),
  markProcessed: jest.fn().mockResolvedValue(undefined),
}));

const db = require('../consumer-service/src/db');
const idempotency = require('../consumer-service/src/idempotency');

const makeOrderEnvelope = (overrides = {}) => ({
  eventId: '00000000-0000-0000-0000-000000000001',
  eventType: 'OrderCreated',
  aggregateId: 'order-1',
  occurredAt: new Date().toISOString(),
  data: {
    orderId: 'order-1',
    customerId: 'cust-1',
    customerName: 'Alice',
    customerEmail: 'alice@example.com',
    totalAmount: 299.97,
    status: 'confirmed',
    items: [
      {
        productId: 'prod-1',
        productName: 'Widget',
        sku: 'W001',
        categoryId: 'cat-1',
        categoryName: 'Electronics',
        quantity: 3,
        unitPrice: 99.99,
        subtotal: 299.97,
      },
    ],
    createdAt: new Date().toISOString(),
  },
  ...overrides,
});

describe('Consumer – OrderCreated Handler', () => {
  beforeEach(() => {
    db.withTransaction.mockReset();
    idempotency.isAlreadyProcessed.mockResolvedValue(false);
    idempotency.markProcessed.mockResolvedValue(undefined);
  });

  test('processes OrderCreated and updates all views', async () => {
    const mockClient = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    db.withTransaction.mockImplementation(async (fn) => fn(mockClient));

    await handleOrderCreated(makeOrderEnvelope());

    // Should update customer LTV, sales summary, category performance, hourly sales
    expect(mockClient.query).toHaveBeenCalledTimes(4); // customer + product + category + hourly
    expect(idempotency.markProcessed).toHaveBeenCalled();
  });

  test('skips duplicate events (idempotency)', async () => {
    idempotency.isAlreadyProcessed.mockResolvedValue(true);
    const mockClient = { query: jest.fn() };
    db.withTransaction.mockImplementation(async (fn) => fn(mockClient));

    await handleOrderCreated(makeOrderEnvelope());

    // No DB updates should happen after idempotency check
    expect(mockClient.query).not.toHaveBeenCalled();
  });
});

describe('Consumer – ProductCreated Handler', () => {
  beforeEach(() => {
    db.withTransaction.mockReset();
    idempotency.isAlreadyProcessed.mockResolvedValue(false);
  });

  test('inserts product into mv_product_catalog', async () => {
    const mockClient = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    db.withTransaction.mockImplementation(async (fn) => fn(mockClient));

    await handleProductCreated({
      eventId: 'evt-product-1',
      eventType: 'ProductCreated',
      data: {
        product: {
          id: 'prod-99',
          sku: 'P99',
          name: 'Gadget',
          price: 49.99,
          stock: 200,
          category_id: 'cat-1',
          created_at: new Date().toISOString(),
        },
        categoryName: 'Electronics',
      },
    });

    expect(mockClient.query).toHaveBeenCalled();
    expect(idempotency.markProcessed).toHaveBeenCalled();
  });
});

describe('Consumer – PriceChanged Handler', () => {
  beforeEach(() => {
    db.withTransaction.mockReset();
    idempotency.isAlreadyProcessed.mockResolvedValue(false);
  });

  test('updates current_price in mv_product_catalog', async () => {
    const mockClient = { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }) };
    db.withTransaction.mockImplementation(async (fn) => fn(mockClient));

    await handlePriceChanged({
      eventId: 'evt-price-1',
      eventType: 'PriceChanged',
      data: { productId: 'prod-99', newPrice: 59.99 },
    });

    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE mv_product_catalog'),
      expect.arrayContaining([59.99, 'prod-99'])
    );
  });
});
