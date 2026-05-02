const express = require('express');
const { body, validationResult } = require('express-validator');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');

const router = express.Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};

// ── POST /api/customers ────────────────────────────────────
router.post(
  '/',
  [
    body('email').isEmail().normalizeEmail(),
    body('name').isString().notEmpty().trim(),
  ],
  validate,
  async (req, res) => {
    const { email, name } = req.body;
    const id = uuidv4();

    try {
      const { rows } = await db.query(
        `INSERT INTO customers (id, email, name) VALUES ($1, $2, $3) RETURNING *`,
        [id, email, name]
      );
      res.status(201).json({ success: true, data: rows[0] });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Customer with this email already exists.' });
      }
      res.status(500).json({ error: err.message });
    }
  }
);

// ── GET /api/customers ─────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM customers ORDER BY created_at DESC`);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/customers/:id ─────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM customers WHERE id = $1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Customer not found.' });
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/categories ────────────────────────────────────
router.get('/categories/all', async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM categories ORDER BY name`);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
