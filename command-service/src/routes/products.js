const express = require('express');
const { body, validationResult } = require('express-validator');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { appendToOutbox } = require('../outbox');

const router = express.Router();

// ── Validation middleware ────────────────────────────────────
const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  next();
};

// ── POST /api/products ─────────────────────────────────────
router.post(
  '/',
  [
    body('sku').isString().notEmpty().trim(),
    body('name').isString().notEmpty().trim(),
    body('price').isFloat({ min: 0 }),
    body('stock').isInt({ min: 0 }),
    body('category_id').optional().isUUID(),
  ],
  validate,
  async (req, res) => {
    const { sku, name, description, price, stock, category_id } = req.body;
    const id = uuidv4();

    try {
      const result = await db.withTransaction(async (client) => {
        const { rows } = await client.query(
          `INSERT INTO products (id, sku, name, description, price, stock, category_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [id, sku, name, description || null, price, stock, category_id || null]
        );
        const product = rows[0];

        // Fetch category name for event payload
        let categoryName = null;
        if (category_id) {
          const cat = await client.query('SELECT name FROM categories WHERE id = $1', [category_id]);
          categoryName = cat.rows[0]?.name || null;
        }

        await appendToOutbox(client, 'ProductCreated', product.id, {
          product,
          categoryName,
        });

        return product;
      });

      return res.status(201).json({ success: true, data: result });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Product with this SKU already exists.' });
      }
      console.error('[Products] POST error:', err.message);
      return res.status(500).json({ error: 'Internal server error.' });
    }
  }
);

// ── GET /api/products ──────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT p.*, c.name AS category_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         ORDER BY p.created_at DESC`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/:id ──────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT p.*, c.name AS category_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Product not found.' });
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/products/:id/price ─────────────────────────────
router.put(
  '/:id/price',
  [body('price').isFloat({ min: 0 })],
  validate,
  async (req, res) => {
    const { price } = req.body;
    const { id } = req.params;

    try {
      const result = await db.withTransaction(async (client) => {
        const { rows } = await client.query(
          `UPDATE products SET price = $1, updated_at = NOW()
            WHERE id = $2 RETURNING *`,
          [price, id]
        );
        if (!rows.length) return null;
        const product = rows[0];

        await appendToOutbox(client, 'PriceChanged', product.id, {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          oldPrice: null, // simplified; could store previous
          newPrice: price,
        });

        return product;
      });

      if (!result) return res.status(404).json({ error: 'Product not found.' });
      return res.json({ success: true, data: result });
    } catch (err) {
      console.error('[Products] PUT price error:', err.message);
      return res.status(500).json({ error: 'Internal server error.' });
    }
  }
);

// ── PUT /api/products/:id/stock ─────────────────────────────
router.put(
  '/:id/stock',
  [body('stock').isInt({ min: 0 })],
  validate,
  async (req, res) => {
    const { stock } = req.body;
    const { id } = req.params;

    try {
      const { rows } = await db.query(
        `UPDATE products SET stock = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [stock, id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Product not found.' });
      res.json({ success: true, data: rows[0] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

module.exports = router;
