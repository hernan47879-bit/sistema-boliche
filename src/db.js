'use strict';

const fs = require('node:fs');
const path = require('node:path');

function translatePlaceholders(sql, params) {
  const expanded = [];
  const translated = sql.replace(/\$(\d+)/g, (_, numStr) => {
    const idx = Number(numStr) - 1;
    expanded.push(params[idx] === undefined ? null : params[idx]);
    return '?';
  });
  return { sql: translated, params: expanded };
}

function normalizeRow(row) {
  if (!row) return null;
  return { ...row };
}

function buildSchemaSQL(isPg) {
  const PK = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const REAL_TYPE = isPg ? 'DOUBLE PRECISION' : 'REAL';

  return [
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id ${PK},
      username TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      pin_hash TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS categories (
      id ${PK},
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#B91C3C',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_out_of_stock INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS ingredients (
      id ${PK},
      name TEXT NOT NULL,
      unit TEXT NOT NULL,
      stock ${REAL_TYPE} NOT NULL DEFAULT 0,
      min_stock ${REAL_TYPE} NOT NULL DEFAULT 0,
      pack_size ${REAL_TYPE} NOT NULL DEFAULT 1,
      pack_label TEXT NOT NULL DEFAULT 'unidad',
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS products (
      id ${PK},
      category_id INTEGER NOT NULL REFERENCES categories(id),
      name TEXT NOT NULL,
      price ${REAL_TYPE} NOT NULL,
      is_direct INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_out_of_stock INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS product_recipes (
      id ${PK},
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
      quantity ${REAL_TYPE} NOT NULL,
      UNIQUE(product_id, ingredient_id)
    )`,
    `CREATE TABLE IF NOT EXISTS nights (
      id ${PK},
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      opened_at TEXT NOT NULL,
      opened_by_id INTEGER,
      opened_by_name TEXT NOT NULL,
      opening_cash ${REAL_TYPE} NOT NULL DEFAULT 0,
      closed_at TEXT,
      closed_by_id INTEGER,
      closed_by_name TEXT,
      closing_notes TEXT,
      applied_physical_count INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS sales (
      id ${PK},
      night_id INTEGER NOT NULL REFERENCES nights(id),
      ticket_number INTEGER NOT NULL,
      payment_method TEXT NOT NULL,
      total ${REAL_TYPE} NOT NULL,
      nominal_total ${REAL_TYPE} NOT NULL,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'completed',
      user_id INTEGER,
      user_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      voided_at TEXT,
      voided_by_id INTEGER,
      voided_by_name TEXT,
      void_reason TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS sale_items (
      id ${PK},
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      category_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price ${REAL_TYPE} NOT NULL,
      subtotal ${REAL_TYPE} NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sale_ingredient_usage (
      id ${PK},
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      night_id INTEGER NOT NULL REFERENCES nights(id),
      ingredient_id INTEGER NOT NULL,
      ingredient_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      quantity ${REAL_TYPE} NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS stock_movements (
      id ${PK},
      night_id INTEGER,
      ingredient_id INTEGER NOT NULL,
      ingredient_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      type TEXT NOT NULL,
      delta ${REAL_TYPE} NOT NULL,
      stock_after ${REAL_TYPE} NOT NULL,
      reason TEXT,
      reference_id INTEGER,
      user_id INTEGER,
      user_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS night_stock_counts (
      id ${PK},
      night_id INTEGER NOT NULL REFERENCES nights(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL,
      ingredient_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      expected_stock ${REAL_TYPE} NOT NULL,
      physical_stock ${REAL_TYPE} NOT NULL,
      difference ${REAL_TYPE} NOT NULL,
      counted_by_name TEXT NOT NULL,
      counted_at TEXT NOT NULL,
      UNIQUE(night_id, ingredient_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sales_night ON sales(night_id)`,
    `CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id)`,
    `CREATE INDEX IF NOT EXISTS idx_usage_night ON sale_ingredient_usage(night_id)`,
    `CREATE INDEX IF NOT EXISTS idx_usage_sale ON sale_ingredient_usage(sale_id)`,
    `CREATE INDEX IF NOT EXISTS idx_movements_night ON stock_movements(night_id)`,
    `CREATE INDEX IF NOT EXISTS idx_movements_ing ON stock_movements(ingredient_id)`
  ];
}

function createPgAdapter(databaseUrl) {
  const { Pool } = require('pg');
  const needsSsl =
    process.env.PGSSLMODE !== 'disable' &&
    !databaseUrl.includes('localhost') &&
    !databaseUrl.includes('127.0.0.1');

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: needsSsl ? { rejectUnauthorized: false } : false,
    max: 12
  });

  function wrapClient(client) {
    return {
      engine: 'postgres',
      async query(sql, params = []) {
        const res = await client.query(sql, params);
        return res.rows;
      },
      async get(sql, params = []) {
        const res = await client.query(sql, params);
        return res.rows[0] || null;
      },
      async run(sql, params = []) {
        const res = await client.query(sql, params);
        return {
          changes: res.rowCount || 0,
          row: res.rows[0] || null
        };
      }
    };
  }

  const root = wrapClient(pool);
  return {
    ...root,
    location: 'PostgreSQL (DATABASE_URL)',
    async init() {
      for (const stmt of buildSchemaSQL(true)) {
        await pool.query(stmt);
      }
      try {
        await pool.query('ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_out_of_stock INTEGER NOT NULL DEFAULT 0');
      } catch {}
    },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrapClient(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {}
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    }
  };
}

function resolveSqlitePath() {
  if (process.env.SQLITE_PATH) {
    return path.resolve(process.env.SQLITE_PATH);
  }
  let baseDir = process.env.DATA_DIR;
  if (!baseDir) {
    // Auto-detect Railway persistent volume at /data
    if (process.platform !== 'win32' && fs.existsSync('/data')) {
      baseDir = '/data';
    } else {
      baseDir = path.join(process.cwd(), 'data');
    }
  }
  fs.mkdirSync(baseDir, { recursive: true });
  return path.join(baseDir, 'mansion247.sqlite');
}

function createSqliteAdapter() {
  const { DatabaseSync } = require('node:sqlite');
  const dbPath = resolveSqlitePath();
  const conn = new DatabaseSync(dbPath);
  conn.exec('PRAGMA journal_mode = WAL;');
  conn.exec('PRAGMA foreign_keys = ON;');
  conn.exec('PRAGMA busy_timeout = 5000;');

  let txQueue = Promise.resolve();

  const runner = {
    engine: 'sqlite',
    async query(sql, params = []) {
      const { sql: q, params: p } = translatePlaceholders(sql, params);
      const stmt = conn.prepare(q);
      return stmt.all(...p).map(normalizeRow);
    },
    async get(sql, params = []) {
      const { sql: q, params: p } = translatePlaceholders(sql, params);
      const stmt = conn.prepare(q);
      return normalizeRow(stmt.get(...p));
    },
    async run(sql, params = []) {
      const { sql: q, params: p } = translatePlaceholders(sql, params);
      const stmt = conn.prepare(q);
      if (/\bRETURNING\b/i.test(q)) {
        const row = normalizeRow(stmt.get(...p));
        return { changes: row ? 1 : 0, row };
      }
      const info = stmt.run(...p);
      return { changes: Number(info.changes || 0), row: null };
    }
  };

  return {
    ...runner,
    location: dbPath,
    async init() {
      for (const stmt of buildSchemaSQL(false)) {
        conn.exec(stmt);
      }
      try {
        conn.exec('ALTER TABLE categories ADD COLUMN is_out_of_stock INTEGER NOT NULL DEFAULT 0');
      } catch {}
    },
    transaction(fn) {
      const next = txQueue.then(async () => {
        conn.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(runner);
          conn.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            conn.exec('ROLLBACK');
          } catch {}
          throw err;
        }
      });
      txQueue = next.catch(() => {});
      return next;
    },
    async close() {
      conn.close();
    }
  };
}

async function createDatabase() {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  const db = databaseUrl ? createPgAdapter(databaseUrl) : createSqliteAdapter();
  await db.init();
  return db;
}

module.exports = { createDatabase };
