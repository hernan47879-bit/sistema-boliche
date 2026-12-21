(function (global) {
  'use strict';

  const STORAGE_KEY = 'mansion247_local_db_v1';
  const ROLE_KEY = 'mansion247_operator_role';
  const isFileMode =
    Boolean(global.location) &&
    (global.location.protocol === 'file:' || /\.github\.io$/i.test(global.location.hostname));

  const arsFormatter = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
  const numFormatter = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });

  function roundQty(n) {
    return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
  }

  function formatMoney(amount) {
    return '$' + arsFormatter.format(Math.round(Number(amount || 0)));
  }

  function formatQty(qty, unit) {
    const n = Number(qty || 0);
    if (unit === 'ml') {
      const base = `${numFormatter.format(n)} ml`;
      if (Math.abs(n) >= 1000) return `${base} (${numFormatter.format(n / 1000)} L)`;
      return base;
    }
    return `${numFormatter.format(n)} u`;
  }

  function formatQtyShort(qty, unit) {
    const n = Number(qty || 0);
    if (unit === 'ml') {
      if (Math.abs(n) >= 1000) return `${numFormatter.format(n / 1000)} L`;
      return `${numFormatter.format(n)} ml`;
    }
    return `${numFormatter.format(n)} u`;
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('es-AR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
    } catch {
      return iso;
    }
  }

  function formatTime(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
    } catch {
      return iso;
    }
  }

  function suggestNightName() {
    const now = new Date();
    const days = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    return `Noche ${days[now.getDay()]} ${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getOperatorRole() {
    try {
      return localStorage.getItem(ROLE_KEY) === 'barra' ? 'barra' : 'admin';
    } catch {
      return 'admin';
    }
  }

  function setOperatorRole(role) {
    try {
      localStorage.setItem(ROLE_KEY, role === 'barra' ? 'barra' : 'admin');
    } catch {}
  }

  function getCartaHref() {
    return isFileMode ? 'carta.html' : '/carta';
  }

  // =========================================================
  // LOCAL STORAGE FALLBACK ENGINE (para abrir directo con doble clic file://)
  // =========================================================
  function createSeedState() {
    const now = new Date().toISOString();
    return {
      schemaVersion: 2,
      nextId: 100,
      settings: {
        venue_name: 'LA MANSION 247',
        public_out_of_stock_mode: 'badge',
        auto_pause_zero_stock: false,
        public_base_url: '',
        contact_whatsapp: '',
        contact_instagram: '',
        contact_address: '',
        contact_hours: '',
        contact_email: '',
        contact_mp_alias: '',
        contact_note: '',
        mp_qr_image: ''
      },
      categories: [
        { id: 1, name: 'Botellas y Latas', color: '#FFFFFF', sort_order: 1, is_active: true, is_out_of_stock: false },
        { id: 2, name: 'Tragos', color: '#B91C3C', sort_order: 2, is_active: true, is_out_of_stock: false }
      ],
      ingredients: [
        { id: 1, name: 'Lata Cerveza Andes IPA', unit: 'unidad', stock: 120, min_stock: 24, pack_size: 24, pack_label: 'pack x24', is_active: true, updated_at: now },
        { id: 2, name: 'Lata Cerveza Imperial Golden', unit: 'unidad', stock: 120, min_stock: 24, pack_size: 24, pack_label: 'pack x24', is_active: true, updated_at: now },
        { id: 3, name: 'Botella Agua', unit: 'unidad', stock: 100, min_stock: 20, pack_size: 12, pack_label: 'pack x12', is_active: true, updated_at: now }
      ],
      products: [
        { id: 1, category_id: 1, name: 'Cerveza Andes IPA', price: 10000, is_direct: true, is_active: true, is_out_of_stock: false, sort_order: 1, updated_at: now, recipe: [{ ingredient_id: 1, quantity: 1 }] },
        { id: 2, category_id: 1, name: 'Cerveza Imperial Golden', price: 10000, is_direct: true, is_active: true, is_out_of_stock: false, sort_order: 2, updated_at: now, recipe: [{ ingredient_id: 2, quantity: 1 }] },
        { id: 3, category_id: 1, name: 'Agua', price: 7000, is_direct: true, is_active: true, is_out_of_stock: false, sort_order: 3, updated_at: now, recipe: [{ ingredient_id: 3, quantity: 1 }] },
        { id: 4, category_id: 2, name: 'Jagger c/ Speed (vaso)', price: 18000, is_direct: false, is_active: true, is_out_of_stock: false, sort_order: 4, updated_at: now, recipe: [] },
        { id: 5, category_id: 2, name: 'Fernet c/ Coca (vaso)', price: 15000, is_direct: false, is_active: true, is_out_of_stock: false, sort_order: 5, updated_at: now, recipe: [] },
        { id: 6, category_id: 2, name: 'Red Label c/ Coca', price: 18000, is_direct: false, is_active: true, is_out_of_stock: false, sort_order: 6, updated_at: now, recipe: [] },
        { id: 7, category_id: 2, name: 'Smirnoff c/ Speed', price: 15000, is_direct: false, is_active: true, is_out_of_stock: false, sort_order: 7, updated_at: now, recipe: [] }
      ],
      nights: [],
      sales: [],
      movements: [],
      physicalCounts: []
    };
  }

  function loadLocalDb() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        let changed = false;

        // Migración v2: 2 secciones (Botellas y Latas + Tragos) y solo Botellas/Latas descuentan stock automático
        if (!parsed.schemaVersion || parsed.schemaVersion < 2) {
          const cats = parsed.categories || [];
          let bottlesCat = cats.find((c) => /botellas|cervezas/i.test(c.name));
          const sinAlcCat = cats.find((c) => /sin alcohol/i.test(c.name));
          const tragosCat = cats.find((c) => /tragos/i.test(c.name));

          if (bottlesCat) {
            bottlesCat.name = 'Botellas y Latas';
            bottlesCat.color = '#FFFFFF';
            bottlesCat.sort_order = 1;
            bottlesCat.is_out_of_stock = Boolean(bottlesCat.is_out_of_stock);
          }
          if (sinAlcCat && bottlesCat && sinAlcCat.id !== bottlesCat.id) {
            for (const p of parsed.products || []) {
              if (p.category_id === sinAlcCat.id) p.category_id = bottlesCat.id;
            }
            parsed.categories = cats.filter((c) => c.id !== sinAlcCat.id);
          }
          if (tragosCat) {
            tragosCat.color = '#B91C3C';
            tragosCat.sort_order = 2;
            tragosCat.is_out_of_stock = Boolean(tragosCat.is_out_of_stock);
          }
          for (const p of parsed.products || []) {
            if (tragosCat && p.category_id === tragosCat.id) {
              p.is_direct = false;
              p.recipe = [];
            }
          }
          // Limpiar insumos de tragos preparados del seed anterior (ids 4..10)
          const oldDrinkIngIds = new Set([4, 5, 6, 7, 8, 9, 10]);
          const usedIds = new Set(
            (parsed.products || []).flatMap((p) => (p.recipe || []).map((r) => r.ingredient_id))
          );
          parsed.ingredients = (parsed.ingredients || []).filter(
            (i) => !oldDrinkIngIds.has(i.id) || usedIds.has(i.id)
          );
          parsed.schemaVersion = 2;
          changed = true;
        }

        for (const c of parsed.categories || []) {
          if (c.is_out_of_stock === undefined) {
            c.is_out_of_stock = false;
            changed = true;
          }
        }
        if (changed) saveLocalDb(parsed);
        return parsed;
      }
    } catch {}
    const seeded = createSeedState();
    saveLocalDb(seeded);
    return seeded;
  }

  function saveLocalDb(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {}
  }

  function localOperator() {
    const role = getOperatorRole();
    return {
      id: role === 'admin' ? 1 : 2,
      username: role,
      name: role === 'admin' ? 'Admin / Dueño' : 'Barra 1',
      role
    };
  }

  function enrichLocalCatalog(db) {
    const catMap = new Map(db.categories.map((c) => [c.id, c]));
    const ingMap = new Map(db.ingredients.map((i) => [i.id, i]));
    const ingredients = db.ingredients.map((i) => ({
      ...i,
      stock: roundQty(i.stock),
      min_stock: roundQty(i.min_stock),
      low_stock: i.is_active && Number(i.stock) <= Number(i.min_stock)
    }));
    const products = db.products.map((p) => {
      const cat = catMap.get(p.category_id);
      const recipe = (p.recipe || [])
        .map((r) => {
          const ing = ingMap.get(r.ingredient_id);
          return ing
            ? { ingredient_id: ing.id, ingredient_name: ing.name, unit: ing.unit, quantity: Number(r.quantity) }
            : null;
        })
        .filter(Boolean);
      let maxServings = null;
      if (p.is_direct) {
        for (const r of recipe) {
          const ing = ingMap.get(r.ingredient_id);
          if (!ing || r.quantity <= 0) continue;
          const pos = Math.floor(Math.max(0, Number(ing.stock)) / r.quantity);
          if (maxServings === null || pos < maxServings) maxServings = pos;
        }
      }
      return {
        ...p,
        category_name: cat ? cat.name : 'Sin categoría',
        category_color: cat ? cat.color : '#EC4899',
        recipe,
        max_servings: maxServings
      };
    });
    return { categories: db.categories, ingredients, products };
  }

  function buildLocalNightSummary(db, nightId) {
    const night = db.nights.find((n) => n.id === nightId);
    if (!night) return null;
    const nightSales = db.sales.filter((s) => s.night_id === nightId).sort((a, b) => b.id - a.id);
    const payments = {
      efectivo: { count: 0, total: 0 },
      mercadopago: { count: 0, total: 0 },
      cortesia: { count: 0, total: 0, nominal_total: 0 }
    };
    let completedCount = 0;
    let voidedCount = 0;
    let voidedAmount = 0;
    let revenue = 0;
    const prodMap = new Map();
    const consMap = new Map();

    for (const s of nightSales) {
      if (s.status === 'voided') {
        voidedCount++;
        voidedAmount += Number(s.nominal_total || 0);
        continue;
      }
      completedCount++;
      if (s.payment_method === 'cortesia') {
        payments.cortesia.count++;
        payments.cortesia.nominal_total += Number(s.nominal_total || 0);
      } else if (payments[s.payment_method]) {
        payments[s.payment_method].count++;
        payments[s.payment_method].total += Number(s.total || 0);
        revenue += Number(s.total || 0);
      }
      for (const it of s.items || []) {
        if (!prodMap.has(it.product_name)) {
          prodMap.set(it.product_name, {
            product_name: it.product_name,
            category_name: it.category_name,
            quantity: 0,
            paid_quantity: 0,
            courtesy_quantity: 0,
            revenue: 0
          });
        }
        const pe = prodMap.get(it.product_name);
        pe.quantity += it.quantity;
        if (s.payment_method === 'cortesia') pe.courtesy_quantity += it.quantity;
        else {
          pe.paid_quantity += it.quantity;
          pe.revenue += it.subtotal;
        }
      }
      for (const u of s.usage || []) {
        if (!consMap.has(u.ingredient_id)) {
          consMap.set(u.ingredient_id, {
            ingredient_id: u.ingredient_id,
            ingredient_name: u.ingredient_name,
            unit: u.unit,
            sales_used: 0,
            losses_used: 0,
            total_used: 0
          });
        }
        const ce = consMap.get(u.ingredient_id);
        ce.sales_used = roundQty(ce.sales_used + u.quantity);
        ce.total_used = roundQty(ce.sales_used + ce.losses_used);
      }
    }

    for (const m of db.movements) {
      if (m.night_id !== nightId || m.reference_id || !['waste', 'breakage', 'courtesy'].includes(m.type)) continue;
      if (!consMap.has(m.ingredient_id)) {
        consMap.set(m.ingredient_id, {
          ingredient_id: m.ingredient_id,
          ingredient_name: m.ingredient_name,
          unit: m.unit,
          sales_used: 0,
          losses_used: 0,
          total_used: 0
        });
      }
      const ce = consMap.get(m.ingredient_id);
      ce.losses_used = roundQty(ce.losses_used + Math.abs(m.delta));
      ce.total_used = roundQty(ce.sales_used + ce.losses_used);
    }

    const savedCounts = new Map(
      db.physicalCounts.filter((c) => c.night_id === nightId).map((c) => [c.ingredient_id, c])
    );
    const physicalCounts = db.ingredients
      .filter((i) => i.is_active)
      .map((ing) => {
        const saved = savedCounts.get(ing.id);
        return saved
          ? {
              ingredient_id: ing.id,
              ingredient_name: ing.name,
              unit: ing.unit,
              pack_size: ing.pack_size || 1,
              pack_label: ing.pack_label || ing.unit,
              expected_stock: saved.expected_stock,
              physical_stock: saved.physical_stock,
              difference: saved.difference,
              counted: true
            }
          : {
              ingredient_id: ing.id,
              ingredient_name: ing.name,
              unit: ing.unit,
              pack_size: ing.pack_size || 1,
              pack_label: ing.pack_label || ing.unit,
              expected_stock: roundQty(ing.stock),
              physical_stock: null,
              difference: null,
              counted: false
            };
      });

    const openingCash = Number(night.opening_cash || 0);
    return {
      night,
      totals: {
        revenue,
        opening_cash: openingCash,
        expected_cash_drawer: openingCash + payments.efectivo.total,
        completed_tickets: completedCount,
        voided_tickets: voidedCount,
        voided_amount: voidedAmount,
        payments
      },
      products: Array.from(prodMap.values()).sort((a, b) => b.quantity - a.quantity),
      ingredients: Array.from(consMap.values()).sort((a, b) => a.ingredient_name.localeCompare(b.ingredient_name, 'es')),
      physicalCounts,
      sales: nightSales
    };
  }

  function handleLocalApi(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const body = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : options.body || {};
    const path = url.split('?')[0];
    const db = loadLocalDb();
    const user = localOperator();
    const now = new Date().toISOString();

    const fail = (msg, status = 400) => {
      const err = new Error(msg);
      err.status = status;
      throw err;
    };

    // Public carta
    if (method === 'GET' && path === '/api/public/carta') {
      const cat = enrichLocalCatalog(db);
      const outMode = db.settings.public_out_of_stock_mode || 'badge';
      const autoZero = Boolean(db.settings.auto_pause_zero_stock);
      const sections = [];
      for (const c of cat.categories.filter((x) => x.is_active)) {
        const items = [];
        for (const p of cat.products.filter((x) => x.category_id === c.id && x.is_active)) {
          const unavailable =
            c.is_out_of_stock ||
            p.is_out_of_stock ||
            (autoZero && p.is_direct && p.max_servings !== null && p.max_servings <= 0);
          if (unavailable && outMode === 'hide' && !c.is_out_of_stock) continue;
          items.push({ id: p.id, name: p.name, price: p.price, available: !unavailable });
        }
        if (items.length) {
          sections.push({
            id: c.id,
            name: c.name,
            color: c.color,
            sectionOutOfStock: Boolean(c.is_out_of_stock),
            items
          });
        }
      }
      return {
        venueName: db.settings.venue_name || 'LA MANSION 247',
        updatedAt: now,
        contact: {
          whatsapp: db.settings.contact_whatsapp || '',
          instagram: db.settings.contact_instagram || '',
          address: db.settings.contact_address || '',
          hours: db.settings.contact_hours || '',
          email: db.settings.contact_email || '',
          note: db.settings.contact_note || ''
        },
        categories: sections
      };
    }

    if (method === 'GET' && path === '/api/auth/me') {
      return { user, venueName: db.settings.venue_name || 'LA MANSION 247' };
    }

    if (method === 'GET' && path === '/api/bootstrap') {
      const cat = enrichLocalCatalog(db);
      const openNight = db.nights.find((n) => n.status === 'open');
      let activeNight = null;
      let mySales = [];
      const myTotals = { efectivo: 0, mercadopago: 0, cortesiaCount: 0, total: 0, tickets: 0 };
      if (openNight) {
        const full = buildLocalNightSummary(db, openNight.id);
        activeNight = user.role === 'admin' ? full : { night: full.night, totals: null, sales: full.sales };
        mySales = full.sales;
        for (const s of mySales) {
          if (s.status !== 'completed') continue;
          myTotals.tickets++;
          if (s.payment_method === 'cortesia') myTotals.cortesiaCount++;
          else {
            myTotals[s.payment_method] = (myTotals[s.payment_method] || 0) + s.total;
            myTotals.total += s.total;
          }
        }
      }
      return {
        user,
        dbEngine: 'localStorage (modo archivo local)',
        settings: db.settings,
        categories: cat.categories,
        products: cat.products,
        ingredients: cat.ingredients,
        activeNight,
        mySales,
        myTotals
      };
    }

    // Sales
    if (method === 'POST' && path === '/api/sales') {
      const openNight = db.nights.find((n) => n.status === 'open');
      if (!openNight) fail('No hay ninguna Jornada / Noche abierta. Abrí la noche antes de vender.', 409);
      const cat = enrichLocalCatalog(db);
      const prodMap = new Map(cat.products.map((p) => [p.id, p]));
      const items = [];
      const usageMap = new Map();
      let nominalTotal = 0;

      for (const it of body.items || []) {
        const p = prodMap.get(Number(it.product_id));
        if (!p) continue;
        const qty = Math.floor(Number(it.quantity));
        const sub = p.price * qty;
        nominalTotal += sub;
        items.push({ product_id: p.id, product_name: p.name, category_name: p.category_name, quantity: qty, unit_price: p.price, subtotal: sub });
        // Solo Botellas y Latas (is_direct = true) descuentan stock automáticamente
        if (p.is_direct) {
          for (const r of p.recipe) {
            const use = roundQty(r.quantity * qty);
            const prev = usageMap.get(r.ingredient_id);
            if (prev) prev.quantity = roundQty(prev.quantity + use);
            else usageMap.set(r.ingredient_id, { ingredient_id: r.ingredient_id, ingredient_name: r.ingredient_name, unit: r.unit, quantity: use });
          }
        }
      }
      const nightSales = db.sales.filter((s) => s.night_id === openNight.id);
      const ticketNumber = nightSales.reduce((m, s) => Math.max(m, s.ticket_number), 0) + 1;
      const saleId = ++db.nextId;
      const total = body.payment_method === 'cortesia' ? 0 : nominalTotal;
      const usage = Array.from(usageMap.values());
      const sale = {
        id: saleId,
        night_id: openNight.id,
        ticket_number: ticketNumber,
        payment_method: body.payment_method,
        total,
        nominal_total: nominalTotal,
        note: body.note || '',
        status: 'completed',
        user_id: user.id,
        user_name: user.name,
        created_at: now,
        items,
        usage
      };
      db.sales.push(sale);
      for (const u of usage) {
        const ing = db.ingredients.find((i) => i.id === u.ingredient_id);
        if (!ing) continue;
        ing.stock = roundQty(ing.stock - u.quantity);
        ing.updated_at = now;
        db.movements.unshift({
          id: ++db.nextId,
          night_id: openNight.id,
          ingredient_id: ing.id,
          ingredient_name: ing.name,
          unit: ing.unit,
          type: body.payment_method === 'cortesia' ? 'courtesy' : 'sale',
          delta: -u.quantity,
          stock_after: ing.stock,
          reason: `Ticket #${ticketNumber}`,
          reference_id: saleId,
          user_name: user.name,
          created_at: now
        });
      }
      saveLocalDb(db);
      return { sale };
    }

    const voidM = path.match(/^\/api\/sales\/(\d+)\/void$/);
    if (method === 'POST' && voidM) {
      const sale = db.sales.find((s) => s.id === Number(voidM[1]));
      if (!sale || sale.status === 'voided') fail('Venta no encontrada o ya anulada', 404);
      sale.status = 'voided';
      sale.voided_at = now;
      sale.voided_by_name = user.name;
      sale.void_reason = String(body.reason || 'Anulada');
      for (const u of sale.usage || []) {
        const ing = db.ingredients.find((i) => i.id === u.ingredient_id);
        if (!ing) continue;
        ing.stock = roundQty(ing.stock + u.quantity);
        ing.updated_at = now;
        db.movements.unshift({
          id: ++db.nextId,
          night_id: sale.night_id,
          ingredient_id: ing.id,
          ingredient_name: ing.name,
          unit: ing.unit,
          type: 'sale_void',
          delta: u.quantity,
          stock_after: ing.stock,
          reason: `Anulación Ticket #${sale.ticket_number}: ${sale.void_reason}`,
          reference_id: sale.id,
          user_name: user.name,
          created_at: now
        });
      }
      saveLocalDb(db);
      return { ok: true };
    }

    // Categories
    if (method === 'POST' && path === '/api/categories') {
      const id = ++db.nextId;
      db.categories.push({ id, name: body.name, color: body.color || '#B91C3C', sort_order: Number(body.sort_order || 10), is_active: true, is_out_of_stock: false });
      saveLocalDb(db);
      return { id };
    }
    const catStM = path.match(/^\/api\/categories\/(\d+)\/status$/);
    if (catStM && (method === 'PATCH' || method === 'POST')) {
      const c = db.categories.find((x) => x.id === Number(catStM[1]));
      if (c) {
        if (body.is_active !== undefined) c.is_active = Boolean(body.is_active);
        if (body.is_out_of_stock !== undefined) c.is_out_of_stock = Boolean(body.is_out_of_stock);
      }
      saveLocalDb(db);
      return { ok: true };
    }
    const catM = path.match(/^\/api\/categories\/(\d+)$/);
    if (catM && method === 'PUT') {
      const c = db.categories.find((x) => x.id === Number(catM[1]));
      if (c) Object.assign(c, { name: body.name, color: body.color, sort_order: Number(body.sort_order || 0) });
      saveLocalDb(db);
      return { ok: true };
    }

    // Products
    if (method === 'POST' && path === '/api/products') {
      const id = ++db.nextId;
      db.products.push({
        id,
        category_id: Number(body.category_id),
        name: body.name,
        price: Number(body.price),
        is_direct: Boolean(body.is_direct),
        is_active: true,
        is_out_of_stock: false,
        sort_order: db.products.length + 1,
        updated_at: now,
        recipe: body.recipe || []
      });
      saveLocalDb(db);
      return { id };
    }
    const prodM = path.match(/^\/api\/products\/(\d+)$/);
    if (prodM && method === 'PUT') {
      const p = db.products.find((x) => x.id === Number(prodM[1]));
      if (p) {
        if (body.name !== undefined) p.name = body.name;
        if (body.category_id !== undefined) p.category_id = Number(body.category_id);
        if (body.price !== undefined) p.price = Number(body.price);
        if (body.is_direct !== undefined) p.is_direct = Boolean(body.is_direct);
        if (body.recipe !== undefined) p.recipe = body.recipe;
        p.updated_at = now;
      }
      saveLocalDb(db);
      return { ok: true };
    }
    const prodStM = path.match(/^\/api\/products\/(\d+)\/status$/);
    if (prodStM && (method === 'PATCH' || method === 'POST')) {
      const p = db.products.find((x) => x.id === Number(prodStM[1]));
      if (p) {
        if (body.is_active !== undefined) p.is_active = Boolean(body.is_active);
        if (body.is_out_of_stock !== undefined) p.is_out_of_stock = Boolean(body.is_out_of_stock);
        p.updated_at = now;
      }
      saveLocalDb(db);
      return { ok: true };
    }

    // Ingredients
    if (method === 'POST' && path === '/api/ingredients') {
      const id = ++db.nextId;
      db.ingredients.push({
        id,
        name: body.name,
        unit: body.unit === 'ml' ? 'ml' : 'unidad',
        stock: roundQty(body.stock || 0),
        min_stock: roundQty(body.min_stock || 0),
        pack_size: Number(body.pack_size || 1),
        pack_label: body.pack_label || 'unidad',
        is_active: true,
        updated_at: now
      });
      saveLocalDb(db);
      return { id };
    }
    const ingM = path.match(/^\/api\/ingredients\/(\d+)$/);
    if (ingM && method === 'PUT') {
      const ing = db.ingredients.find((x) => x.id === Number(ingM[1]));
      if (ing) Object.assign(ing, { name: body.name, unit: body.unit, min_stock: roundQty(body.min_stock), pack_size: Number(body.pack_size || 1), pack_label: body.pack_label, updated_at: now });
      saveLocalDb(db);
      return { ok: true };
    }
    const restockM = path.match(/^\/api\/ingredients\/(\d+)\/restock$/);
    if (restockM && method === 'POST') {
      const ing = db.ingredients.find((x) => x.id === Number(restockM[1]));
      const qty = roundQty(body.quantity);
      ing.stock = roundQty(ing.stock + qty);
      ing.updated_at = now;
      const openNight = db.nights.find((n) => n.status === 'open');
      db.movements.unshift({ id: ++db.nextId, night_id: openNight ? openNight.id : null, ingredient_id: ing.id, ingredient_name: ing.name, unit: ing.unit, type: 'restock', delta: qty, stock_after: ing.stock, reason: body.reason || 'Reposición', user_name: user.name, created_at: now });
      saveLocalDb(db);
      return { ok: true, stock: ing.stock };
    }
    const lossM = path.match(/^\/api\/ingredients\/(\d+)\/loss$/);
    if (lossM && method === 'POST') {
      const ing = db.ingredients.find((x) => x.id === Number(lossM[1]));
      const qty = roundQty(body.quantity);
      ing.stock = roundQty(ing.stock - qty);
      ing.updated_at = now;
      const openNight = db.nights.find((n) => n.status === 'open');
      db.movements.unshift({ id: ++db.nextId, night_id: openNight ? openNight.id : null, ingredient_id: ing.id, ingredient_name: ing.name, unit: ing.unit, type: body.type || 'waste', delta: -qty, stock_after: ing.stock, reason: body.reason, user_name: user.name, created_at: now });
      saveLocalDb(db);
      return { ok: true, stock: ing.stock };
    }
    if (method === 'GET' && path === '/api/stock/movements') {
      return { movements: db.movements.slice(0, 100) };
    }

    // Nights
    if (method === 'GET' && path === '/api/nights') {
      return {
        nights: db.nights
          .map((n) => {
            const sum = buildLocalNightSummary(db, n.id);
            return { ...n, completed_tickets: sum.totals.completed_tickets, revenue: sum.totals.revenue };
          })
          .sort((a, b) => (a.status === 'open' ? -1 : b.id - a.id))
      };
    }
    if (method === 'POST' && path === '/api/nights/open') {
      if (db.nights.some((n) => n.status === 'open')) fail('Ya hay una noche abierta', 409);
      const id = ++db.nextId;
      db.nights.push({ id, name: body.name, status: 'open', opened_at: now, opened_by_name: user.name, opening_cash: Number(body.opening_cash || 0), closed_at: null, closed_by_name: null, closing_notes: '' });
      saveLocalDb(db);
      return { summary: buildLocalNightSummary(db, id) };
    }
    const nSumM = path.match(/^\/api\/nights\/(\d+)\/summary$/);
    if (method === 'GET' && nSumM) {
      return { summary: buildLocalNightSummary(db, Number(nSumM[1])) };
    }
    const nPhysM = path.match(/^\/api\/nights\/(\d+)\/physical-count$/);
    if (method === 'POST' && nPhysM) {
      const nid = Number(nPhysM[1]);
      for (const c of body.counts || []) {
        const ing = db.ingredients.find((i) => i.id === Number(c.ingredient_id));
        if (!ing) continue;
        db.physicalCounts = db.physicalCounts.filter((x) => !(x.night_id === nid && x.ingredient_id === ing.id));
        if (c.physical_stock !== null && c.physical_stock !== '') {
          const phys = roundQty(c.physical_stock);
          db.physicalCounts.push({ night_id: nid, ingredient_id: ing.id, expected_stock: roundQty(ing.stock), physical_stock: phys, difference: roundQty(phys - ing.stock) });
        }
      }
      saveLocalDb(db);
      return { summary: buildLocalNightSummary(db, nid) };
    }
    const nCloseM = path.match(/^\/api\/nights\/(\d+)\/close$/);
    if (method === 'POST' && nCloseM) {
      const nid = Number(nCloseM[1]);
      const night = db.nights.find((n) => n.id === nid);
      if (body.apply_physical_count) {
        for (const c of db.physicalCounts.filter((x) => x.night_id === nid)) {
          const ing = db.ingredients.find((i) => i.id === c.ingredient_id);
          if (ing) ing.stock = c.physical_stock;
        }
      }
      night.status = 'closed';
      night.closed_at = now;
      night.closed_by_name = user.name;
      night.closing_notes = body.closing_notes || '';
      saveLocalDb(db);
      return { summary: buildLocalNightSummary(db, nid) };
    }

    if (method === 'PUT' && path === '/api/settings') {
      Object.assign(db.settings, body);
      saveLocalDb(db);
      return { ok: true };
    }

    return { ok: true };
  }

  async function apiFetch(url, options = {}) {
    if (isFileMode) {
      return handleLocalApi(url, options);
    }
    const opts = {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Operator-Role': getOperatorRole(),
        ...(options.headers || {})
      },
      ...options
    };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Error HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function downloadCsvForSummary(summary, venueName) {
    if (!isFileMode) {
      window.open(`/api/nights/${summary.night.id}/export.csv`, '_blank');
      return;
    }
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      [esc(`CIERRE DE JORNADA - ${venueName}`)].join(','),
      [esc('Jornada'), esc(summary.night.name), esc('Recaudado'), esc(summary.totals.revenue)].join(','),
      '',
      [esc('Producto'), esc('Cantidad'), esc('Recaudado')].join(','),
      ...summary.products.map((p) => [esc(p.product_name), esc(p.quantity), esc(p.revenue)].join(',')),
      '',
      [esc('Insumo'), esc('Unidad'), esc('Consumido')].join(','),
      ...summary.ingredients.map((i) => [esc(i.ingredient_name), esc(i.unit), esc(i.total_used)].join(','))
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cierre_${summary.night.name.replace(/[^a-zA-Z0-9_-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const PAYMENT_LABELS = {
    efectivo: 'Efectivo',
    mercadopago: 'Mercado Pago / QR',
    cortesia: 'Cortesía / Invitación'
  };

  const MOVEMENT_LABELS = {
    sale: 'Venta',
    sale_void: 'Anulación venta',
    restock: 'Ingreso / Reposición',
    waste: 'Merma',
    breakage: 'Rotura',
    courtesy: 'Cortesía',
    audit_adjustment: 'Ajuste cierre físico'
  };

  global.MansionAPI = {
    isFileMode,
    STORAGE_KEY,
    getOperatorRole,
    setOperatorRole,
    getCartaHref,
    downloadCsvForSummary,
    formatMoney,
    formatQty,
    formatQtyShort,
    formatDateTime,
    formatTime,
    suggestNightName,
    escapeHtml,
    apiFetch,
    PAYMENT_LABELS,
    MOVEMENT_LABELS
  };
})(window);
