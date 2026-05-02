const express = require('express');
const { body, validationResult } = require('express-validator');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { appendToOutbox } = require('../outbox');

const router = express.Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};

// ── POST /api/orders ───────────────────────────────────────
router.post(
  '/',
  [
    body('customer_id').isUUID(),
    body('items').isArray({ min: 1 }),
    body('items.*.product_id').isUUID(),
    body('items.*.quantity').isInt({ min: 1 }),
  ],
  validate,
  async (req, res) => {
    const { customer_id, items } = req.body;

    try {
      const result = await db.withTransaction(async (client) => {
        // Validate customer
        const custResult = await client.query('SELECT * FROM customers WHERE id = $1', [customer_id]);
        if (!custResult.rows.length) throw Object.assign(new Error('Customer not found.'), { status: 404 });

        // Lock product rows and validate stock
        const productIds = items.map((i) => i.product_id);
        const productsResult = await client.query(
          `SELECT * FROM products WHERE id = ANY($1::uuid[]) FOR UPDATE`,
          [productIds]
        );
        const productMap = Object.fromEntries(productsResult.rows.map((p) => [p.id, p]));

        // Validate all products exist and have sufficient stock
        const resolvedItems = [];
        for (const item of items) {
          const product = productMap[item.product_id];
          if (!product) throw Object.assign(new Error(`Product ${item.product_id} not found.`), { status: 404 });
          if (product.stock < item.quantity) {
            throw Object.assign(
              new Error(`Insufficient stock for product "${product.name}". Available: ${product.stock}`),
              { status: 422 }
            );
          }
          resolvedItems.push({ ...item, product });
        }

        // Create order
        const orderId = uuidv4();
        const totalAmount = resolvedItems.reduce(
          (sum, i) => sum + parseFloat(i.product.price) * i.quantity,
          0
        );

        await client.query(
          `INSERT INTO orders (id, customer_id, status, total_amount) VALUES ($1, $2, 'confirmed', $3)`,
          [orderId, customer_id, totalAmount]
        );

        // Create order items and decrement stock
        const orderItems = [];
        for (const item of resolvedItems) {
          const itemId = uuidv4();
          await client.query(
            `INSERT INTO order_items (id, order_id, product_id, quantity, unit_price) VALUES ($1, $2, $3, $4, $5)`,
            [itemId, orderId, item.product_id, item.quantity, item.product.price]
          );
          await client.query(
            `UPDATE products SET stock = stock - $1, updated_at = NOW() WHERE id = $2`,
            [item.quantity, item.product_id]
          );
          orderItems.push({
            itemId,
            productId: item.product_id,
            productName: item.product.name,
            sku: item.product.sku,
            categoryId: item.product.category_id,
            quantity: item.quantity,
            unitPrice: parseFloat(item.product.price),
            subtotal: parseFloat(item.product.price) * item.quantity,
          });
        }

        // Get category names
        const catIds = [...new Set(resolvedItems.map((i) => i.product.category_id).filter(Boolean))];
        let categoryMap = {};
        if (catIds.length) {
          const catResult = await client.query('SELECT id, name FROM categories WHERE id = ANY($1::uuid[])', [catIds]);
          categoryMap = Object.fromEntries(catResult.rows.map((c) => [c.id, c.name]));
        }

        // Enrich items with category names
        const enrichedItems = orderItems.map((i) => ({
          ...i,
          categoryName: categoryMap[i.categoryId] || null,
        }));

        // Append to outbox
        await appendToOutbox(client, 'OrderCreated', orderId, {
          orderId,
          customerId: customer_id,
          customerName: custResult.rows[0].name,
          customerEmail: custResult.rows[0].email,
          totalAmount,
          status: 'confirmed',
          items: enrichedItems,
          createdAt: new Date().toISOString(),
        });

        return {
          orderId,
          customer_id,
          totalAmount,
          status: 'confirmed',
          items: enrichedItems,
        };
      });

      return res.status(201).json({ success: true, data: result });
    } catch (err) {
      const status = err.status || 500;
      console.error('[Orders] POST error:', err.message);
      return res.status(status).json({ error: err.message });
    }
  }
);

// ── GET /api/orders ────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT o.*, c.name AS customer_name, c.email AS customer_email
         FROM orders o
         JOIN customers c ON c.id = o.customer_id
         ORDER BY o.created_at DESC
         LIMIT 100`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/orders/:id ────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT o.*, c.name AS customer_name
         FROM orders o
         JOIN customers c ON c.id = o.customer_id
        WHERE o.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });

    const { rows: items } = await db.query(
      `SELECT oi.*, p.name AS product_name, p.sku
         FROM order_items oi
         JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = $1`,
      [req.params.id]
    );

    res.json({ success: true, data: { ...rows[0], items } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/orders/:id/status ─────────────────────────────
router.put(
  '/:id/status',
  [body('status').isIn(['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'])],
  validate,
  async (req, res) => {
    const { status } = req.body;
    const { id } = req.params;

    try {
      const result = await db.withTransaction(async (client) => {
        const { rows } = await client.query(
          `UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
          [status, id]
        );
        if (!rows.length) return null;
        await appendToOutbox(client, 'OrderStatusChanged', id, {
          orderId: id,
          newStatus: status,
        });
        return rows[0];
      });

      if (!result) return res.status(404).json({ error: 'Order not found.' });
      res.json({ success: true, data: result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

module.exports = router;
