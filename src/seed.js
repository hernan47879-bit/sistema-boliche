'use strict';

const crypto = require('node:crypto');
const { hashSecret } = require('./auth');

async function ensureSetting(db, key, defaultValue) {
  const existing = await db.get('SELECT value FROM settings WHERE key = $1', [key]);
  if (existing) return existing.value;
  await db.run('INSERT INTO settings (key, value) VALUES ($1, $2)', [key, String(defaultValue)]);
  return String(defaultValue);
}

async function runSeed(db) {
  const now = new Date().toISOString();

  // 1. Settings & persistent session secret
  await ensureSetting(db, 'venue_name', process.env.VENUE_NAME || 'LA MANSION 247');
  await ensureSetting(db, 'public_out_of_stock_mode', 'badge'); // 'badge' | 'hide'
  await ensureSetting(db, 'auto_pause_zero_stock', '0');
  await ensureSetting(db, 'public_base_url', process.env.PUBLIC_BASE_URL || '');
  await ensureSetting(db, 'contact_whatsapp', '');
  await ensureSetting(db, 'contact_instagram', '');
  await ensureSetting(db, 'contact_address', '');
  await ensureSetting(db, 'contact_hours', '');
  await ensureSetting(db, 'contact_email', '');
  await ensureSetting(db, 'contact_mp_alias', '');
  await ensureSetting(db, 'contact_note', '');
  await ensureSetting(db, 'mp_qr_image', '');

  let sessionSecret = (process.env.SESSION_SECRET || '').trim();
  if (!sessionSecret) {
    sessionSecret = await ensureSetting(
      db,
      'session_secret',
      crypto.randomBytes(32).toString('hex')
    );
  }

  // 2. Seed initial users if table is empty
  const userCountRow = await db.get('SELECT COUNT(*) AS cnt FROM users');
  if (Number(userCountRow.cnt) === 0) {
    const adminUser = (process.env.ADMIN_USER || 'admin').trim().toLowerCase();
    const adminPass = process.env.ADMIN_PASS || 'mansion247';
    const adminPin = process.env.ADMIN_PIN || '2470';
    const adminName = process.env.ADMIN_NAME || 'Dueño / Admin';

    const barraUser = (process.env.BARRA_USER || 'barra').trim().toLowerCase();
    const barraPass = process.env.BARRA_PASS || 'barra247';
    const barraPin = process.env.BARRA_PIN || '1234';
    const barraName = process.env.BARRA_NAME || 'Barra 1';

    await db.run(
      `INSERT INTO users (username, name, role, password_hash, pin_hash, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6)`,
      [adminUser, adminName, 'admin', hashSecret(adminPass), hashSecret(adminPin), now]
    );
    await db.run(
      `INSERT INTO users (username, name, role, password_hash, pin_hash, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6)`,
      [barraUser, barraName, 'barra', hashSecret(barraPass), hashSecret(barraPin), now]
    );
  }

  // 3. Seed categories, ingredients, products & recipes if catalog is empty
  const prodCountRow = await db.get('SELECT COUNT(*) AS cnt FROM products');
  const ingCountRow = await db.get('SELECT COUNT(*) AS cnt FROM ingredients');

  if (Number(prodCountRow.cnt) === 0 && Number(ingCountRow.cnt) === 0) {
    await db.transaction(async (tx) => {
      // Dos secciones principales en Carta y POS: Botellas y Latas (descuento automático) + Tragos (preparados, sin descuento automático)
      const catDefs = [
        { key: 'botellas_latas', name: 'Botellas y Latas', color: '#FFFFFF', sort_order: 1 },
        { key: 'tragos', name: 'Tragos', color: '#B91C3C', sort_order: 2 }
      ];
      const catMap = {};
      for (const c of catDefs) {
        const res = await tx.run(
          `INSERT INTO categories (name, color, sort_order, is_active, is_out_of_stock)
           VALUES ($1, $2, $3, 1, 0) RETURNING id`,
          [c.name, c.color, c.sort_order]
        );
        catMap[c.key] = res.row.id;
      }

      // Stock de Botellas y Latas (los únicos con descuento automático al vender)
      const ingDefs = [
        { key: 'andes_ipa', name: 'Lata Cerveza Andes IPA', unit: 'unidad', stock: 120, min_stock: 24, pack_size: 24, pack_label: 'pack x24' },
        { key: 'imperial_golden', name: 'Lata Cerveza Imperial Golden', unit: 'unidad', stock: 120, min_stock: 24, pack_size: 24, pack_label: 'pack x24' },
        { key: 'agua', name: 'Botella Agua', unit: 'unidad', stock: 100, min_stock: 20, pack_size: 12, pack_label: 'pack x12' }
      ];
      const ingMap = {};
      for (const i of ingDefs) {
        const res = await tx.run(
          `INSERT INTO ingredients (name, unit, stock, min_stock, pack_size, pack_label, is_active, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, 1, $7) RETURNING id`,
          [i.name, i.unit, i.stock, i.min_stock, i.pack_size, i.pack_label, now]
        );
        ingMap[i.key] = res.row.id;
      }

      // Productos iniciales:
      // - Botellas y Latas (is_direct = 1): descuentan 1 unidad automática del stock
      // - Tragos (is_direct = 0): se preparan en barra, NO descuentan stock automático
      const prodDefs = [
        {
          name: 'Cerveza Andes IPA',
          category: 'botellas_latas',
          price: 10000,
          is_direct: 1,
          sort_order: 1,
          recipe: [{ ing: 'andes_ipa', qty: 1 }]
        },
        {
          name: 'Cerveza Imperial Golden',
          category: 'botellas_latas',
          price: 10000,
          is_direct: 1,
          sort_order: 2,
          recipe: [{ ing: 'imperial_golden', qty: 1 }]
        },
        {
          name: 'Agua',
          category: 'botellas_latas',
          price: 7000,
          is_direct: 1,
          sort_order: 3,
          recipe: [{ ing: 'agua', qty: 1 }]
        },
        {
          name: 'Jagger c/ Speed (vaso)',
          category: 'tragos',
          price: 18000,
          is_direct: 0,
          sort_order: 4,
          recipe: []
        },
        {
          name: 'Fernet c/ Coca (vaso)',
          category: 'tragos',
          price: 15000,
          is_direct: 0,
          sort_order: 5,
          recipe: []
        },
        {
          name: 'Red Label c/ Coca',
          category: 'tragos',
          price: 18000,
          is_direct: 0,
          sort_order: 6,
          recipe: []
        },
        {
          name: 'Smirnoff c/ Speed',
          category: 'tragos',
          price: 15000,
          is_direct: 0,
          sort_order: 7,
          recipe: []
        }
      ];

      for (const p of prodDefs) {
        const res = await tx.run(
          `INSERT INTO products (category_id, name, price, is_direct, is_active, is_out_of_stock, sort_order, updated_at)
           VALUES ($1, $2, $3, $4, 1, 0, $5, $6) RETURNING id`,
          [catMap[p.category], p.name, p.price, p.is_direct, p.sort_order, now]
        );
        const productId = res.row.id;
        for (const r of p.recipe) {
          await tx.run(
            `INSERT INTO product_recipes (product_id, ingredient_id, quantity)
             VALUES ($1, $2, $3)`,
            [productId, ingMap[r.ing], r.qty]
          );
        }
      }
    });
  }

  return { sessionSecret };
}

module.exports = { runSeed };
