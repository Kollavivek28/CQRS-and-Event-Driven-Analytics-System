const { Pool } = require('pg');

// ── Read DB ────────────────────────────────────────────────
const readPool = new Pool({
  connectionString: process.env.READ_DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

// ── Write DB (for sync-status only) ───────────────────────
const writePool = new Pool({
  connectionString: process.env.WRITE_DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

readPool.on('error', (err) => console.error('[ReadDB] Pool error:', err.message));
writePool.on('error', (err) => console.error('[WriteDB] Pool error:', err.message));

async function readQuery(text, params) {
  return readPool.query(text, params);
}

async function writeQuery(text, params) {
  return writePool.query(text, params);
}

async function end() {
  await readPool.end();
  await writePool.end();
}

module.exports = { readQuery, writeQuery, end, readPool, writePool };
