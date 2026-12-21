'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const { createDatabase } = require('./src/db');
const { runSeed } = require('./src/seed');
const {
  COOKIE_NAME,
  SESSION_TTL_MS,
  hashSecret,
  verifySecret,
  signToken,
  verifyToken,
  parseCookies,
  buildSessionCookie,
  clearSessionCookie
} = require('./src/auth');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

// SSE client pools
const publicSseClients = new Set();
const internalSseClients = new Set();

function broadcastPublic(event, payload = {}) {
  const msg = `event: ${event}\ndata: ${JSON.stringify({ ...payload, ts: Date.now() })}\n\n`;
  for (const res of publicSseClients) {
    try {
      res.write(msg);
    } catch {
      publicSseClients.delete(res);
    }
  }
}

function broadcastInternal(event, payload = {}) {
  const msg = `event: ${event}\ndata: ${JSON.stringify({ ...payload, ts: Date.now() })}\n\n`;
  for (const res of internalSseClients) {
    try {
      res.write(msg);
    } catch {
      internalSseClients.delete(res);
    }
  }
}

function roundQty(n) {
  return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
}

function isHttpsRequest(req) {
  const xfProto = req.headers['x-forwarded-proto'];
  if (xfProto) return String(xfProto).split(',')[0].trim() === 'https';
  return Boolean(req.socket && req.socket.encrypted);
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    sendError(res, 403, 'Acceso denegado');
    return;
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      sendError(res, 404, 'Archivo no encontrado');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    res.end(content);
  });
}

async function getSettingsMap(db) {
  const rows = await db.query('SELECT key, value FROM settings');
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

async function getCatalogWithRecipes(db) {
  const [categories, ingredients, products, recipes] = await Promise.all([
    db.query('SELECT * FROM categories ORDER BY sort_order ASC, id ASC'),
    db.query('SELECT * FROM ingredients ORDER BY is_active DESC, name ASC'),
    db.query('SELECT * FROM products ORDER BY sort_order ASC, id ASC'),
    db.query(
      `SELECT pr.*, i.name AS ingredient_name, i.unit AS ingredient_unit, i.stock AS ingredient_stock
       FROM product_recipes pr
       JOIN ingredients i ON i.id = pr.ingredient_id
       ORDER BY pr.id ASC`
    )
  ]);

  const catById = new Map(categories.map((c) => [Number(c.id), c]));
  const ingById = new Map(ingredients.map((i) => [Number(i.id), i]));
  const recipeByProd = new Map();

  for (const r of recipes) {
    const pid = Number(r.product_id);
    if (!recipeByProd.has(pid)) recipeByProd.set(pid, []);
    recipeByProd.get(pid).push({
      id: Number(r.id),
      ingredient_id: Number(r.ingredient_id),
      ingredient_name: r.ingredient_name,
      unit: r.ingredient_unit,
      quantity: Number(r.quantity)
    });
  }

  const enrichedIngredients = ingredients.map((i) => ({
    id: Number(i.id),
    name: i.name,
    unit: i.unit,
    stock: roundQty(i.stock),
    min_stock: roundQty(i.min_stock),
    pack_size: Number(i.pack_size || 1),
    pack_label: i.pack_label || i.unit,
    is_active: Boolean(i.is_active),
    low_stock: Boolean(i.is_active) && Number(i.stock) <= Number(i.min_stock),
    updated_at: i.updated_at
  }));

  const enrichedProducts = products.map((p) => {
    const pid = Number(p.id);
    const cat = catById.get(Number(p.category_id));
    const prodRecipes = recipeByProd.get(pid) || [];

    let maxServings = null;
    if (Boolean(p.is_direct)) {
      for (const r of prodRecipes) {
        const ing = ingById.get(r.ingredient_id);
        if (!ing || r.quantity <= 0) continue;
        const possible = Math.floor(Math.max(0, Number(ing.stock)) / r.quantity);
        if (maxServings === null || possible < maxServings) {
          maxServings = possible;
        }
      }
    }

    return {
      id: pid,
      category_id: Number(p.category_id),
      category_name: cat ? cat.name : 'Sin categoría',
      category_color: cat ? cat.color : '#EC4899',
      name: p.name,
      price: Number(p.price),
      is_direct: Boolean(p.is_direct),
      is_active: Boolean(p.is_active),
      is_out_of_stock: Boolean(p.is_out_of_stock),
      sort_order: Number(p.sort_order),
      updated_at: p.updated_at,
      recipe: prodRecipes,
      max_servings: maxServings
    };
  });

  return {
    categories: categories.map((c) => ({
      id: Number(c.id),
      name: c.name,
      color: c.color,
      sort_order: Number(c.sort_order),
      is_active: Boolean(c.is_active),
      is_out_of_stock: Boolean(c.is_out_of_stock)
    })),
    ingredients: enrichedIngredients,
    products: enrichedProducts
  };
}

async function buildPublicCarta(db) {
  const [settings, catalog] = await Promise.all([
    getSettingsMap(db),
    getCatalogWithRecipes(db)
  ]);

  const outMode = settings.public_out_of_stock_mode || 'badge';
  const autoZero = settings.auto_pause_zero_stock === '1';

  const activeCats = catalog.categories.filter((c) => c.is_active);
  const sections = [];

  for (const cat of activeCats) {
    const items = [];
    for (const p of catalog.products) {
      if (p.category_id !== cat.id) continue;
      if (!p.is_active) continue; // Paused products are hidden from public menu

      const zeroStockUnavailable =
        autoZero && p.is_direct && p.max_servings !== null && p.max_servings <= 0;
      const isUnavailable = cat.is_out_of_stock || p.is_out_of_stock || zeroStockUnavailable;

      if (isUnavailable && outMode === 'hide' && !cat.is_out_of_stock) continue;

      // STRICT ISOLATION: never expose stock counts, recipes, or internal flags
      items.push({
        id: p.id,
        name: p.name,
        price: p.price,
        available: !isUnavailable
      });
    }
    if (items.length > 0) {
      sections.push({
        id: cat.id,
        name: cat.name,
        color: cat.color,
        sectionOutOfStock: Boolean(cat.is_out_of_stock),
        items
      });
    }
  }

  return {
    venueName: settings.venue_name || 'LA MANSION 247',
    updatedAt: new Date().toISOString(),
    contact: {
      whatsapp: settings.contact_whatsapp || '',
      instagram: settings.contact_instagram || '',
      address: settings.contact_address || '',
      hours: settings.contact_hours || '',
      email: settings.contact_email || '',
      note: settings.contact_note || ''
    },
    categories: sections
  };
}

async function getNightSummary(db, nightId) {
  const night = await db.get('SELECT * FROM nights WHERE id = $1', [nightId]);
  if (!night) return null;

  const [sales, saleItems, usageRows, lossMovements, counts, ingredients] = await Promise.all([
    db.query('SELECT * FROM sales WHERE night_id = $1 ORDER BY id DESC', [nightId]),
    db.query(
      `SELECT si.*
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE s.night_id = $1
       ORDER BY si.id ASC`,
      [nightId]
    ),
    db.query(
      `SELECT u.ingredient_id, u.ingredient_name, u.unit, SUM(u.quantity) AS total_used
       FROM sale_ingredient_usage u
       JOIN sales s ON s.id = u.sale_id
       WHERE u.night_id = $1 AND s.status = 'completed'
       GROUP BY u.ingredient_id, u.ingredient_name, u.unit
       ORDER BY u.ingredient_name ASC`,
      [nightId]
    ),
    db.query(
      `SELECT ingredient_id, ingredient_name, unit, type, SUM(ABS(delta)) AS total_qty
       FROM stock_movements
       WHERE night_id = $1 AND type IN ('waste', 'breakage', 'courtesy') AND reference_id IS NULL
       GROUP BY ingredient_id, ingredient_name, unit, type`,
      [nightId]
    ),
    db.query(
      'SELECT * FROM night_stock_counts WHERE night_id = $1 ORDER BY ingredient_name ASC',
      [nightId]
    ),
    db.query('SELECT * FROM ingredients WHERE is_active = 1 ORDER BY name ASC')
  ]);

  const itemsBySale = new Map();
  for (const item of saleItems) {
    const sid = Number(item.sale_id);
    if (!itemsBySale.has(sid)) itemsBySale.set(sid, []);
    itemsBySale.get(sid).push({
      id: Number(item.id),
      product_id: item.product_id ? Number(item.product_id) : null,
      product_name: item.product_name,
      category_name: item.category_name,
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      subtotal: Number(item.subtotal)
    });
  }

  const payments = {
    efectivo: { count: 0, total: 0 },
    mercadopago: { count: 0, total: 0 },
    cortesia: { count: 0, total: 0, nominal_total: 0 }
  };

  let completedCount = 0;
  let voidedCount = 0;
  let voidedAmount = 0;
  let totalRevenue = 0;

  const productMap = new Map();

  for (const s of sales) {
    const sItems = itemsBySale.get(Number(s.id)) || [];
    if (s.status === 'voided') {
      voidedCount += 1;
      voidedAmount += Number(s.nominal_total || 0);
      continue;
    }
    completedCount += 1;
    const pm = s.payment_method;
    if (pm === 'cortesia') {
      payments.cortesia.count += 1;
      payments.cortesia.nominal_total += Number(s.nominal_total || 0);
    } else if (payments[pm]) {
      payments[pm].count += 1;
      payments[pm].total += Number(s.total || 0);
      totalRevenue += Number(s.total || 0);
    }

    for (const it of sItems) {
      const key = it.product_name;
      if (!productMap.has(key)) {
        productMap.set(key, {
          product_name: it.product_name,
          category_name: it.category_name,
          quantity: 0,
          paid_quantity: 0,
          courtesy_quantity: 0,
          revenue: 0
        });
      }
      const entry = productMap.get(key);
      entry.quantity += it.quantity;
      if (pm === 'cortesia') {
        entry.courtesy_quantity += it.quantity;
      } else {
        entry.paid_quantity += it.quantity;
        entry.revenue += it.subtotal;
      }
    }
  }

  const productBreakdown = Array.from(productMap.values()).sort(
    (a, b) => b.quantity - a.quantity || b.revenue - a.revenue
  );

  // Merge sales consumption + manual losses/courtesies during the night
  const consMap = new Map();
  for (const u of usageRows) {
    consMap.set(Number(u.ingredient_id), {
      ingredient_id: Number(u.ingredient_id),
      ingredient_name: u.ingredient_name,
      unit: u.unit,
      sales_used: roundQty(u.total_used),
      losses_used: 0,
      total_used: roundQty(u.total_used)
    });
  }
  for (const lm of lossMovements) {
    const id = Number(lm.ingredient_id);
    if (!consMap.has(id)) {
      consMap.set(id, {
        ingredient_id: id,
        ingredient_name: lm.ingredient_name,
        unit: lm.unit,
        sales_used: 0,
        losses_used: 0,
        total_used: 0
      });
    }
    const row = consMap.get(id);
    row.losses_used = roundQty(row.losses_used + Number(lm.total_qty));
    row.total_used = roundQty(row.sales_used + row.losses_used);
  }

  const ingredientConsumption = Array.from(consMap.values()).sort((a, b) =>
    a.ingredient_name.localeCompare(b.ingredient_name, 'es')
  );

  const countByIng = new Map(counts.map((c) => [Number(c.ingredient_id), c]));
  const physicalCountRows = ingredients.map((ing) => {
    const saved = countByIng.get(Number(ing.id));
    if (saved) {
      return {
        ingredient_id: Number(ing.id),
        ingredient_name: ing.name,
        unit: ing.unit,
        pack_size: Number(ing.pack_size || 1),
        pack_label: ing.pack_label || ing.unit,
        expected_stock: roundQty(saved.expected_stock),
        physical_stock: roundQty(saved.physical_stock),
        difference: roundQty(saved.difference),
        counted: true,
        counted_at: saved.counted_at,
        counted_by_name: saved.counted_by_name
      };
    }
    return {
      ingredient_id: Number(ing.id),
      ingredient_name: ing.name,
      unit: ing.unit,
      pack_size: Number(ing.pack_size || 1),
      pack_label: ing.pack_label || ing.unit,
      expected_stock: roundQty(ing.stock),
      physical_stock: null,
      difference: null,
      counted: false,
      counted_at: null,
      counted_by_name: null
    };
  });

  const formattedSales = sales.map((s) => ({
    id: Number(s.id),
    night_id: Number(s.night_id),
    ticket_number: Number(s.ticket_number),
    payment_method: s.payment_method,
    total: Number(s.total),
    nominal_total: Number(s.nominal_total),
    note: s.note || '',
    status: s.status,
    user_id: s.user_id ? Number(s.user_id) : null,
    user_name: s.user_name,
    created_at: s.created_at,
    voided_at: s.voided_at,
    voided_by_name: s.voided_by_name,
    void_reason: s.void_reason,
    items: itemsBySale.get(Number(s.id)) || []
  }));

  const openingCash = Number(night.opening_cash || 0);

  return {
    night: {
      id: Number(night.id),
      name: night.name,
      status: night.status,
      opened_at: night.opened_at,
      opened_by_name: night.opened_by_name,
      opening_cash: openingCash,
      closed_at: night.closed_at,
      closed_by_name: night.closed_by_name,
      closing_notes: night.closing_notes || '',
      applied_physical_count: Boolean(night.applied_physical_count)
    },
    totals: {
      revenue: totalRevenue,
      opening_cash: openingCash,
      expected_cash_drawer: openingCash + payments.efectivo.total,
      completed_tickets: completedCount,
      voided_tickets: voidedCount,
      voided_amount: voidedAmount,
      payments
    },
    products: productBreakdown,
    ingredients: ingredientConsumption,
    physicalCounts: physicalCountRows,
    sales: formattedSales
  };
}

function csvEscape(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildNightCsv(summary, venueName) {
  const lines = [];
  const row = (...cols) => lines.push(cols.map(csvEscape).join(','));

  row(`CIERRE DE JORNADA - ${venueName}`);
  row('Jornada', summary.night.name);
  row('Estado', summary.night.status === 'open' ? 'ABIERTA' : 'CERRADA');
  row('Apertura', summary.night.opened_at, 'Abierta por', summary.night.opened_by_name);
  if (summary.night.closed_at) {
    row('Cierre', summary.night.closed_at, 'Cerrada por', summary.night.closed_by_name || '');
  }
  if (summary.night.closing_notes) {
    row('Observaciones', summary.night.closing_notes);
  }
  lines.push('');

  row('=== RESUMEN DE CAJA POR MEDIO DE PAGO ===');
  row('Medio de Pago', 'Tickets', 'Total ($)', 'Valor Nominal ($)');
  row('Efectivo', summary.totals.payments.efectivo.count, summary.totals.payments.efectivo.total, summary.totals.payments.efectivo.total);
  row('Mercado Pago / QR', summary.totals.payments.mercadopago.count, summary.totals.payments.mercadopago.total, summary.totals.payments.mercadopago.total);
  row('Cortesías / Invitaciones', summary.totals.payments.cortesia.count, 0, summary.totals.payments.cortesia.nominal_total);
  row('TOTAL RECAUDADO', summary.totals.completed_tickets, summary.totals.revenue, '');
  row('Caja Inicial', '', summary.totals.opening_cash, '');
  row('Efectivo Esperado en Caja', '', summary.totals.expected_cash_drawer, '');
  row('Ventas Anuladas', summary.totals.voided_tickets, summary.totals.voided_amount, '');
  lines.push('');

  row('=== VENTAS POR PRODUCTO ===');
  row('Producto', 'Categoría', 'Cantidad Total', 'Vendidas', 'Cortesías', 'Recaudado ($)');
  for (const p of summary.products) {
    row(p.product_name, p.category_name, p.quantity, p.paid_quantity, p.courtesy_quantity, p.revenue);
  }
  lines.push('');

  row('=== CONSUMO DE INSUMOS ===');
  row('Insumo', 'Unidad', 'Por Ventas', 'Mermas/Roturas/Cortesías Manuales', 'Total Consumido', 'Equivalente Litros');
  for (const i of summary.ingredients) {
    const liters = i.unit === 'ml' ? (i.total_used / 1000).toFixed(2) : '';
    row(i.ingredient_name, i.unit, i.sales_used, i.losses_used, i.total_used, liters);
  }
  lines.push('');

  const counted = summary.physicalCounts.filter((c) => c.counted);
  if (counted.length > 0) {
    row('=== CONTEO FISICO DE CIERRE ===');
    row('Insumo', 'Unidad', 'Stock Esperado', 'Stock Físico', 'Diferencia (+Sobrante / -Faltante)');
    for (const c of counted) {
      row(c.ingredient_name, c.unit, c.expected_stock, c.physical_stock, c.difference);
    }
  }

  // UTF-8 BOM for Excel compatibility
  return '\uFEFF' + lines.join('\r\n');
}

async function start() {
  const db = await createDatabase();
  const { sessionSecret } = await runSeed(db);

  async function getActiveOperator(req) {
    // Acceso directo sin contraseñas: toma el rol seleccionado por el cliente (por defecto Admin)
    const requestedRole = String(req.headers['x-operator-role'] || '').toLowerCase();
    const requestedName = String(req.headers['x-operator-name'] || '').trim().slice(0, 60);
    const role = requestedRole === 'barra' ? 'barra' : 'admin';

    const dbUser = await db.get(
      'SELECT id, username, name, role FROM users WHERE role = $1 AND is_active = 1 ORDER BY id ASC LIMIT 1',
      [role]
    );

    if (dbUser) {
      return {
        id: Number(dbUser.id),
        username: dbUser.username,
        name: requestedName || dbUser.name,
        role: dbUser.role
      };
    }

    return {
      id: role === 'admin' ? 1 : 2,
      username: role,
      name: requestedName || (role === 'admin' ? 'Admin / Dueño' : 'Barra 1'),
      role
    };
  }

  function requireAuth(_user, _res) {
    return true;
  }

  function requireAdmin(user, res) {
    if (user.role !== 'admin') {
      sendError(res, 403, 'Cambiá a modo Admin / Dueño para realizar esta acción');
      return false;
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method.toUpperCase();

      // Healthcheck for Railway
      if (method === 'GET' && pathname === '/health') {
        const settings = await getSettingsMap(db);
        return sendJson(res, 200, {
          ok: true,
          engine: db.engine,
          venue: settings.venue_name || 'LA MANSION 247',
          time: new Date().toISOString()
        });
      }

      // =====================================================
      // PUBLIC ROUTES (NO AUTH) — CARTA DE PRECIOS
      // =====================================================
      if (method === 'GET' && pathname === '/carta/') {
        res.writeHead(302, { Location: '/carta' });
        return res.end();
      }
      if (method === 'GET' && pathname === '/carta') {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'carta.html'));
      }

      if (method === 'GET' && pathname === '/api/public/carta') {
        const carta = await buildPublicCarta(db);
        return sendJson(res, 200, carta);
      }

      if (method === 'GET' && pathname === '/api/public/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
        publicSseClients.add(res);
        const ping = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(ping);
            publicSseClients.delete(res);
          }
        }, 25000);
        req.on('close', () => {
          clearInterval(ping);
          publicSseClients.delete(res);
        });
        return;
      }

      // =====================================================
      // STATIC ASSETS
      // =====================================================
      if (
        method === 'GET' &&
        (pathname.startsWith('/css/') ||
          pathname.startsWith('/js/') ||
          pathname === '/favicon.ico')
      ) {
        if (pathname === '/favicon.ico') {
          res.writeHead(204);
          return res.end();
        }
        return serveStaticFile(res, path.join(PUBLIC_DIR, pathname.slice(1)));
      }

      // Internal app HTML routes
      if (
        method === 'GET' &&
        (pathname === '/' || pathname === '/app' || pathname === '/login' || pathname === '/admin' || pathname === '/pos')
      ) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }

      // =====================================================
      // AUTH API
      // =====================================================
      if (method === 'GET' && pathname === '/api/auth/me') {
        const [user, settings] = await Promise.all([
          getActiveOperator(req),
          getSettingsMap(db)
        ]);
        return sendJson(res, 200, {
          user,
          venueName: settings.venue_name || 'LA MANSION 247'
        });
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        let matchedUser = null;

        if (body.pin && String(body.pin).trim()) {
          const pin = String(body.pin).trim();
          const users = await db.query(
            'SELECT * FROM users WHERE is_active = 1 AND pin_hash IS NOT NULL'
          );
          for (const u of users) {
            if (verifySecret(pin, u.pin_hash)) {
              matchedUser = u;
              break;
            }
          }
          if (!matchedUser) {
            return sendError(res, 401, 'PIN incorrecto');
          }
        } else {
          const username = String(body.username || '').trim().toLowerCase();
          const password = String(body.password || '');
          if (!username || !password) {
            return sendError(res, 400, 'Ingresá usuario y contraseña (o tu PIN)');
          }
          const u = await db.get(
            'SELECT * FROM users WHERE LOWER(username) = $1 AND is_active = 1',
            [username]
          );
          if (!u || !verifySecret(password, u.password_hash)) {
            return sendError(res, 401, 'Usuario o contraseña incorrectos');
          }
          matchedUser = u;
        }

        const token = signToken(
          {
            uid: Number(matchedUser.id),
            role: matchedUser.role,
            exp: Date.now() + SESSION_TTL_MS
          },
          sessionSecret
        );

        return sendJson(
          res,
          200,
          {
            user: {
              id: Number(matchedUser.id),
              username: matchedUser.username,
              name: matchedUser.name,
              role: matchedUser.role
            }
          },
          { 'Set-Cookie': buildSessionCookie(token, isHttpsRequest(req)) }
        );
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': clearSessionCookie(isHttpsRequest(req)) }
        );
      }

      // =====================================================
      // INTERNAL API (ACCESO DIRECTO SIN CONTRASEÑAS)
      // =====================================================
      const user = await getActiveOperator(req);

      if (method === 'GET' && pathname === '/api/events') {
        if (!requireAuth(user, res)) return;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ role: user.role, ts: Date.now() })}\n\n`);
        internalSseClients.add(res);
        const ping = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(ping);
            internalSseClients.delete(res);
          }
        }, 25000);
        req.on('close', () => {
          clearInterval(ping);
          internalSseClients.delete(res);
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/bootstrap') {
        if (!requireAuth(user, res)) return;
        const [settings, catalog, openNight] = await Promise.all([
          getSettingsMap(db),
          getCatalogWithRecipes(db),
          db.get("SELECT * FROM nights WHERE status = 'open' ORDER BY id DESC LIMIT 1")
        ]);

        let activeNightSummary = null;
        let mySales = [];
        let myTotals = { efectivo: 0, mercadopago: 0, cortesiaCount: 0, total: 0, tickets: 0 };

        if (openNight) {
          const fullSummary = await getNightSummary(db, Number(openNight.id));
          if (user.role === 'admin') {
            activeNightSummary = fullSummary;
          } else {
            // Barra only gets open night metadata + their own sales
            activeNightSummary = {
              night: fullSummary.night,
              totals: null,
              sales: fullSummary.sales.filter((s) => s.user_id === user.id)
            };
          }

          mySales = fullSummary.sales.filter((s) => s.user_id === user.id);
          for (const s of mySales) {
            if (s.status !== 'completed') continue;
            myTotals.tickets += 1;
            if (s.payment_method === 'cortesia') {
              myTotals.cortesiaCount += 1;
            } else {
              myTotals[s.payment_method] = (myTotals[s.payment_method] || 0) + s.total;
              myTotals.total += s.total;
            }
          }
        }

        return sendJson(res, 200, {
          user,
          dbEngine: db.engine,
          settings: {
            venue_name: settings.venue_name || 'LA MANSION 247',
            public_out_of_stock_mode: settings.public_out_of_stock_mode || 'badge',
            auto_pause_zero_stock: settings.auto_pause_zero_stock === '1',
            public_base_url: settings.public_base_url || '',
            contact_whatsapp: settings.contact_whatsapp || '',
            contact_instagram: settings.contact_instagram || '',
            contact_address: settings.contact_address || '',
            contact_hours: settings.contact_hours || '',
            contact_email: settings.contact_email || '',
            contact_mp_alias: settings.contact_mp_alias || '',
            contact_note: settings.contact_note || '',
            mp_qr_image: settings.mp_qr_image || ''
          },
          categories: catalog.categories,
          products: catalog.products,
          ingredients: catalog.ingredients,
          activeNight: activeNightSummary,
          mySales,
          myTotals
        });
      }

      // =====================================================
      // POS SALES (ADMIN & BARRA)
      // =====================================================
      if (method === 'POST' && pathname === '/api/sales') {
        if (!requireAuth(user, res)) return;
        const body = await readJsonBody(req);
        const paymentMethod = String(body.payment_method || '').trim();
        const validMethods = ['efectivo', 'mercadopago', 'cortesia'];
        if (!validMethods.includes(paymentMethod)) {
          return sendError(res, 400, 'Medio de pago inválido');
        }
        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (rawItems.length === 0) {
          return sendError(res, 400, 'Agregá al menos un producto al ticket');
        }

        const note = String(body.note || '').trim().slice(0, 200);
        const now = new Date().toISOString();

        const createdSale = await db.transaction(async (tx) => {
          const openNight = await tx.get(
            "SELECT * FROM nights WHERE status = 'open' ORDER BY id DESC LIMIT 1"
          );
          if (!openNight) {
            throw Object.assign(
              new Error('No hay ninguna Jornada / Noche abierta. Un Admin debe abrir la noche antes de vender.'),
              { status: 409 }
            );
          }

          // Merge duplicate product_ids in request
          const qtyByProd = new Map();
          for (const item of rawItems) {
            const pid = Number(item.product_id);
            const qty = Math.floor(Number(item.quantity));
            if (!pid || !Number.isFinite(qty) || qty <= 0) {
              throw Object.assign(new Error('Cantidad inválida en el ticket'), { status: 400 });
            }
            qtyByProd.set(pid, (qtyByProd.get(pid) || 0) + qty);
          }

          const preparedItems = [];
          const ingredientDeductions = new Map(); // ingredient_id -> { id, name, unit, qty }
          let nominalTotal = 0;

          for (const [pid, qty] of qtyByProd.entries()) {
            const prod = await tx.get(
              `SELECT p.*, c.name AS category_name
               FROM products p
               JOIN categories c ON c.id = p.category_id
               WHERE p.id = $1`,
              [pid]
            );
            if (!prod) {
              throw Object.assign(new Error(`Producto #${pid} no encontrado`), { status: 404 });
            }
            const unitPrice = Number(prod.price);
            const subtotal = unitPrice * qty;
            nominalTotal += subtotal;
            preparedItems.push({
              product_id: pid,
              product_name: prod.name,
              category_name: prod.category_name,
              quantity: qty,
              unit_price: unitPrice,
              subtotal
            });

            // Solo se descuenta stock automáticamente para botellas/latas (is_direct = 1).
            // Los tragos preparados (is_direct = 0) NO descuentan stock automático.
            if (Boolean(prod.is_direct)) {
              const recipeRows = await tx.query(
                `SELECT pr.ingredient_id, pr.quantity, i.name AS ingredient_name, i.unit
                 FROM product_recipes pr
                 JOIN ingredients i ON i.id = pr.ingredient_id
                 WHERE pr.product_id = $1`,
                [pid]
              );

              for (const r of recipeRows) {
                const ingId = Number(r.ingredient_id);
                const useQty = roundQty(Number(r.quantity) * qty);
                if (useQty <= 0) continue;
                const prev = ingredientDeductions.get(ingId);
                if (prev) {
                  prev.qty = roundQty(prev.qty + useQty);
                } else {
                  ingredientDeductions.set(ingId, {
                    id: ingId,
                    name: r.ingredient_name,
                    unit: r.unit,
                    qty: useQty
                  });
                }
              }
            }
          }

          const ticketRow = await tx.get(
            'SELECT COALESCE(MAX(ticket_number), 0) AS max_num FROM sales WHERE night_id = $1',
            [openNight.id]
          );
          const ticketNumber = Number(ticketRow.max_num) + 1;
          const chargedTotal = paymentMethod === 'cortesia' ? 0 : nominalTotal;

          const saleRes = await tx.run(
            `INSERT INTO sales (night_id, ticket_number, payment_method, total, nominal_total, note, status, user_id, user_name, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'completed', $7, $8, $9)
             RETURNING id`,
            [
              openNight.id,
              ticketNumber,
              paymentMethod,
              chargedTotal,
              nominalTotal,
              note || null,
              user.id,
              user.name,
              now
            ]
          );
          const saleId = Number(saleRes.row.id);

          for (const it of preparedItems) {
            await tx.run(
              `INSERT INTO sale_items (sale_id, product_id, product_name, category_name, quantity, unit_price, subtotal)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                saleId,
                it.product_id,
                it.product_name,
                it.category_name,
                it.quantity,
                it.unit_price,
                it.subtotal
              ]
            );
          }

          const movementType = paymentMethod === 'cortesia' ? 'courtesy' : 'sale';
          const moveReason =
            paymentMethod === 'cortesia'
              ? `Cortesía Ticket #${ticketNumber}${note ? ` (${note})` : ''}`
              : `Venta Ticket #${ticketNumber}`;

          for (const ded of ingredientDeductions.values()) {
            await tx.run(
              `INSERT INTO sale_ingredient_usage (sale_id, night_id, ingredient_id, ingredient_name, unit, quantity)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [saleId, openNight.id, ded.id, ded.name, ded.unit, ded.qty]
            );

            const ingRow = await tx.get('SELECT stock FROM ingredients WHERE id = $1', [ded.id]);
            const newStock = roundQty(Number(ingRow.stock) - ded.qty);
            await tx.run(
              'UPDATE ingredients SET stock = $1, updated_at = $2 WHERE id = $3',
              [newStock, now, ded.id]
            );

            await tx.run(
              `INSERT INTO stock_movements (night_id, ingredient_id, ingredient_name, unit, type, delta, stock_after, reason, reference_id, user_id, user_name, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
              [
                openNight.id,
                ded.id,
                ded.name,
                ded.unit,
                movementType,
                -ded.qty,
                newStock,
                moveReason,
                saleId,
                user.id,
                user.name,
                now
              ]
            );
          }

          return {
            id: saleId,
            night_id: Number(openNight.id),
            ticket_number: ticketNumber,
            payment_method: paymentMethod,
            total: chargedTotal,
            nominal_total: nominalTotal,
            items: preparedItems,
            created_at: now
          };
        });

        broadcastInternal('state_updated', { scope: 'sales', saleId: createdSale.id });
        const settings = await getSettingsMap(db);
        if (settings.auto_pause_zero_stock === '1') {
          broadcastPublic('carta_updated', { reason: 'stock' });
        }
        return sendJson(res, 201, { sale: createdSale });
      }

      // Void / Undo sale (restores exact recipe stock automatically)
      const voidMatch = pathname.match(/^\/api\/sales\/(\d+)\/void$/);
      if (method === 'POST' && voidMatch) {
        if (!requireAuth(user, res)) return;
        const saleId = Number(voidMatch[1]);
        const body = await readJsonBody(req);
        const reason = String(body.reason || '').trim().slice(0, 240);
        if (!reason) {
          return sendError(res, 400, 'Debés ingresar un motivo para anular la venta');
        }

        const now = new Date().toISOString();

        const result = await db.transaction(async (tx) => {
          const sale = await tx.get('SELECT * FROM sales WHERE id = $1', [saleId]);
          if (!sale) {
            throw Object.assign(new Error('Venta no encontrada'), { status: 404 });
          }
          if (sale.status === 'voided') {
            throw Object.assign(new Error('Esta venta ya fue anulada'), { status: 409 });
          }
          const night = await tx.get('SELECT * FROM nights WHERE id = $1', [sale.night_id]);
          if (!night || night.status !== 'open') {
            throw Object.assign(new Error('Solo se pueden anular ventas de una jornada abierta'), { status: 409 });
          }

          if (user.role !== 'admin') {
            if (Number(sale.user_id) !== user.id) {
              throw Object.assign(new Error('Solo podés anular tu propia última venta'), { status: 403 });
            }
            const lastOwn = await tx.get(
              `SELECT id FROM sales
               WHERE night_id = $1 AND user_id = $2 AND status = 'completed'
               ORDER BY id DESC LIMIT 1`,
              [sale.night_id, user.id]
            );
            if (!lastOwn || Number(lastOwn.id) !== saleId) {
              throw Object.assign(
                new Error('Como Barra solo podés deshacer tu última venta. Pedile al Admin para anular ventas anteriores.'),
                { status: 403 }
              );
            }
          }

          await tx.run(
            `UPDATE sales
             SET status = 'voided', voided_at = $1, voided_by_id = $2, voided_by_name = $3, void_reason = $4
             WHERE id = $5`,
            [now, user.id, user.name, reason, saleId]
          );

          const usageRows = await tx.query(
            'SELECT * FROM sale_ingredient_usage WHERE sale_id = $1',
            [saleId]
          );

          for (const u of usageRows) {
            const ingRow = await tx.get('SELECT stock FROM ingredients WHERE id = $1', [u.ingredient_id]);
            if (!ingRow) continue;
            const qty = roundQty(u.quantity);
            const newStock = roundQty(Number(ingRow.stock) + qty);
            await tx.run(
              'UPDATE ingredients SET stock = $1, updated_at = $2 WHERE id = $3',
              [newStock, now, u.ingredient_id]
            );
            await tx.run(
              `INSERT INTO stock_movements (night_id, ingredient_id, ingredient_name, unit, type, delta, stock_after, reason, reference_id, user_id, user_name, created_at)
               VALUES ($1, $2, $3, $4, 'sale_void', $5, $6, $7, $8, $9, $10, $11)`,
              [
                sale.night_id,
                u.ingredient_id,
                u.ingredient_name,
                u.unit,
                qty,
                newStock,
                `Anulación Ticket #${sale.ticket_number}: ${reason}`,
                saleId,
                user.id,
                user.name,
                now
              ]
            );
          }

          return { id: saleId, ticket_number: Number(sale.ticket_number) };
        });

        broadcastInternal('state_updated', { scope: 'sales', voidedSaleId: result.id });
        const settings = await getSettingsMap(db);
        if (settings.auto_pause_zero_stock === '1') {
          broadcastPublic('carta_updated', { reason: 'stock' });
        }
        return sendJson(res, 200, { ok: true, voided: result });
      }

      // =====================================================
      // ADMIN ROUTES — CATEGORIES
      // =====================================================
      if (method === 'POST' && pathname === '/api/categories') {
        if (!requireAdmin(user, res)) return;
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const color = String(body.color || '#EC4899').trim();
        const sortOrder = Number(body.sort_order ?? 10);
        if (!name) return sendError(res, 400, 'El nombre de la categoría es obligatorio');
        const ins = await db.run(
          `INSERT INTO categories (name, color, sort_order, is_active)
           VALUES ($1, $2, $3, 1) RETURNING id`,
          [name, color, sortOrder]
        );
        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'category_created' });
        return sendJson(res, 201, { id: Number(ins.row.id) });
      }

      const catMatch = pathname.match(/^\/api\/categories\/(\d+)$/);
      if (catMatch && method === 'PUT') {
        if (!requireAdmin(user, res)) return;
        const id = Number(catMatch[1]);
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        if (!name) return sendError(res, 400, 'El nombre es obligatorio');
        await db.run(
          'UPDATE categories SET name = $1, color = $2, sort_order = $3, is_active = $4 WHERE id = $5',
          [name, String(body.color || '#EC4899'), Number(body.sort_order ?? 0), body.is_active === false ? 0 : 1, id]
        );
        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'category_updated' });
        return sendJson(res, 200, { ok: true });
      }

      const catStatusMatch = pathname.match(/^\/api\/categories\/(\d+)\/status$/);
      if (catStatusMatch && (method === 'PATCH' || method === 'POST')) {
        if (!requireAdmin(user, res)) return;
        const id = Number(catStatusMatch[1]);
        const body = await readJsonBody(req);
        const existing = await db.get('SELECT * FROM categories WHERE id = $1', [id]);
        if (!existing) return sendError(res, 404, 'Categoría no encontrada');
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
        const isOut =
          body.is_out_of_stock !== undefined
            ? body.is_out_of_stock
              ? 1
              : 0
            : Number(existing.is_out_of_stock || 0);
        await db.run('UPDATE categories SET is_active = $1, is_out_of_stock = $2 WHERE id = $3', [
          isActive,
          isOut,
          id
        ]);
        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'category_status' });
        return sendJson(res, 200, { ok: true });
      }

      if (catMatch && method === 'DELETE') {
        if (!requireAdmin(user, res)) return;
        const id = Number(catMatch[1]);
        const count = await db.get('SELECT COUNT(*) AS cnt FROM products WHERE category_id = $1', [id]);
        if (Number(count.cnt) > 0) {
          return sendError(res, 409, 'No se puede eliminar una categoría que tiene productos asignados');
        }
        await db.run('DELETE FROM categories WHERE id = $1', [id]);
        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'category_deleted' });
        return sendJson(res, 200, { ok: true });
      }

      // =====================================================
      // ADMIN ROUTES — PRODUCTS & RECIPES
      // =====================================================
      if (method === 'POST' && pathname === '/api/products') {
        if (!requireAdmin(user, res)) return;
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const categoryId = Number(body.category_id);
        const price = Number(body.price);
        const isDirect = body.is_direct ? 1 : 0;
        const sortOrder = Number(body.sort_order ?? 10);
        const recipe = Array.isArray(body.recipe) ? body.recipe : [];

        if (!name) return sendError(res, 400, 'El nombre del producto es obligatorio');
        if (!categoryId) return sendError(res, 400, 'Seleccioná una categoría');
        if (!Number.isFinite(price) || price < 0) return sendError(res, 400, 'Precio inválido');

        const now = new Date().toISOString();
        const productId = await db.transaction(async (tx) => {
          const ins = await tx.run(
            `INSERT INTO products (category_id, name, price, is_direct, is_active, is_out_of_stock, sort_order, updated_at)
             VALUES ($1, $2, $3, $4, 1, 0, $5, $6) RETURNING id`,
            [categoryId, name, price, isDirect, sortOrder, now]
          );
          const pid = Number(ins.row.id);
          for (const r of recipe) {
            const ingId = Number(r.ingredient_id);
            const qty = roundQty(r.quantity);
            if (ingId > 0 && qty > 0) {
              await tx.run(
                'INSERT INTO product_recipes (product_id, ingredient_id, quantity) VALUES ($1, $2, $3)',
                [pid, ingId, qty]
              );
            }
          }
          return pid;
        });

        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'product_created' });
        return sendJson(res, 201, { id: productId });
      }

      const prodMatch = pathname.match(/^\/api\/products\/(\d+)$/);
      if (prodMatch && method === 'PUT') {
        if (!requireAdmin(user, res)) return;
        const id = Number(prodMatch[1]);
        const body = await readJsonBody(req);
        const existing = await db.get('SELECT * FROM products WHERE id = $1', [id]);
        if (!existing) return sendError(res, 404, 'Producto no encontrado');

        const name = String(body.name ?? existing.name).trim();
        const categoryId = Number(body.category_id ?? existing.category_id);
        const price = Number(body.price ?? existing.price);
        const isDirect = body.is_direct !== undefined ? (body.is_direct ? 1 : 0) : Number(existing.is_direct);
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
        const isOut = body.is_out_of_stock !== undefined ? (body.is_out_of_stock ? 1 : 0) : Number(existing.is_out_of_stock);
        const sortOrder = Number(body.sort_order ?? existing.sort_order);
        const now = new Date().toISOString();

        if (!name) return sendError(res, 400, 'Nombre obligatorio');
        if (!Number.isFinite(price) || price < 0) return sendError(res, 400, 'Precio inválido');

        await db.transaction(async (tx) => {
          await tx.run(
            `UPDATE products
             SET category_id = $1, name = $2, price = $3, is_direct = $4, is_active = $5, is_out_of_stock = $6, sort_order = $7, updated_at = $8
             WHERE id = $9`,
            [categoryId, name, price, isDirect, isActive, isOut, sortOrder, now, id]
          );

          if (Array.isArray(body.recipe)) {
            await tx.run('DELETE FROM product_recipes WHERE product_id = $1', [id]);
            const seen = new Set();
            for (const r of body.recipe) {
              const ingId = Number(r.ingredient_id);
              const qty = roundQty(r.quantity);
              if (ingId > 0 && qty > 0 && !seen.has(ingId)) {
                seen.add(ingId);
                await tx.run(
                  'INSERT INTO product_recipes (product_id, ingredient_id, quantity) VALUES ($1, $2, $3)',
                  [id, ingId, qty]
                );
              }
            }
          }
        });

        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'product_updated' });
        return sendJson(res, 200, { ok: true });
      }

      const prodStatusMatch = pathname.match(/^\/api\/products\/(\d+)\/status$/);
      if (prodStatusMatch && (method === 'PATCH' || method === 'POST')) {
        if (!requireAdmin(user, res)) return;
        const id = Number(prodStatusMatch[1]);
        const body = await readJsonBody(req);
        const existing = await db.get('SELECT * FROM products WHERE id = $1', [id]);
        if (!existing) return sendError(res, 404, 'Producto no encontrado');

        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
        const isOut = body.is_out_of_stock !== undefined ? (body.is_out_of_stock ? 1 : 0) : Number(existing.is_out_of_stock);
        const now = new Date().toISOString();

        await db.run(
          'UPDATE products SET is_active = $1, is_out_of_stock = $2, updated_at = $3 WHERE id = $4',
          [isActive, isOut, now, id]
        );
        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'product_status' });
        return sendJson(res, 200, { ok: true });
      }

      if (prodMatch && method === 'DELETE') {
        if (!requireAdmin(user, res)) return;
        const id = Number(prodMatch[1]);
        const soldCount = await db.get('SELECT COUNT(*) AS cnt FROM sale_items WHERE product_id = $1', [id]);
        if (Number(soldCount.cnt) > 0) {
          // Soft-pause to preserve sales history
          await db.run('UPDATE products SET is_active = 0, updated_at = $1 WHERE id = $2', [
            new Date().toISOString(),
            id
          ]);
        } else {
          await db.run('DELETE FROM products WHERE id = $1', [id]);
        }
        broadcastInternal('state_updated', { scope: 'catalog' });
        broadcastPublic('carta_updated', { reason: 'product_deleted' });
        return sendJson(res, 200, { ok: true });
      }

      // =====================================================
      // ADMIN ROUTES — INGREDIENTS & STOCK
      // =====================================================
      if (method === 'POST' && pathname === '/api/ingredients') {
        if (!requireAdmin(user, res)) return;
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const unit = body.unit === 'ml' ? 'ml' : 'unidad';
        const stock = roundQty(body.stock ?? 0);
        const minStock = roundQty(body.min_stock ?? 0);
        const packSize = Number(body.pack_size || 1);
        const packLabel = String(body.pack_label || unit).trim();
        if (!name) return sendError(res, 400, 'El nombre del insumo es obligatorio');
        const now = new Date().toISOString();

        const id = await db.transaction(async (tx) => {
          const ins = await tx.run(
            `INSERT INTO ingredients (name, unit, stock, min_stock, pack_size, pack_label, is_active, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, 1, $7) RETURNING id`,
            [name, unit, stock, minStock, packSize > 0 ? packSize : 1, packLabel, now]
          );
          const ingId = Number(ins.row.id);
          if (stock > 0) {
            const openNight = await tx.get("SELECT id FROM nights WHERE status = 'open' ORDER BY id DESC LIMIT 1");
            await tx.run(
              `INSERT INTO stock_movements (night_id, ingredient_id, ingredient_name, unit, type, delta, stock_after, reason, user_id, user_name, created_at)
               VALUES ($1, $2, $3, $4, 'restock', $5, $6, 'Stock inicial', $7, $8, $9)`,
              [openNight ? openNight.id : null, ingId, name, unit, stock, stock, user.id, user.name, now]
            );
          }
          return ingId;
        });

        broadcastInternal('state_updated', { scope: 'stock' });
        return sendJson(res, 201, { id });
      }

      const ingMatch = pathname.match(/^\/api\/ingredients\/(\d+)$/);
      if (ingMatch && method === 'PUT') {
        if (!requireAdmin(user, res)) return;
        const id = Number(ingMatch[1]);
        const body = await readJsonBody(req);
        const existing = await db.get('SELECT * FROM ingredients WHERE id = $1', [id]);
        if (!existing) return sendError(res, 404, 'Insumo no encontrado');

        const name = String(body.name ?? existing.name).trim();
        const unit = body.unit === 'ml' ? 'ml' : body.unit === 'unidad' ? 'unidad' : existing.unit;
        const minStock = roundQty(body.min_stock ?? existing.min_stock);
        const packSize = Number(body.pack_size ?? existing.pack_size) || 1;
        const packLabel = String(body.pack_label ?? existing.pack_label).trim();
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
        const now = new Date().toISOString();

        await db.run(
          `UPDATE ingredients
           SET name = $1, unit = $2, min_stock = $3, pack_size = $4, pack_label = $5, is_active = $6, updated_at = $7
           WHERE id = $8`,
          [name, unit, minStock, packSize, packLabel, isActive, now, id]
        );
        broadcastInternal('state_updated', { scope: 'stock' });
        return sendJson(res, 200, { ok: true });
      }

      const restockMatch = pathname.match(/^\/api\/ingredients\/(\d+)\/restock$/);
      if (restockMatch && method === 'POST') {
        if (!requireAdmin(user, res)) return;
        const id = Number(restockMatch[1]);
        const body = await readJsonBody(req);
        const qty = roundQty(body.quantity);
        const reason = String(body.reason || 'Reposición de stock').trim().slice(0, 240);
        if (!Number.isFinite(qty) || qty <= 0) {
          return sendError(res, 400, 'Ingresá una cantidad mayor a 0');
        }
        const now = new Date().toISOString();

        const newStock = await db.transaction(async (tx) => {
          const ing = await tx.get('SELECT * FROM ingredients WHERE id = $1', [id]);
          if (!ing) throw Object.assign(new Error('Insumo no encontrado'), { status: 404 });
          const updated = roundQty(Number(ing.stock) + qty);
          await tx.run('UPDATE ingredients SET stock = $1, updated_at = $2 WHERE id = $3', [updated, now, id]);
          const openNight = await tx.get("SELECT id FROM nights WHERE status = 'open' ORDER BY id DESC LIMIT 1");
          await tx.run(
            `INSERT INTO stock_movements (night_id, ingredient_id, ingredient_name, unit, type, delta, stock_after, reason, user_id, user_name, created_at)
             VALUES ($1, $2, $3, $4, 'restock', $5, $6, $7, $8, $9, $10)`,
            [openNight ? openNight.id : null, id, ing.name, ing.unit, qty, updated, reason, user.id, user.name, now]
          );
          return updated;
        });

        broadcastInternal('state_updated', { scope: 'stock' });
        broadcastPublic('carta_updated', { reason: 'restock' });
        return sendJson(res, 200, { ok: true, stock: newStock });
      }

      const lossMatch = pathname.match(/^\/api\/ingredients\/(\d+)\/loss$/);
      if (lossMatch && method === 'POST') {
        if (!requireAdmin(user, res)) return;
        const id = Number(lossMatch[1]);
        const body = await readJsonBody(req);
        const type = String(body.type || 'waste');
        if (!['waste', 'breakage', 'courtesy'].includes(type)) {
          return sendError(res, 400, 'Tipo de egreso inválido (waste, breakage o courtesy)');
        }
        const qty = roundQty(body.quantity);
        const reason = String(body.reason || '').trim().slice(0, 240);
        if (!Number.isFinite(qty) || qty <= 0) {
          return sendError(res, 400, 'Ingresá una cantidad mayor a 0');
        }
        if (!reason) {
          return sendError(res, 400, 'El motivo es obligatorio para registrar mermas, roturas o cortesías');
        }
        const now = new Date().toISOString();

        const newStock = await db.transaction(async (tx) => {
          const ing = await tx.get('SELECT * FROM ingredients WHERE id = $1', [id]);
          if (!ing) throw Object.assign(new Error('Insumo no encontrado'), { status: 404 });
          const updated = roundQty(Number(ing.stock) - qty);
          await tx.run('UPDATE ingredients SET stock = $1, updated_at = $2 WHERE id = $3', [updated, now, id]);
          const openNight = await tx.get("SELECT id FROM nights WHERE status = 'open' ORDER BY id DESC LIMIT 1");
          await tx.run(
            `INSERT INTO stock_movements (night_id, ingredient_id, ingredient_name, unit, type, delta, stock_after, reason, user_id, user_name, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [openNight ? openNight.id : null, id, ing.name, ing.unit, type, -qty, updated, reason, user.id, user.name, now]
          );
          return updated;
        });

        broadcastInternal('state_updated', { scope: 'stock' });
        broadcastPublic('carta_updated', { reason: 'loss' });
        return sendJson(res, 200, { ok: true, stock: newStock });
      }

      if (method === 'GET' && pathname === '/api/stock/movements') {
        if (!requireAdmin(user, res)) return;
        const limit = Math.min(200, Math.max(10, Number(url.searchParams.get('limit') || 80)));
        const ingId = Number(url.searchParams.get('ingredient_id') || 0);
        const type = url.searchParams.get('type') || '';

        const conditions = [];
        const params = [];
        if (ingId > 0) {
          params.push(ingId);
          conditions.push(`ingredient_id = $${params.length}`);
        }
        if (type) {
          params.push(type);
          conditions.push(`type = $${params.length}`);
        }
        params.push(limit);
        const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = await db.query(
          `SELECT * FROM stock_movements ${where} ORDER BY id DESC LIMIT $${params.length}`,
          params
        );
        return sendJson(res, 200, { movements: rows });
      }

      // =====================================================
      // ADMIN ROUTES — JORNADAS NOCTURNAS & CIERRE DE CAJA
      // =====================================================
      if (method === 'GET' && pathname === '/api/nights') {
        if (!requireAdmin(user, res)) return;
        const rows = await db.query(
          `SELECT n.*,
             COALESCE((SELECT COUNT(*) FROM sales s WHERE s.night_id = n.id AND s.status = 'completed'), 0) AS completed_tickets,
             COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.night_id = n.id AND s.status = 'completed'), 0) AS revenue
           FROM nights n
           ORDER BY CASE WHEN n.status = 'open' THEN 0 ELSE 1 END, n.id DESC
           LIMIT 60`
        );
        return sendJson(res, 200, {
          nights: rows.map((n) => ({
            id: Number(n.id),
            name: n.name,
            status: n.status,
            opened_at: n.opened_at,
            opened_by_name: n.opened_by_name,
            opening_cash: Number(n.opening_cash || 0),
            closed_at: n.closed_at,
            closed_by_name: n.closed_by_name,
            completed_tickets: Number(n.completed_tickets || 0),
            revenue: Number(n.revenue || 0)
          }))
        });
      }

      if (method === 'POST' && pathname === '/api/nights/open') {
        if (!requireAdmin(user, res)) return;
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const openingCash = Number(body.opening_cash || 0);
        if (!name) return sendError(res, 400, 'Ingresá un nombre para la jornada (ej: Noche Sábado 20/12)');
        if (!Number.isFinite(openingCash) || openingCash < 0) {
          return sendError(res, 400, 'Caja inicial inválida');
        }
        const now = new Date().toISOString();

        const nightId = await db.transaction(async (tx) => {
          const existing = await tx.get("SELECT id, name FROM nights WHERE status = 'open' LIMIT 1");
          if (existing) {
            throw Object.assign(
              new Error(`Ya hay una jornada abierta ("${existing.name}"). Cerrala antes de abrir una nueva.`),
              { status: 409 }
            );
          }
          const ins = await tx.run(
            `INSERT INTO nights (name, status, opened_at, opened_by_id, opened_by_name, opening_cash)
             VALUES ($1, 'open', $2, $3, $4, $5) RETURNING id`,
            [name, now, user.id, user.name, openingCash]
          );
          return Number(ins.row.id);
        });

        broadcastInternal('state_updated', { scope: 'night', nightId });
        const summary = await getNightSummary(db, nightId);
        return sendJson(res, 201, { summary });
      }

      const nightSummaryMatch = pathname.match(/^\/api\/nights\/(\d+)\/summary$/);
      if (method === 'GET' && nightSummaryMatch) {
        if (!requireAdmin(user, res)) return;
        const summary = await getNightSummary(db, Number(nightSummaryMatch[1]));
        if (!summary) return sendError(res, 404, 'Jornada no encontrada');
        return sendJson(res, 200, { summary });
      }

      const nightCountMatch = pathname.match(/^\/api\/nights\/(\d+)\/physical-count$/);
      if (method === 'POST' && nightCountMatch) {
        if (!requireAdmin(user, res)) return;
        const nightId = Number(nightCountMatch[1]);
        const body = await readJsonBody(req);
        const counts = Array.isArray(body.counts) ? body.counts : [];
        const now = new Date().toISOString();

        await db.transaction(async (tx) => {
          const night = await tx.get('SELECT * FROM nights WHERE id = $1', [nightId]);
          if (!night) throw Object.assign(new Error('Jornada no encontrada'), { status: 404 });

          for (const c of counts) {
            const ingId = Number(c.ingredient_id);
            if (!ingId) continue;
            if (c.physical_stock === null || c.physical_stock === '' || c.physical_stock === undefined) {
              await tx.run(
                'DELETE FROM night_stock_counts WHERE night_id = $1 AND ingredient_id = $2',
                [nightId, ingId]
              );
              continue;
            }
            const physical = roundQty(c.physical_stock);
            if (!Number.isFinite(physical) || physical < 0) continue;

            const ing = await tx.get('SELECT * FROM ingredients WHERE id = $1', [ingId]);
            if (!ing) continue;

            const existing = await tx.get(
              'SELECT * FROM night_stock_counts WHERE night_id = $1 AND ingredient_id = $2',
              [nightId, ingId]
            );
            const expected = existing && night.status === 'closed'
              ? roundQty(existing.expected_stock)
              : roundQty(ing.stock);
            const diff = roundQty(physical - expected);

            if (existing) {
              await tx.run(
                `UPDATE night_stock_counts
                 SET expected_stock = $1, physical_stock = $2, difference = $3, counted_by_name = $4, counted_at = $5
                 WHERE id = $6`,
                [expected, physical, diff, user.name, now, existing.id]
              );
            } else {
              await tx.run(
                `INSERT INTO night_stock_counts (night_id, ingredient_id, ingredient_name, unit, expected_stock, physical_stock, difference, counted_by_name, counted_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                [nightId, ingId, ing.name, ing.unit, expected, physical, diff, user.name, now]
              );
            }
          }
        });

        broadcastInternal('state_updated', { scope: 'night', nightId });
        const summary = await getNightSummary(db, nightId);
        return sendJson(res, 200, { summary });
      }

      const nightCloseMatch = pathname.match(/^\/api\/nights\/(\d+)\/close$/);
      if (method === 'POST' && nightCloseMatch) {
        if (!requireAdmin(user, res)) return;
        const nightId = Number(nightCloseMatch[1]);
        const body = await readJsonBody(req);
        const notes = String(body.closing_notes || '').trim().slice(0, 500);
        const applyPhysical = Boolean(body.apply_physical_count);
        const now = new Date().toISOString();

        await db.transaction(async (tx) => {
          const night = await tx.get('SELECT * FROM nights WHERE id = $1', [nightId]);
          if (!night) throw Object.assign(new Error('Jornada no encontrada'), { status: 404 });
          if (night.status === 'closed') {
            throw Object.assign(new Error('Esta jornada ya está cerrada'), { status: 409 });
          }

          if (applyPhysical) {
            const counts = await tx.query(
              'SELECT * FROM night_stock_counts WHERE night_id = $1',
              [nightId]
            );
            for (const c of counts) {
              const ing = await tx.get('SELECT * FROM ingredients WHERE id = $1', [c.ingredient_id]);
              if (!ing) continue;
              const expectedNow = roundQty(ing.stock);
              const physical = roundQty(c.physical_stock);
              const diff = roundQty(physical - expectedNow);
              await tx.run(
                'UPDATE night_stock_counts SET expected_stock = $1, difference = $2 WHERE id = $3',
                [expectedNow, diff, c.id]
              );
              if (diff !== 0) {
                await tx.run(
                  'UPDATE ingredients SET stock = $1, updated_at = $2 WHERE id = $3',
                  [physical, now, ing.id]
                );
                await tx.run(
                  `INSERT INTO stock_movements (night_id, ingredient_id, ingredient_name, unit, type, delta, stock_after, reason, user_id, user_name, created_at)
                   VALUES ($1, $2, $3, $4, 'audit_adjustment', $5, $6, $7, $8, $9, $10)`,
                  [
                    nightId,
                    ing.id,
                    ing.name,
                    ing.unit,
                    diff,
                    physical,
                    `Ajuste por conteo físico de cierre (${night.name})`,
                    user.id,
                    user.name,
                    now
                  ]
                );
              }
            }
          }

          await tx.run(
            `UPDATE nights
             SET status = 'closed', closed_at = $1, closed_by_id = $2, closed_by_name = $3, closing_notes = $4, applied_physical_count = $5
             WHERE id = $6`,
            [now, user.id, user.name, notes || null, applyPhysical ? 1 : 0, nightId]
          );
        });

        broadcastInternal('state_updated', { scope: 'night', nightId });
        const summary = await getNightSummary(db, nightId);
        return sendJson(res, 200, { summary });
      }

      const nightCsvMatch = pathname.match(/^\/api\/nights\/(\d+)\/export\.csv$/);
      if (method === 'GET' && nightCsvMatch) {
        if (!requireAdmin(user, res)) return;
        const summary = await getNightSummary(db, Number(nightCsvMatch[1]));
        if (!summary) return sendError(res, 404, 'Jornada no encontrada');
        const settings = await getSettingsMap(db);
        const csv = buildNightCsv(summary, settings.venue_name || 'LA MANSION 247');
        const safeName = summary.night.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="cierre_${safeName}.csv"`,
          'Cache-Control': 'no-store'
        });
        return res.end(csv);
      }

      // =====================================================
      // ADMIN ROUTES — SETTINGS & USERS
      // =====================================================
      if (method === 'PUT' && pathname === '/api/settings') {
        if (!requireAdmin(user, res)) return;
        const body = await readJsonBody(req);
        const updates = {};
        if (body.venue_name !== undefined) {
          const vn = String(body.venue_name).trim();
          if (vn) updates.venue_name = vn;
        }
        if (body.public_out_of_stock_mode !== undefined) {
          updates.public_out_of_stock_mode = body.public_out_of_stock_mode === 'hide' ? 'hide' : 'badge';
        }
        if (body.auto_pause_zero_stock !== undefined) {
          updates.auto_pause_zero_stock = body.auto_pause_zero_stock ? '1' : '0';
        }
        if (body.public_base_url !== undefined) {
          updates.public_base_url = String(body.public_base_url || '').trim().replace(/\/+$/, '');
        }
        const textSettingKeys = [
          'contact_whatsapp',
          'contact_instagram',
          'contact_address',
          'contact_hours',
          'contact_email',
          'contact_mp_alias',
          'contact_note'
        ];
        for (const key of textSettingKeys) {
          if (body[key] !== undefined) {
            updates[key] = String(body[key] || '').trim().slice(0, 300);
          }
        }
        if (body.mp_qr_image !== undefined) {
          const img = String(body.mp_qr_image || '').trim();
          if (img === '' || img.startsWith('data:image/')) {
            updates.mp_qr_image = img;
          }
        }

        for (const [k, v] of Object.entries(updates)) {
          const existing = await db.get('SELECT key FROM settings WHERE key = $1', [k]);
          if (existing) {
            await db.run('UPDATE settings SET value = $1 WHERE key = $2', [v, k]);
          } else {
            await db.run('INSERT INTO settings (key, value) VALUES ($1, $2)', [k, v]);
          }
        }
        broadcastInternal('state_updated', { scope: 'settings' });
        broadcastPublic('carta_updated', { reason: 'settings' });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/api/users') {
        if (!requireAdmin(user, res)) return;
        const rows = await db.query(
          'SELECT id, username, name, role, is_active, created_at, (pin_hash IS NOT NULL) AS has_pin FROM users ORDER BY id ASC'
        );
        return sendJson(res, 200, {
          users: rows.map((u) => ({
            id: Number(u.id),
            username: u.username,
            name: u.name,
            role: u.role,
            is_active: Boolean(u.is_active),
            has_pin: Boolean(u.has_pin),
            created_at: u.created_at
          }))
        });
      }

      if (method === 'POST' && pathname === '/api/users') {
        if (!requireAdmin(user, res)) return;
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim().toLowerCase();
        const name = String(body.name || '').trim();
        const role = body.role === 'admin' ? 'admin' : 'barra';
        const password = String(body.password || '');
        const pin = String(body.pin || '').trim();

        if (!username || !name || !password) {
          return sendError(res, 400, 'Usuario, nombre y contraseña son obligatorios');
        }
        const exists = await db.get('SELECT id FROM users WHERE LOWER(username) = $1', [username]);
        if (exists) return sendError(res, 409, 'Ese nombre de usuario ya existe');

        const ins = await db.run(
          `INSERT INTO users (username, name, role, password_hash, pin_hash, is_active, created_at)
           VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
          [username, name, role, hashSecret(password), pin ? hashSecret(pin) : null, new Date().toISOString()]
        );
        broadcastInternal('state_updated', { scope: 'users' });
        return sendJson(res, 201, { id: Number(ins.row.id) });
      }

      const userMatch = pathname.match(/^\/api\/users\/(\d+)$/);
      if (method === 'PUT' && userMatch) {
        if (!requireAdmin(user, res)) return;
        const id = Number(userMatch[1]);
        const body = await readJsonBody(req);
        const existing = await db.get('SELECT * FROM users WHERE id = $1', [id]);
        if (!existing) return sendError(res, 404, 'Usuario no encontrado');

        const name = String(body.name ?? existing.name).trim();
        const role = body.role === 'admin' ? 'admin' : body.role === 'barra' ? 'barra' : existing.role;
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
        if (id === user.id && (!isActive || role !== 'admin')) {
          return sendError(res, 400, 'No podés desactivar ni quitar rol Admin a tu propio usuario activo');
        }

        const passwordHash = body.password ? hashSecret(String(body.password)) : existing.password_hash;
        const pinHash =
          body.pin !== undefined
            ? String(body.pin).trim()
              ? hashSecret(String(body.pin).trim())
              : null
            : existing.pin_hash;

        await db.run(
          'UPDATE users SET name = $1, role = $2, is_active = $3, password_hash = $4, pin_hash = $5 WHERE id = $6',
          [name, role, isActive, passwordHash, pinHash, id]
        );
        broadcastInternal('state_updated', { scope: 'users' });
        return sendJson(res, 200, { ok: true });
      }

      return sendError(res, 404, 'Ruta no encontrada');
    } catch (err) {
      const status = Number(err.status || 500);
      if (status >= 500) {
        console.error('[ERROR]', req.method, req.url, err);
      }
      if (!res.headersSent) {
        sendError(res, status, err.message || 'Error interno del servidor');
      }
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`==================================================`);
    console.log(`  LA MANSION 247 — Sistema de Barra & Carta QR`);
    console.log(`  URL Interna (POS/Admin): http://localhost:${PORT}/`);
    console.log(`  Carta Pública (QR):      http://localhost:${PORT}/carta`);
    console.log(`  Base de datos:           ${db.engine} (${db.location})`);
    console.log(`==================================================`);
  });

  process.on('SIGTERM', async () => {
    server.close();
    await db.close();
    process.exit(0);
  });
}

start().catch((err) => {
  console.error('Error fatal al iniciar servidor:', err);
  process.exit(1);
});
