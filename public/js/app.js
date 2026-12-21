(function () {
  'use strict';

  const {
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
  } = window.MansionAPI;

  // =========================================================
  // APPLICATION STATE
  // =========================================================
  const state = {
    user: null,
    dbEngine: '',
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
    categories: [],
    products: [],
    ingredients: [],
    activeNight: null, // full summary for admin; { night, sales } for barra
    mySales: [],
    myTotals: { efectivo: 0, mercadopago: 0, cortesiaCount: 0, total: 0, tickets: 0 },
    nightsList: [],
    viewedNightSummary: null, // for viewing closed or active night in Jornada tab
    movements: [],
    usersList: [],

    // UI State
    activeTab: 'pos',
    jornadaSubTab: 'resumen',
    stockSubTab: 'stock',
    posCategoryFilter: 'all',
    cart: [], // [{ product_id, quantity }]
    paymentMethod: 'efectivo',
    saleNote: '',
    pinInput: '',
    loginMode: 'pin',
    submittingSale: false,
    sse: null,
    refreshTimer: null
  };

  // DOM References
  const appVenueName = document.getElementById('app-venue-name');
  const topbarModeBadge = document.getElementById('topbar-mode-badge');
  const nightStatusPill = document.getElementById('night-status-pill');
  const nightStatusText = document.getElementById('night-status-text');
  const lowStockPill = document.getElementById('low-stock-pill');
  const lowStockCount = document.getElementById('low-stock-count');
  const topbarCartaLink = document.getElementById('topbar-carta-link');
  const mainNav = document.getElementById('main-nav');
  const mainContent = document.getElementById('main-content');
  const modalBackdrop = document.getElementById('modal-backdrop');
  const modalBox = document.getElementById('modal-box');
  const toastContainer = document.getElementById('toast-container');
  const printRoot = document.getElementById('print-root');

  if (topbarCartaLink) {
    topbarCartaLink.setAttribute('href', getCartaHref());
  }

  // =========================================================
  // TOAST & MODAL HELPERS
  // =========================================================
  function showToast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast toast--${type}`;
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3400);
  }

  function openModal(html, onReady) {
    modalBox.innerHTML = html;
    modalBackdrop.classList.remove('hidden');
    if (typeof onReady === 'function') onReady(modalBox);
  }

  function closeModal() {
    modalBackdrop.classList.add('hidden');
    modalBox.innerHTML = '';
  }

  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalBackdrop.classList.contains('hidden')) {
      closeModal();
    }
  });

  // =========================================================
  // ROLE SWITCHER (SIN CONTRASEÑAS)
  // =========================================================
  document.querySelectorAll('[data-switch-role]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextRole = btn.dataset.switchRole;
      setOperatorRole(nextRole);
      if (nextRole === 'barra') {
        if (!['pos', 'mis_ventas', 'stock'].includes(state.activeTab)) {
          state.activeTab = 'pos';
        }
      } else {
        if (state.activeTab === 'pos' || state.activeTab === 'mis_ventas') {
          state.activeTab = 'jornada';
        }
      }
      await loadBootstrap(false);
      if (nextRole === 'admin' && state.activeTab === 'jornada') {
        loadNightsList().catch(() => {});
      }
      showToast(
        nextRole === 'admin' ? 'Modo Admin / Dueño activado' : 'Modo Barra / Cajero activado',
        'info'
      );
    });
  });

  // =========================================================
  // DATA BOOTSTRAP & REAL-TIME SSE
  // =========================================================
  async function loadBootstrap(preserveViewedNight = true) {
    const data = await apiFetch('/api/bootstrap');
    state.user = data.user;
    state.dbEngine = data.dbEngine;
    state.settings = data.settings;
    state.categories = data.categories;
    state.products = data.products;
    state.ingredients = data.ingredients;
    state.activeNight = data.activeNight;
    state.mySales = data.mySales || [];
    state.myTotals = data.myTotals || state.myTotals;

    if (state.user.role === 'admin') {
      if (
        !preserveViewedNight ||
        !state.viewedNightSummary ||
        (state.activeNight && state.viewedNightSummary.night.id === state.activeNight.night.id)
      ) {
        state.viewedNightSummary = state.activeNight;
      }
    }

    updateTopbar();
    renderNav();
    renderActiveTab();
  }

  function scheduleRefresh() {
    if (state.refreshTimer) clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(async () => {
      try {
        await loadBootstrap(true);
        if (state.user && state.user.role === 'admin') {
          if (state.activeTab === 'jornada' && state.jornadaSubTab === 'historial') {
            await loadNightsList();
          }
          if (state.activeTab === 'stock' && state.stockSubTab === 'movimientos') {
            await loadMovements();
          }
        }
      } catch {}
    }, 220);
  }

  function connectInternalSSE() {
    if (isFileMode) {
      window.addEventListener('storage', (e) => {
        if (e.key === STORAGE_KEY) scheduleRefresh();
      });
      return;
    }
    if (state.sse) state.sse.close();
    try {
      const es = new EventSource('/api/events');
      es.addEventListener('state_updated', () => {
        scheduleRefresh();
      });
      state.sse = es;
    } catch {}
  }

  async function enterApp() {
    state.activeTab = getOperatorRole() === 'admin' ? 'jornada' : 'pos';
    state.cart = [];
    state.paymentMethod = 'efectivo';
    state.saleNote = '';
    await loadBootstrap(false);
    if (isAdmin()) {
      loadNightsList().catch(() => {});
    }
    connectInternalSSE();
  }

  async function loadNightsList() {
    const res = await apiFetch('/api/nights');
    state.nightsList = res.nights || [];
    if (state.activeTab === 'jornada') renderActiveTab();
  }

  async function loadMovements() {
    const res = await apiFetch('/api/stock/movements?limit=100');
    state.movements = res.movements || [];
    if (state.activeTab === 'stock') renderActiveTab();
  }

  async function loadUsersList() {
    const res = await apiFetch('/api/users');
    state.usersList = res.users || [];
    if (state.activeTab === 'usuarios') renderActiveTab();
  }

  // =========================================================
  // TOPBAR & NAVIGATION
  // =========================================================
  function isAdmin() {
    return state.user && state.user.role === 'admin';
  }

  function updateTopbar() {
    const venue = state.settings.venue_name || 'LA MANSION 247';
    document.title = `${venue} — Sistema de Barra`;
    appVenueName.textContent = venue;

    if (state.activeNight && state.activeNight.night) {
      nightStatusPill.className = 'status-pill status-pill--open';
      nightStatusText.textContent = state.activeNight.night.name;
    } else {
      nightStatusPill.className = 'status-pill status-pill--closed';
      nightStatusText.textContent = 'Sin noche abierta';
    }

    const lowCount = state.ingredients.filter((i) => i.low_stock).length;
    lowStockCount.textContent = String(lowCount);
    lowStockPill.classList.toggle('hidden', lowCount === 0);

    const activeRole = getOperatorRole();
    if (topbarModeBadge) {
      topbarModeBadge.textContent =
        activeRole === 'admin' ? 'PANEL · ADMINISTRACIÓN' : 'BARRA · PUNTO DE VENTA';
    }
    document.querySelectorAll('[data-switch-role]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.switchRole === activeRole);
    });
  }

  nightStatusPill.addEventListener('click', () => {
    if (isAdmin()) {
      switchTab('jornada');
    }
  });

  lowStockPill.addEventListener('click', () => {
    switchTab('stock');
  });

  function renderNav() {
    const lowCount = state.ingredients.filter((i) => i.low_stock).length;
    const tabs = isAdmin()
      ? [
          { id: 'jornada', label: 'Jornada y Caja' },
          { id: 'stock', label: 'Stock Barra', badge: lowCount > 0 ? lowCount : null },
          { id: 'catalogo', label: 'Productos y Carta' },
          { id: 'qr', label: 'QR Carta y Pago' },
          { id: 'contacto', label: 'Datos y Contacto' }
        ]
      : [
          { id: 'pos', label: 'POS Barra' },
          { id: 'mis_ventas', label: 'Mis Ventas' },
          { id: 'stock', label: 'Stock Barra', badge: lowCount > 0 ? lowCount : null }
        ];

    mainNav.innerHTML = tabs
      .map(
        (t) => `
      <button type="button" class="nav-tab ${state.activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">
        ${escapeHtml(t.label)}
        ${t.badge ? `<span class="nav-badge">${t.badge}</span>` : ''}
      </button>
    `
      )
      .join('');
  }

  mainNav.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-tab');
    if (!btn) return;
    switchTab(btn.dataset.tab);
  });

  async function switchTab(tabId) {
    state.activeTab = tabId;
    renderNav();
    renderActiveTab();

    if (isAdmin()) {
      if (tabId === 'jornada') {
        loadNightsList().catch(() => {});
      } else if (tabId === 'stock' && state.stockSubTab === 'movimientos') {
        loadMovements().catch(() => {});
      } else if (tabId === 'usuarios') {
        loadUsersList().catch(() => {});
      }
    }
  }

  function renderActiveTab() {
    if (!state.user) return;
    if (isAdmin() && state.activeTab === 'pos') {
      state.activeTab = 'jornada';
    }
    switch (state.activeTab) {
      case 'pos':
        renderPOS();
        break;
      case 'jornada':
        renderJornada();
        break;
      case 'mis_ventas':
        renderMisVentas();
        break;
      case 'stock':
        renderStock();
        break;
      case 'catalogo':
        renderCatalogo();
        break;
      case 'qr':
        renderQRSection();
        break;
      case 'contacto':
        renderContactoSection();
        break;
      default:
        isAdmin() ? renderJornada() : renderPOS();
    }
  }

  // =========================================================
  // TAB 1: POS MODO BARRA
  // =========================================================
  function getCartQty(productId) {
    const item = state.cart.find((c) => c.product_id === productId);
    return item ? item.quantity : 0;
  }

  function addToCart(productId, delta = 1) {
    const existing = state.cart.find((c) => c.product_id === productId);
    if (existing) {
      existing.quantity += delta;
      if (existing.quantity <= 0) {
        state.cart = state.cart.filter((c) => c.product_id !== productId);
      }
    } else if (delta > 0) {
      state.cart.push({ product_id: productId, quantity: delta });
    }
    renderPOS();
  }

  function getLastVoidableSale() {
    if (!state.activeNight) return null;
    if (isAdmin()) {
      return (state.activeNight.sales || []).find((s) => s.status === 'completed') || null;
    }
    return (state.mySales || []).find((s) => s.status === 'completed') || null;
  }

  function renderPOS() {
    const hasOpenNight = Boolean(state.activeNight && state.activeNight.night);
    const catById = new Map(state.categories.map((c) => [c.id, c]));
    const activeCats = state.categories.filter((c) => c.is_active);
    const visibleProducts = state.products.filter((p) => {
      const cat = catById.get(p.category_id);
      if (!p.is_active || (cat && !cat.is_active)) return false;
      if (state.posCategoryFilter !== 'all' && String(p.category_id) !== String(state.posCategoryFilter)) {
        return false;
      }
      return true;
    });

    const prodById = new Map(state.products.map((p) => [p.id, p]));
    let nominalTotal = 0;
    const cartDetailed = state.cart
      .map((c) => {
        const p = prodById.get(c.product_id);
        if (!p) return null;
        const sub = p.price * c.quantity;
        nominalTotal += sub;
        return { ...c, product: p, subtotal: sub };
      })
      .filter(Boolean);

    const displayTotal = state.paymentMethod === 'cortesia' ? 0 : nominalTotal;
    const lastSale = getLastVoidableSale();

    mainContent.innerHTML = `
      ${
        !hasOpenNight
          ? `
        <div class="pos-banner">
          <div>
            <strong>No hay una Jornada / Noche abierta.</strong>
            <div style="font-size:0.85rem;color:#fecdd3;margin-top:2px;">
              ${
                isAdmin()
                  ? 'Abrí la noche para empezar a registrar ventas y descontar stock.'
                  : 'Pedile al Admin / Dueño que abra la jornada nocturna para habilitar ventas.'
              }
            </div>
          </div>
          ${
            isAdmin()
              ? `<button type="button" class="btn btn--primary" id="btn-pos-open-night">Abrir Noche Ahora</button>`
              : ''
          }
        </div>
      `
          : ''
      }

      <div class="pos-layout">
        <!-- LEFT: PRODUCT BUTTONS -->
        <div>
          <div class="pos-cat-bar">
            <button type="button" class="cat-filter-btn ${state.posCategoryFilter === 'all' ? 'active' : ''}" data-pos-cat="all">
              Todos
            </button>
            ${activeCats
              .map(
                (c) => `
              <button type="button" class="cat-filter-btn ${String(state.posCategoryFilter) === String(c.id) ? 'active' : ''}" data-pos-cat="${c.id}">
                <span class="cat-dot" style="background:${escapeHtml(c.color)}"></span>
                ${escapeHtml(c.name)}
              </button>
            `
              )
              .join('')}
          </div>

          <div class="pos-grid">
            ${visibleProducts
              .map((p) => {
                const cat = catById.get(p.category_id);
                const inCart = getCartQty(p.id);
                const isOut = p.is_out_of_stock || Boolean(cat && cat.is_out_of_stock);
                const lowServings = p.is_direct && p.max_servings !== null && p.max_servings <= 10;
                const stockLabel = isOut
                  ? 'AGOTADO'
                  : p.is_direct
                  ? p.max_servings !== null
                    ? `${p.max_servings} u`
                    : 'Sin stock'
                  : 'Preparado';
                return `
                  <button type="button"
                    class="pos-tile ${inCart > 0 ? 'in-cart' : ''} ${isOut ? 'is-out' : ''}"
                    style="--tile-color:${escapeHtml(p.category_color)}"
                    data-pos-add="${p.id}">
                    ${inCart > 0 ? `<span class="pos-tile-qty-badge">x${inCart}</span>` : ''}
                    <div>
                      <div class="pos-tile-cat">${escapeHtml(p.category_name)}</div>
                      <div class="pos-tile-name">${escapeHtml(p.name)}</div>
                    </div>
                    <div class="pos-tile-footer">
                      <span class="pos-tile-price">${formatMoney(p.price)}</span>
                      <span class="pos-tile-stock ${lowServings || isOut ? 'pos-tile-stock--low' : ''}">${stockLabel}</span>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <!-- RIGHT: TICKET & PAYMENT -->
        <aside class="ticket-panel">
          <div class="ticket-header">
            <h2>Ticket Actual</h2>
            <button type="button" class="btn btn--ghost btn--sm" id="btn-clear-cart" ${cartDetailed.length === 0 ? 'disabled' : ''}>
              Limpiar
            </button>
          </div>

          <div class="ticket-items">
            ${
              cartDetailed.length === 0
                ? `<div class="ticket-empty">Tocá los productos para armar el pedido</div>`
                : cartDetailed
                    .map(
                      (item) => `
                  <div class="ticket-row">
                    <div>
                      <div class="ticket-row-name">${escapeHtml(item.product.name)}</div>
                      <div class="ticket-row-sub">${formatMoney(item.product.price)} c/u · <strong>${formatMoney(item.subtotal)}</strong></div>
                    </div>
                    <div class="qty-stepper">
                      <button type="button" class="qty-btn" data-cart-dec="${item.product_id}">−</button>
                      <span class="qty-val">${item.quantity}</span>
                      <button type="button" class="qty-btn" data-cart-inc="${item.product_id}">+</button>
                    </div>
                  </div>
                `
                    )
                    .join('')
            }
          </div>

          <div>
            <div style="font-size:0.76rem;font-weight:800;color:var(--text-muted);text-transform:uppercase;margin-bottom:8px;">
              Medio de Pago
            </div>
            <div class="payment-grid">
              <button type="button" class="pay-btn ${state.paymentMethod === 'efectivo' ? 'active' : ''}" data-pay="efectivo">Efectivo</button>
              <button type="button" class="pay-btn ${state.paymentMethod === 'mercadopago' ? 'active' : ''}" data-pay="mercadopago">MP / QR</button>
              <button type="button" class="pay-btn pay-btn--full ${state.paymentMethod === 'cortesia' ? 'active' : ''}" data-pay="cortesia">Cortesía / Invitación</button>
            </div>
          </div>

          ${
            state.paymentMethod === 'mercadopago' && (state.settings.mp_qr_image || state.settings.contact_mp_alias)
              ? `
            <button type="button" id="btn-show-mp-qr" class="btn btn--info btn--block">
              Ver QR / Alias de Pago${state.settings.contact_mp_alias ? ` (${escapeHtml(state.settings.contact_mp_alias)})` : ''}
            </button>
          `
              : ''
          }

          ${
            state.paymentMethod === 'cortesia'
              ? `
            <div class="field" style="margin-bottom:0;">
              <label for="pos-sale-note">Motivo / Invitado (opcional)</label>
              <input id="pos-sale-note" type="text" placeholder="Ej: DJ, VIP, RRPP, Cumpleaños" value="${escapeHtml(state.saleNote)}" />
            </div>
          `
              : ''
          }

          <div class="ticket-total-box">
            <div>
              <div class="ticket-total-label">${state.paymentMethod === 'cortesia' ? 'Cortesía (descuenta stock)' : 'Total a Cobrar'}</div>
              ${
                state.paymentMethod === 'cortesia' && nominalTotal > 0
                  ? `<div style="font-size:0.78rem;color:var(--text-muted);">Valor carta: ${formatMoney(nominalTotal)}</div>`
                  : ''
              }
            </div>
            <div class="ticket-total-amount">${formatMoney(displayTotal)}</div>
          </div>

          <button type="button" id="btn-confirm-sale"
            class="btn btn--success btn--xl btn--block"
            ${!hasOpenNight || cartDetailed.length === 0 || state.submittingSale ? 'disabled' : ''}>
            ${state.submittingSale ? 'Guardando…' : `CONFIRMAR VENTA · ${formatMoney(displayTotal)}`}
          </button>

          ${
            lastSale
              ? `
            <div class="last-sale-bar">
              <div>
                <strong>Último: #${lastSale.ticket_number}</strong> · ${PAYMENT_LABELS[lastSale.payment_method] || lastSale.payment_method} (${formatMoney(lastSale.total)})
                <div style="color:var(--text-muted);font-size:0.75rem;">${formatTime(lastSale.created_at)} · ${escapeHtml(lastSale.user_name)}</div>
              </div>
              <button type="button" class="btn btn--danger btn--sm" id="btn-void-last" data-void-id="${lastSale.id}" data-void-num="${lastSale.ticket_number}">
                Anular
              </button>
            </div>
          `
              : ''
          }
        </aside>
      </div>
    `;

    // Bind POS events
    const openBtn = document.getElementById('btn-pos-open-night');
    if (openBtn) openBtn.addEventListener('click', openNewNightModal);

    mainContent.querySelectorAll('[data-pos-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.posCategoryFilter = btn.dataset.posCat;
        renderPOS();
      });
    });

    mainContent.querySelectorAll('[data-pos-add]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(Number(btn.dataset.posAdd), 1));
    });

    mainContent.querySelectorAll('[data-cart-inc]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(Number(btn.dataset.cartInc), 1));
    });

    mainContent.querySelectorAll('[data-cart-dec]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(Number(btn.dataset.cartDec), -1));
    });

    const clearBtn = document.getElementById('btn-clear-cart');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        state.cart = [];
        state.saleNote = '';
        renderPOS();
      });
    }

    mainContent.querySelectorAll('[data-pay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.paymentMethod = btn.dataset.pay;
        renderPOS();
      });
    });

    const noteInput = document.getElementById('pos-sale-note');
    if (noteInput) {
      noteInput.addEventListener('input', (e) => {
        state.saleNote = e.target.value;
      });
    }

    const confirmBtn = document.getElementById('btn-confirm-sale');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', confirmSale);
    }

    const showMpBtn = document.getElementById('btn-show-mp-qr');
    if (showMpBtn) {
      showMpBtn.addEventListener('click', () => openPaymentQrModal(displayTotal));
    }

    const voidLastBtn = document.getElementById('btn-void-last');
    if (voidLastBtn) {
      voidLastBtn.addEventListener('click', () => {
        openVoidSaleModal(Number(voidLastBtn.dataset.voidId), Number(voidLastBtn.dataset.voidNum));
      });
    }
  }

  async function confirmSale() {
    if (state.submittingSale || state.cart.length === 0) return;
    state.submittingSale = true;
    renderPOS();
    try {
      const res = await apiFetch('/api/sales', {
        method: 'POST',
        body: {
          payment_method: state.paymentMethod,
          items: state.cart,
          note: state.saleNote
        }
      });
      state.cart = [];
      state.saleNote = '';
      showToast(
        `Ticket #${res.sale.ticket_number} confirmado (${formatMoney(res.sale.total)}) — Stock descontado`,
        'success'
      );
      await loadBootstrap(true);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.submittingSale = false;
      renderPOS();
    }
  }

  function openVoidSaleModal(saleId, ticketNumber) {
    openModal(
      `
      <div class="modal-header">
        <h3>Anular Ticket #${ticketNumber}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <p style="color:var(--text-muted);margin-bottom:14px;font-size:0.9rem;">
        Al anular la venta, se revertirá automáticamente todo el stock descontado por las recetas de este ticket y quedará registrado en el historial.
      </p>
      <form id="form-void-sale">
        <div class="field">
          <label for="void-reason">Motivo de anulación (obligatorio)</label>
          <input id="void-reason" type="text" required placeholder="Ej: Error de carga, cliente cambió el trago" />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--danger-solid">Anular y Revertir Stock</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        box.querySelector('#void-reason').focus();
        box.querySelector('#form-void-sale').onsubmit = async (e) => {
          e.preventDefault();
          const reason = box.querySelector('#void-reason').value.trim();
          try {
            await apiFetch(`/api/sales/${saleId}/void`, {
              method: 'POST',
              body: { reason }
            });
            closeModal();
            showToast(`Ticket #${ticketNumber} anulado y stock restaurado`, 'success');
            await loadBootstrap(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  // =========================================================
  // TAB 2 (BARRA): MIS VENTAS DE LA NOCHE
  // =========================================================
  function renderMisVentas() {
    const night = state.activeNight && state.activeNight.night;
    const t = state.myTotals;
    const lastOwn = (state.mySales || []).find((s) => s.status === 'completed');

    mainContent.innerHTML = `
      <div class="section-bar">
        <h2>Mis Ventas — ${night ? escapeHtml(night.name) : 'Sin jornada abierta'}</h2>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card kpi-card--highlight">
          <div class="kpi-label">Mi Recaudación</div>
          <div class="kpi-value">${formatMoney(t.total)}</div>
          <div class="kpi-sub">${t.tickets} tickets confirmados</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Efectivo</div>
          <div class="kpi-value">${formatMoney(t.efectivo)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Mercado Pago / QR</div>
          <div class="kpi-value">${formatMoney(t.mercadopago)}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Detalle de mis tickets en esta noche</div>
        ${
          state.mySales.length === 0
            ? `<p style="color:var(--text-muted);">Todavía no registraste ventas en esta jornada.</p>`
            : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Hora</th>
                  <th>Productos</th>
                  <th>Medio de pago</th>
                  <th class="num">Total</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                ${state.mySales
                  .map(
                    (s) => `
                  <tr class="${s.status === 'voided' ? 'row-voided' : ''}">
                    <td><strong>#${s.ticket_number}</strong></td>
                    <td>${formatTime(s.created_at)}</td>
                    <td>${s.items.map((i) => `${i.quantity}x ${escapeHtml(i.product_name)}`).join(', ')}</td>
                    <td>${escapeHtml(PAYMENT_LABELS[s.payment_method] || s.payment_method)}</td>
                    <td class="num"><strong>${formatMoney(s.total)}</strong></td>
                    <td>
                      ${
                        s.status === 'voided'
                          ? `<span class="badge badge--danger">Anulada</span>`
                          : lastOwn && lastOwn.id === s.id
                          ? `<button type="button" class="btn btn--danger btn--sm" data-void-id="${s.id}" data-void-num="${s.ticket_number}">Anular última</button>`
                          : `<span class="badge badge--ok">OK</span>`
                      }
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `
        }
      </div>
    `;

    mainContent.querySelectorAll('[data-void-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openVoidSaleModal(Number(btn.dataset.voidId), Number(btn.dataset.voidNum));
      });
    });
  }

  // =========================================================
  // TAB 2 (ADMIN): JORNADA NOCTURNA & CIERRE DE CAJA
  // =========================================================
  function openNewNightModal() {
    openModal(
      `
      <div class="modal-header">
        <h3>Abrir Nueva Jornada / Noche</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <form id="form-open-night">
        <div class="field">
          <label for="night-name">Nombre de la Jornada</label>
          <input id="night-name" type="text" required value="${escapeHtml(suggestNightName())}" />
        </div>
        <div class="field">
          <label for="night-cash">Caja Inicial / Cambio en Efectivo ($)</label>
          <input id="night-cash" type="number" min="0" step="100" value="0" />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--success">Abrir Noche</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        box.querySelector('#form-open-night').onsubmit = async (e) => {
          e.preventDefault();
          const name = box.querySelector('#night-name').value.trim();
          const opening_cash = Number(box.querySelector('#night-cash').value || 0);
          try {
            const res = await apiFetch('/api/nights/open', {
              method: 'POST',
              body: { name, opening_cash }
            });
            state.viewedNightSummary = res.summary;
            closeModal();
            showToast(`Jornada "${name}" abierta`, 'success');
            await loadBootstrap(false);
            loadNightsList().catch(() => {});
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function openCloseNightModal(summary) {
    const countedCount = summary.physicalCounts.filter((c) => c.counted).length;
    openModal(
      `
      <div class="modal-header">
        <h3>Cerrar Jornada: ${escapeHtml(summary.night.name)}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <div class="kpi-grid" style="grid-template-columns:1fr 1fr;margin-bottom:14px;">
        <div class="kpi-card">
          <div class="kpi-label">Recaudado</div>
          <div class="kpi-value" style="font-size:1.3rem;">${formatMoney(summary.totals.revenue)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Efectivo en Caja</div>
          <div class="kpi-value" style="font-size:1.3rem;">${formatMoney(summary.totals.expected_cash_drawer)}</div>
        </div>
      </div>
      <form id="form-close-night">
        <div class="field">
          <label for="close-notes">Observaciones de cierre (opcional)</label>
          <textarea id="close-notes" placeholder="Ej: Todo conforme, faltó 1 botella de Fernet, etc."></textarea>
        </div>
        ${
          countedCount > 0
            ? `
          <div class="field">
            <label class="inline-check">
              <input id="apply-physical" type="checkbox" checked />
              <span>Aplicar conteo físico guardado (${countedCount} insumos) como nuevo stock real</span>
            </label>
          </div>
        `
            : `<p style="font-size:0.84rem;color:var(--text-muted);margin-bottom:12px;">Tip: Si querés comparar stock esperado vs real, podés completar la pestaña "Conteo Físico" antes de cerrar.</p>`
        }
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--danger-solid">Confirmar Cierre de Noche</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        box.querySelector('#form-close-night').onsubmit = async (e) => {
          e.preventDefault();
          const closing_notes = box.querySelector('#close-notes').value.trim();
          const applyEl = box.querySelector('#apply-physical');
          const apply_physical_count = applyEl ? applyEl.checked : false;
          try {
            const res = await apiFetch(`/api/nights/${summary.night.id}/close`, {
              method: 'POST',
              body: { closing_notes, apply_physical_count }
            });
            state.viewedNightSummary = res.summary;
            closeModal();
            showToast(`Jornada "${summary.night.name}" cerrada correctamente`, 'success');
            await loadBootstrap(true);
            loadNightsList().catch(() => {});
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function printNightReport(summary) {
    const venue = state.settings.venue_name || 'LA MANSION 247';
    const p = summary.totals.payments;
    const counted = summary.physicalCounts.filter((c) => c.counted);

    printRoot.innerHTML = `
      <div class="print-report">
        <h1>${escapeHtml(venue)} — Cierre de Jornada</h1>
        <div class="print-meta">
          <strong>Jornada:</strong> ${escapeHtml(summary.night.name)} (${summary.night.status === 'open' ? 'EN CURSO' : 'CERRADA'})<br/>
          <strong>Apertura:</strong> ${formatDateTime(summary.night.opened_at)} por ${escapeHtml(summary.night.opened_by_name)}
          ${summary.night.closed_at ? ` · <strong>Cierre:</strong> ${formatDateTime(summary.night.closed_at)} por ${escapeHtml(summary.night.closed_by_name || '')}` : ''}
          ${summary.night.closing_notes ? `<br/><strong>Observaciones:</strong> ${escapeHtml(summary.night.closing_notes)}` : ''}
        </div>

        <h2>1. Resumen de Caja por Medio de Pago</h2>
        <table class="print-table">
          <thead><tr><th>Medio de Pago</th><th class="num">Tickets</th><th class="num">Recaudado</th></tr></thead>
          <tbody>
            <tr><td>Efectivo</td><td class="num">${p.efectivo.count}</td><td class="num">${formatMoney(p.efectivo.total)}</td></tr>
            <tr><td>Mercado Pago / QR</td><td class="num">${p.mercadopago.count}</td><td class="num">${formatMoney(p.mercadopago.total)}</td></tr>
            <tr><td>Cortesías / Invitaciones (valor carta: ${formatMoney(p.cortesia.nominal_total)})</td><td class="num">${p.cortesia.count}</td><td class="num">$0</td></tr>
            <tr><td><strong>TOTAL RECAUDADO</strong></td><td class="num"><strong>${summary.totals.completed_tickets}</strong></td><td class="num"><strong>${formatMoney(summary.totals.revenue)}</strong></td></tr>
            <tr><td>Caja Inicial + Efectivo (Esperado en caja)</td><td class="num">—</td><td class="num"><strong>${formatMoney(summary.totals.expected_cash_drawer)}</strong></td></tr>
            <tr><td>Tickets Anulados</td><td class="num">${summary.totals.voided_tickets}</td><td class="num">${formatMoney(summary.totals.voided_amount)}</td></tr>
          </tbody>
        </table>

        <h2>2. Ventas por Producto</h2>
        <table class="print-table">
          <thead><tr><th>Producto</th><th>Categoría</th><th class="num">Cant. Total</th><th class="num">Cortesías</th><th class="num">Recaudado</th></tr></thead>
          <tbody>
            ${
              summary.products.length === 0
                ? '<tr><td colspan="5">Sin ventas registradas</td></tr>'
                : summary.products
                    .map(
                      (pr) => `<tr>
                  <td>${escapeHtml(pr.product_name)}</td>
                  <td>${escapeHtml(pr.category_name)}</td>
                  <td class="num">${pr.quantity}</td>
                  <td class="num">${pr.courtesy_quantity}</td>
                  <td class="num">${formatMoney(pr.revenue)}</td>
                </tr>`
                    )
                    .join('')
            }
          </tbody>
        </table>

        <h2>3. Consumo Total de Insumos</h2>
        <table class="print-table">
          <thead><tr><th>Insumo</th><th class="num">Por Ventas</th><th class="num">Mermas/Roturas</th><th class="num">Total Salido</th></tr></thead>
          <tbody>
            ${
              summary.ingredients.length === 0
                ? '<tr><td colspan="4">Sin consumo registrado</td></tr>'
                : summary.ingredients
                    .map(
                      (ing) => `<tr>
                  <td>${escapeHtml(ing.ingredient_name)}</td>
                  <td class="num">${formatQty(ing.sales_used, ing.unit)}</td>
                  <td class="num">${formatQty(ing.losses_used, ing.unit)}</td>
                  <td class="num"><strong>${formatQty(ing.total_used, ing.unit)}</strong></td>
                </tr>`
                    )
                    .join('')
            }
          </tbody>
        </table>

        ${
          counted.length > 0
            ? `
          <h2>4. Conteo Físico de Cierre (Diferencias)</h2>
          <table class="print-table">
            <thead><tr><th>Insumo</th><th class="num">Esperado</th><th class="num">Físico</th><th class="num">Diferencia</th></tr></thead>
            <tbody>
              ${counted
                .map(
                  (c) => `<tr>
                <td>${escapeHtml(c.ingredient_name)}</td>
                <td class="num">${formatQty(c.expected_stock, c.unit)}</td>
                <td class="num">${formatQty(c.physical_stock, c.unit)}</td>
                <td class="num"><strong>${c.difference > 0 ? '+' : ''}${formatQty(c.difference, c.unit)}</strong></td>
              </tr>`
                )
                .join('')}
            </tbody>
          </table>
        `
            : ''
        }
      </div>
    `;
    window.print();
  }

  function renderJornada() {
    const summary = state.viewedNightSummary || state.activeNight;
    const isViewingOpen = Boolean(summary && summary.night.status === 'open');
    const hasOpenNight = Boolean(state.activeNight && state.activeNight.night);

    const headerHtml = `
      <div class="section-bar">
        <div>
          <h2>Jornada Nocturna y Cierre de Caja</h2>
          ${
            summary
              ? `<div style="font-size:0.86rem;color:var(--text-muted);margin-top:2px;">
                  Viendo: <strong style="color:#fff;">${escapeHtml(summary.night.name)}</strong>
                  · ${isViewingOpen ? '<span style="color:#ffffff;font-weight:800;">● ABIERTA</span>' : '<span style="color:#fb7185;font-weight:800;">● CERRADA</span>'}
                  · Apertura ${formatDateTime(summary.night.opened_at)}
                </div>`
              : ''
          }
        </div>
        <div class="btn-group">
          ${!hasOpenNight ? `<button type="button" class="btn btn--success" id="btn-open-night">Abrir Noche</button>` : ''}
          ${
            summary
              ? `
            <button type="button" class="btn btn--info" id="btn-export-csv">Exportar CSV</button>
            <button type="button" class="btn btn--ghost" id="btn-print-night">Imprimir / PDF</button>
            ${isViewingOpen ? `<button type="button" class="btn btn--danger-solid" id="btn-close-night">Cerrar Noche</button>` : ''}
          `
              : ''
          }
        </div>
      </div>

      <div class="sub-tabs">
        <button type="button" class="sub-tab ${state.jornadaSubTab === 'resumen' ? 'active' : ''}" data-jsub="resumen">Resumen, Productos e Insumos</button>
        <button type="button" class="sub-tab ${state.jornadaSubTab === 'conteo' ? 'active' : ''}" data-jsub="conteo">Conteo Físico de Cierre</button>
        <button type="button" class="sub-tab ${state.jornadaSubTab === 'tickets' ? 'active' : ''}" data-jsub="tickets">Tickets (${summary ? summary.sales.length : 0})</button>
        <button type="button" class="sub-tab ${state.jornadaSubTab === 'historial' ? 'active' : ''}" data-jsub="historial">Historial de Noches</button>
      </div>
    `;

    let bodyHtml = '';

    if (state.jornadaSubTab === 'historial') {
      bodyHtml = `
        <div class="card">
          <div class="card-title">Historial de Jornadas Nocturnas</div>
          ${
            state.nightsList.length === 0
              ? `<p style="color:var(--text-muted);">Todavía no se registró ninguna jornada.</p>`
              : `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Jornada</th>
                    <th>Estado</th>
                    <th>Apertura</th>
                    <th>Cierre</th>
                    <th class="num">Tickets</th>
                    <th class="num">Recaudado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  ${state.nightsList
                    .map(
                      (n) => `
                    <tr>
                      <td><strong>${escapeHtml(n.name)}</strong></td>
                      <td>${n.status === 'open' ? '<span class="badge badge--ok">ABIERTA</span>' : '<span class="badge badge--muted">CERRADA</span>'}</td>
                      <td>${formatDateTime(n.opened_at)}</td>
                      <td>${formatDateTime(n.closed_at)}</td>
                      <td class="num">${n.completed_tickets}</td>
                      <td class="num"><strong>${formatMoney(n.revenue)}</strong></td>
                      <td>
                        <div class="btn-group">
                          <button type="button" class="btn btn--sm btn--primary" data-view-night="${n.id}">Ver Reporte</button>
                          <a class="btn btn--sm btn--ghost" href="/api/nights/${n.id}/export.csv" target="_blank">CSV</a>
                        </div>
                      </td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </div>
      `;
    } else if (!summary) {
      bodyHtml = `
        <div class="card" style="text-align:center;padding:42px 20px;">
          <h3 style="margin-bottom:8px;">No hay ninguna jornada activa</h3>
          <p style="color:var(--text-muted);margin-bottom:18px;">Abrí una noche (ej: ${escapeHtml(suggestNightName())}) para comenzar a operar la barra sin corte a medianoche.</p>
          <button type="button" class="btn btn--success btn--lg" id="btn-open-night-empty">Abrir Nueva Noche</button>
        </div>
      `;
    } else if (state.jornadaSubTab === 'resumen') {
      const p = summary.totals.payments;
      bodyHtml = `
        <div class="kpi-grid">
          <div class="kpi-card kpi-card--highlight">
            <div class="kpi-label">Total Vendido</div>
            <div class="kpi-value">${formatMoney(summary.totals.revenue)}</div>
            <div class="kpi-sub">${summary.totals.completed_tickets} tickets · ${summary.totals.voided_tickets} anulados</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Efectivo</div>
            <div class="kpi-value">${formatMoney(p.efectivo.total)}</div>
            <div class="kpi-sub">${p.efectivo.count} tickets · En caja: ${formatMoney(summary.totals.expected_cash_drawer)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Mercado Pago / QR</div>
            <div class="kpi-value">${formatMoney(p.mercadopago.total)}</div>
            <div class="kpi-sub">${p.mercadopago.count} tickets</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Cortesías</div>
            <div class="kpi-value">${p.cortesia.count}</div>
            <div class="kpi-sub">Valor carta: ${formatMoney(p.cortesia.nominal_total)}</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-title">Cantidad Vendida por Producto</div>
            ${
              summary.products.length === 0
                ? `<p style="color:var(--text-muted);">Sin ventas todavía en esta jornada.</p>`
                : `
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Producto</th>
                      <th class="num">Cant.</th>
                      <th class="num">Cortesías</th>
                      <th class="num">Recaudado</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${summary.products
                      .map(
                        (pr) => `
                      <tr>
                        <td><strong>${escapeHtml(pr.product_name)}</strong><div style="font-size:0.75rem;color:var(--text-muted);">${escapeHtml(pr.category_name)}</div></td>
                        <td class="num"><strong>${pr.quantity}</strong></td>
                        <td class="num">${pr.courtesy_quantity}</td>
                        <td class="num">${formatMoney(pr.revenue)}</td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
            }
          </div>

          <div class="card">
            <div class="card-title">Consumo Total de Insumos en la Noche</div>
            ${
              summary.ingredients.length === 0
                ? `<p style="color:var(--text-muted);">Todavía no hubo consumo de insumos.</p>`
                : `
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Insumo</th>
                      <th class="num">Ventas</th>
                      <th class="num">Mermas/Rot.</th>
                      <th class="num">Total Salido</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${summary.ingredients
                      .map(
                        (ing) => `
                      <tr>
                        <td><strong>${escapeHtml(ing.ingredient_name)}</strong></td>
                        <td class="num">${formatQtyShort(ing.sales_used, ing.unit)}</td>
                        <td class="num">${ing.losses_used > 0 ? formatQtyShort(ing.losses_used, ing.unit) : '—'}</td>
                        <td class="num"><strong>${formatQty(ing.total_used, ing.unit)}</strong></td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
            }
          </div>
        </div>
      `;
    } else if (state.jornadaSubTab === 'conteo') {
      bodyHtml = `
        <div class="card">
          <div class="card-title">
            <span>Conteo Físico de Cierre (Opcional)</span>
            <button type="button" class="btn btn--primary btn--sm" id="btn-save-physical">Guardar Conteo</button>
          </div>
          <p style="color:var(--text-muted);font-size:0.88rem;margin-bottom:14px;">
            Ingresá lo que quedó físicamente en barra (en <strong>ml</strong> o <strong>unidades</strong>) para detectar sobrantes o faltantes frente al stock esperado por el sistema.
          </p>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Insumo</th>
                  <th class="num">Esperado Sistema</th>
                  <th style="min-width:200px;">Stock Físico Real</th>
                  <th class="num">Diferencia</th>
                </tr>
              </thead>
              <tbody>
                ${summary.physicalCounts
                  .map((c) => {
                    const diffClass =
                      c.difference === null
                        ? ''
                        : c.difference > 0
                        ? 'diff-pos'
                        : c.difference < 0
                        ? 'diff-neg'
                        : 'diff-zero';
                    const diffLabel =
                      c.difference === null
                        ? 'Sin contar'
                        : c.difference === 0
                        ? 'Exacto (0)'
                        : `${c.difference > 0 ? '+' : ''}${formatQty(c.difference, c.unit)}`;
                    return `
                    <tr>
                      <td>
                        <strong>${escapeHtml(c.ingredient_name)}</strong>
                        <div style="font-size:0.75rem;color:var(--text-muted);">Unidad: ${escapeHtml(c.unit)} · Ref: ${escapeHtml(c.pack_label)} (${c.pack_size} ${c.unit})</div>
                      </td>
                      <td class="num">${formatQty(c.expected_stock, c.unit)}</td>
                      <td>
                        <div style="display:flex;gap:6px;align-items:center;">
                          <input type="number" step="any" min="0"
                            class="physical-input"
                            data-ing-id="${c.ingredient_id}"
                            data-expected="${c.expected_stock}"
                            data-unit="${escapeHtml(c.unit)}"
                            placeholder="Ej: ${c.expected_stock}"
                            value="${c.physical_stock !== null ? c.physical_stock : ''}" />
                          ${
                            c.pack_size > 1
                              ? `<button type="button" class="btn btn--ghost btn--sm" title="Calcular por ${escapeHtml(c.pack_label)}" data-calc-pack="${c.ingredient_id}" data-pack-size="${c.pack_size}" data-pack-label="${escapeHtml(c.pack_label)}">×${escapeHtml(c.pack_label.split(' ')[0])}</button>`
                              : ''
                          }
                        </div>
                      </td>
                      <td class="num ${diffClass}" id="diff-cell-${c.ingredient_id}">${diffLabel}</td>
                    </tr>
                  `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (state.jornadaSubTab === 'tickets') {
      bodyHtml = `
        <div class="card">
          <div class="card-title">Tickets de ${escapeHtml(summary.night.name)}</div>
          ${
            summary.sales.length === 0
              ? `<p style="color:var(--text-muted);">Sin tickets registrados.</p>`
              : `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Hora</th>
                    <th>Cajero</th>
                    <th>Detalle</th>
                    <th>Pago</th>
                    <th class="num">Total</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  ${summary.sales
                    .map(
                      (s) => `
                    <tr class="${s.status === 'voided' ? 'row-voided' : ''}">
                      <td><strong>#${s.ticket_number}</strong></td>
                      <td>${formatTime(s.created_at)}</td>
                      <td>${escapeHtml(s.user_name)}</td>
                      <td>
                        ${s.items.map((i) => `${i.quantity}x ${escapeHtml(i.product_name)}`).join(', ')}
                        ${s.note ? `<div style="font-size:0.76rem;color:#fbcfe8;">Nota: ${escapeHtml(s.note)}</div>` : ''}
                        ${s.void_reason ? `<div style="font-size:0.76rem;color:#fda4af;">Anulada por ${escapeHtml(s.voided_by_name)}: ${escapeHtml(s.void_reason)}</div>` : ''}
                      </td>
                      <td>${escapeHtml(PAYMENT_LABELS[s.payment_method] || s.payment_method)}</td>
                      <td class="num"><strong>${formatMoney(s.total)}</strong></td>
                      <td>
                        ${
                          s.status === 'voided'
                            ? `<span class="badge badge--danger">Anulada</span>`
                            : isViewingOpen
                            ? `<button type="button" class="btn btn--danger btn--sm" data-void-id="${s.id}" data-void-num="${s.ticket_number}">Anular</button>`
                            : `<span class="badge badge--ok">OK</span>`
                        }
                      </td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </div>
      `;
    }

    mainContent.innerHTML = headerHtml + bodyHtml;

    // Bind Jornada actions
    const openBtn = document.getElementById('btn-open-night') || document.getElementById('btn-open-night-empty');
    if (openBtn) openBtn.addEventListener('click', openNewNightModal);

    const closeBtn = document.getElementById('btn-close-night');
    if (closeBtn && summary) closeBtn.addEventListener('click', () => openCloseNightModal(summary));

    const printBtn = document.getElementById('btn-print-night');
    if (printBtn && summary) printBtn.addEventListener('click', () => printNightReport(summary));

    const csvBtn = document.getElementById('btn-export-csv');
    if (csvBtn && summary) {
      csvBtn.addEventListener('click', () => {
        downloadCsvForSummary(summary, state.settings.venue_name || 'LA MANSION 247');
      });
    }

    mainContent.querySelectorAll('[data-jsub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.jornadaSubTab = btn.dataset.jsub;
        if (state.jornadaSubTab === 'historial') loadNightsList().catch(() => {});
        renderJornada();
      });
    });

    mainContent.querySelectorAll('[data-view-night]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await apiFetch(`/api/nights/${btn.dataset.viewNight}/summary`);
          state.viewedNightSummary = res.summary;
          state.jornadaSubTab = 'resumen';
          renderJornada();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    mainContent.querySelectorAll('[data-void-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openVoidSaleModal(Number(btn.dataset.voidId), Number(btn.dataset.voidNum));
      });
    });

    // Live variance calculation for Physical Count
    mainContent.querySelectorAll('.physical-input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const ingId = inp.dataset.ingId;
        const expected = Number(inp.dataset.expected);
        const unit = inp.dataset.unit;
        const cell = document.getElementById(`diff-cell-${ingId}`);
        if (inp.value === '') {
          cell.className = 'num';
          cell.textContent = 'Sin contar';
          return;
        }
        const diff = Math.round((Number(inp.value) - expected) * 1000) / 1000;
        cell.className = `num ${diff > 0 ? 'diff-pos' : diff < 0 ? 'diff-neg' : 'diff-zero'}`;
        cell.textContent = diff === 0 ? 'Exacto (0)' : `${diff > 0 ? '+' : ''}${formatQty(diff, unit)}`;
      });
    });

    mainContent.querySelectorAll('[data-calc-pack]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ingId = btn.dataset.calcPack;
        const packSize = Number(btn.dataset.packSize);
        const packLabel = btn.dataset.packLabel;
        const qtyStr = window.prompt(`¿Cuántas unidades de "${packLabel}" quedaron? (se multiplicará por ${packSize})`);
        if (qtyStr === null || qtyStr.trim() === '') return;
        const packs = Number(qtyStr.replace(',', '.'));
        if (!Number.isFinite(packs) || packs < 0) return;
        const inp = mainContent.querySelector(`.physical-input[data-ing-id="${ingId}"]`);
        if (inp) {
          inp.value = String(Math.round(packs * packSize * 100) / 100);
          inp.dispatchEvent(new Event('input'));
        }
      });
    });

    const savePhysBtn = document.getElementById('btn-save-physical');
    if (savePhysBtn && summary) {
      savePhysBtn.addEventListener('click', async () => {
        const counts = [];
        mainContent.querySelectorAll('.physical-input').forEach((inp) => {
          counts.push({
            ingredient_id: Number(inp.dataset.ingId),
            physical_stock: inp.value === '' ? null : Number(inp.value)
          });
        });
        try {
          const res = await apiFetch(`/api/nights/${summary.night.id}/physical-count`, {
            method: 'POST',
            body: { counts }
          });
          state.viewedNightSummary = res.summary;
          if (state.activeNight && state.activeNight.night.id === summary.night.id) {
            state.activeNight = res.summary;
          }
          showToast('Conteo físico guardado', 'success');
          renderJornada();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  }

  // =========================================================
  // TAB 3: STOCK, REPOSICIÓN & MERMAS
  // =========================================================
  function openIngredientModal(existing = null) {
    openModal(
      `
      <div class="modal-header">
        <h3>${existing ? 'Editar Insumo' : 'Nuevo Insumo'}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <form id="form-ingredient">
        <div class="field">
          <label for="ing-name">Nombre del Insumo</label>
          <input id="ing-name" type="text" required value="${escapeHtml(existing ? existing.name : '')}" placeholder="Ej: Gin Beefeater, Agua Tónica" />
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ing-unit">Unidad de Medida</label>
            <select id="ing-unit">
              <option value="unidad" ${!existing || existing.unit === 'unidad' ? 'selected' : ''}>Unidad (latas, botellas, vasos)</option>
              <option value="ml" ${existing && existing.unit === 'ml' ? 'selected' : ''}>Mililitros (ml)</option>
            </select>
          </div>
          <div class="field">
            <label for="ing-min">Mínimo Alerta Stock Bajo</label>
            <input id="ing-min" type="number" step="any" min="0" required value="${existing ? existing.min_stock : 20}" />
          </div>
        </div>
        ${
          !existing
            ? `
          <div class="field">
            <label for="ing-stock">Stock Inicial</label>
            <input id="ing-stock" type="number" step="any" min="0" value="0" />
          </div>
        `
            : ''
        }
        <div class="grid-2">
          <div class="field">
            <label for="ing-pack-size">Equivalencia Envase/Pack (opcional)</label>
            <input id="ing-pack-size" type="number" step="any" min="1" value="${existing ? existing.pack_size : 1}" />
          </div>
          <div class="field">
            <label for="ing-pack-label">Etiqueta Envase/Pack</label>
            <input id="ing-pack-label" type="text" value="${escapeHtml(existing ? existing.pack_label : 'unidad')}" placeholder="Ej: botella 750ml, pack x24" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--primary">${existing ? 'Guardar Cambios' : 'Crear Insumo'}</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        box.querySelector('#form-ingredient').onsubmit = async (e) => {
          e.preventDefault();
          const payload = {
            name: box.querySelector('#ing-name').value.trim(),
            unit: box.querySelector('#ing-unit').value,
            min_stock: Number(box.querySelector('#ing-min').value || 0),
            pack_size: Number(box.querySelector('#ing-pack-size').value || 1),
            pack_label: box.querySelector('#ing-pack-label').value.trim() || 'unidad'
          };
          if (!existing) {
            payload.stock = Number(box.querySelector('#ing-stock').value || 0);
          }
          try {
            if (existing) {
              await apiFetch(`/api/ingredients/${existing.id}`, { method: 'PUT', body: payload });
              showToast('Insumo actualizado', 'success');
            } else {
              await apiFetch('/api/ingredients', { method: 'POST', body: payload });
              showToast('Insumo creado', 'success');
            }
            closeModal();
            await loadBootstrap(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function openRestockModal(ing) {
    openModal(
      `
      <div class="modal-header">
        <h3>Ingreso / Reposición: ${escapeHtml(ing.name)}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <p style="color:var(--text-muted);font-size:0.88rem;margin-bottom:14px;">
        Stock actual: <strong style="color:#fff;">${formatQty(ing.stock, ing.unit)}</strong>
      </p>
      <form id="form-restock">
        ${
          ing.pack_size > 1
            ? `
          <div class="field">
            <label for="restock-packs">Carga rápida por ${escapeHtml(ing.pack_label)} (${ing.pack_size} ${ing.unit} c/u)</label>
            <input id="restock-packs" type="number" step="any" min="0" placeholder="Ej: 4" />
          </div>
        `
            : ''
        }
        <div class="field">
          <label for="restock-qty">Cantidad total a ingresar (${escapeHtml(ing.unit)})</label>
          <input id="restock-qty" type="number" step="any" min="0.01" required placeholder="Ej: ${ing.pack_size}" />
        </div>
        <div class="field">
          <label for="restock-reason">Observación / Proveedor</label>
          <input id="restock-reason" type="text" value="Reposición de barra" />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--success">+ Ingresar Stock</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        const packsEl = box.querySelector('#restock-packs');
        const qtyEl = box.querySelector('#restock-qty');
        if (packsEl) {
          packsEl.addEventListener('input', () => {
            const v = Number(packsEl.value);
            if (Number.isFinite(v) && v > 0) {
              qtyEl.value = String(Math.round(v * ing.pack_size * 100) / 100);
            }
          });
        }
        box.querySelector('#form-restock').onsubmit = async (e) => {
          e.preventDefault();
          const quantity = Number(qtyEl.value);
          const reason = box.querySelector('#restock-reason').value.trim();
          try {
            await apiFetch(`/api/ingredients/${ing.id}/restock`, {
              method: 'POST',
              body: { quantity, reason }
            });
            closeModal();
            showToast(`Ingresado +${formatQty(quantity, ing.unit)} a ${ing.name}`, 'success');
            await loadBootstrap(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function openLossModal(ing) {
    openModal(
      `
      <div class="modal-header">
        <h3>Merma / Rotura / Cortesía: ${escapeHtml(ing.name)}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <p style="color:var(--text-muted);font-size:0.88rem;margin-bottom:14px;">
        Stock actual: <strong style="color:#fff;">${formatQty(ing.stock, ing.unit)}</strong> · Usuario registrado: <strong>${escapeHtml(state.user.name)}</strong>
      </p>
      <form id="form-loss">
        <div class="grid-2">
          <div class="field">
            <label for="loss-type">Tipo de Egreso</label>
            <select id="loss-type">
              <option value="breakage">Rotura / Caída</option>
              <option value="waste">Merma / Derrame</option>
              <option value="courtesy">Cortesía / Invitación (botella/insumo)</option>
            </select>
          </div>
          <div class="field">
            <label for="loss-qty">Cantidad a descontar (${escapeHtml(ing.unit)})</label>
            <input id="loss-qty" type="number" step="any" min="0.01" required placeholder="Ej: ${ing.pack_size}" />
          </div>
        </div>
        <div class="field">
          <label for="loss-reason">Motivo (obligatorio)</label>
          <input id="loss-reason" type="text" required placeholder="Ej: Se rompió 1 botella en barra 2, invitación mesa VIP" />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--danger-solid">Descontar del Stock</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        box.querySelector('#form-loss').onsubmit = async (e) => {
          e.preventDefault();
          const type = box.querySelector('#loss-type').value;
          const quantity = Number(box.querySelector('#loss-qty').value);
          const reason = box.querySelector('#loss-reason').value.trim();
          try {
            await apiFetch(`/api/ingredients/${ing.id}/loss`, {
              method: 'POST',
              body: { type, quantity, reason }
            });
            closeModal();
            showToast(`Descontado -${formatQty(quantity, ing.unit)} de ${ing.name}`, 'success');
            await loadBootstrap(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function renderStock() {
    const lowItems = state.ingredients.filter((i) => i.low_stock);
    const admin = isAdmin();

    mainContent.innerHTML = `
      <div class="section-bar">
        <h2>Insumos y Stock Real</h2>
        ${
          admin
            ? `<div class="btn-group">
                <button type="button" class="btn btn--primary" id="btn-new-ing">+ Nuevo Insumo</button>
              </div>`
            : `<span class="badge badge--info">Vista Solo Lectura (Barra)</span>`
        }
      </div>

      ${
        lowItems.length > 0
          ? `
        <div class="alert alert--warn" style="margin-top:0;margin-bottom:16px;">
          <strong>STOCK BAJO (${lowItems.length}):</strong>
          ${lowItems.map((i) => `${escapeHtml(i.name)} (${formatQtyShort(i.stock, i.unit)})`).join(' · ')}
        </div>
      `
          : ''
      }

      ${
        admin
          ? `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${state.stockSubTab === 'stock' ? 'active' : ''}" data-ssub="stock">Stock Actual (${state.ingredients.length})</button>
          <button type="button" class="sub-tab ${state.stockSubTab === 'movimientos' ? 'active' : ''}" data-ssub="movimientos">Historial de Movimientos</button>
        </div>
      `
          : ''
      }

      ${
        !admin || state.stockSubTab === 'stock'
          ? `
        <div class="card">
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Insumo</th>
                  <th class="num">Stock Real</th>
                  <th class="num">Mínimo Alerta</th>
                  <th>Estado</th>
                  ${admin ? '<th>Acciones</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${state.ingredients
                  .map((i) => {
                    const approxPacks =
                      i.pack_size > 1 ? `≈ ${(i.stock / i.pack_size).toFixed(1)} ${escapeHtml(i.pack_label)}` : '';
                    return `
                    <tr class="${i.low_stock ? 'row-low' : ''}">
                      <td>
                        <strong>${escapeHtml(i.name)}</strong>
                        ${approxPacks ? `<div style="font-size:0.76rem;color:var(--text-muted);">${approxPacks}</div>` : ''}
                      </td>
                      <td class="num"><strong>${formatQty(i.stock, i.unit)}</strong></td>
                      <td class="num">${formatQtyShort(i.min_stock, i.unit)}</td>
                      <td>
                        ${
                          i.stock <= 0
                            ? `<span class="badge badge--danger">SIN STOCK</span>`
                            : i.low_stock
                            ? `<span class="badge badge--warn">STOCK BAJO</span>`
                            : `<span class="badge badge--ok">OK</span>`
                        }
                      </td>
                      ${
                        admin
                          ? `
                        <td>
                          <div class="btn-group">
                            <button type="button" class="btn btn--success btn--sm" data-restock="${i.id}">+ Reponer</button>
                            <button type="button" class="btn btn--danger btn--sm" data-loss="${i.id}">− Merma</button>
                            <button type="button" class="btn btn--ghost btn--sm" data-edit-ing="${i.id}">Editar</button>
                          </div>
                        </td>
                      `
                          : ''
                      }
                    </tr>
                  `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
          : `
        <div class="card">
          <div class="card-title">Últimos Movimientos de Stock</div>
          ${
            state.movements.length === 0
              ? `<p style="color:var(--text-muted);">Sin movimientos registrados todavía.</p>`
              : `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Insumo</th>
                    <th>Tipo</th>
                    <th class="num">Movimiento</th>
                    <th class="num">Stock Final</th>
                    <th>Usuario / Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  ${state.movements
                    .map(
                      (m) => `
                    <tr>
                      <td>${formatDateTime(m.created_at)}</td>
                      <td><strong>${escapeHtml(m.ingredient_name)}</strong></td>
                      <td><span class="badge ${m.delta >= 0 ? 'badge--ok' : 'badge--warn'}">${escapeHtml(MOVEMENT_LABELS[m.type] || m.type)}</span></td>
                      <td class="num ${m.delta >= 0 ? 'diff-pos' : 'diff-neg'}">${m.delta > 0 ? '+' : ''}${formatQtyShort(m.delta, m.unit)}</td>
                      <td class="num">${formatQtyShort(m.stock_after, m.unit)}</td>
                      <td>
                        <strong>${escapeHtml(m.user_name)}</strong>
                        ${m.reason ? `<div style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(m.reason)}</div>` : ''}
                      </td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </div>
      `
      }
    `;

    const newBtn = document.getElementById('btn-new-ing');
    if (newBtn) newBtn.addEventListener('click', () => openIngredientModal(null));

    mainContent.querySelectorAll('[data-ssub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.stockSubTab = btn.dataset.ssub;
        if (state.stockSubTab === 'movimientos') loadMovements().catch(() => {});
        renderStock();
      });
    });

    const ingMap = new Map(state.ingredients.map((i) => [i.id, i]));
    mainContent.querySelectorAll('[data-restock]').forEach((btn) => {
      btn.addEventListener('click', () => openRestockModal(ingMap.get(Number(btn.dataset.restock))));
    });
    mainContent.querySelectorAll('[data-loss]').forEach((btn) => {
      btn.addEventListener('click', () => openLossModal(ingMap.get(Number(btn.dataset.loss))));
    });
    mainContent.querySelectorAll('[data-edit-ing]').forEach((btn) => {
      btn.addEventListener('click', () => openIngredientModal(ingMap.get(Number(btn.dataset.editIng))));
    });
  }

  // =========================================================
  // TAB 4 (ADMIN): CATÁLOGO, PRECIOS Y RECETAS
  // =========================================================
  function openCategoryModal(existing = null) {
    openModal(
      `
      <div class="modal-header">
        <h3>${existing ? 'Editar Categoría' : 'Nueva Categoría'}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <form id="form-cat">
        <div class="field">
          <label for="cat-name">Nombre</label>
          <input id="cat-name" type="text" required value="${escapeHtml(existing ? existing.name : '')}" placeholder="Ej: Botellas VIP, Shots, Energizantes" />
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="cat-color">Color en POS y Carta</label>
            <input id="cat-color" type="color" value="${escapeHtml(existing ? existing.color : '#B91C3C')}" style="height:44px;padding:4px;" />
          </div>
          <div class="field">
            <label for="cat-order">Orden</label>
            <input id="cat-order" type="number" value="${existing ? existing.sort_order : state.categories.length + 1}" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--primary">Guardar Categoría</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        box.querySelector('#form-cat').onsubmit = async (e) => {
          e.preventDefault();
          const payload = {
            name: box.querySelector('#cat-name').value.trim(),
            color: box.querySelector('#cat-color').value,
            sort_order: Number(box.querySelector('#cat-order').value || 0),
            is_active: true
          };
          try {
            if (existing) {
              await apiFetch(`/api/categories/${existing.id}`, { method: 'PUT', body: payload });
            } else {
              await apiFetch('/api/categories', { method: 'POST', body: payload });
            }
            closeModal();
            showToast('Categoría guardada (Carta actualizada)', 'success');
            await loadBootstrap(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function openProductModal(existing = null) {
    const isDirectInit = existing ? Boolean(existing.is_direct) : true;
    const currentIngId =
      existing && existing.recipe && existing.recipe[0]
        ? existing.recipe[0].ingredient_id
        : state.ingredients[0]
        ? state.ingredients[0].id
        : '';

    openModal(
      `
      <div class="modal-header">
        <h3>${existing ? 'Editar Producto' : 'Nuevo Producto'}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <form id="form-product">
        <div class="field">
          <label for="prod-name">Nombre del Producto (se muestra en POS y /carta)</label>
          <input id="prod-name" type="text" required value="${escapeHtml(existing ? existing.name : '')}" placeholder="Ej: Cerveza Corona / Gin Tonic" />
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="prod-cat">Sección en la Carta</label>
            <select id="prod-cat" required>
              ${state.categories
                .map(
                  (c) =>
                    `<option value="${c.id}" ${existing && existing.category_id === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="prod-price">Precio de Venta ($)</label>
            <input id="prod-price" type="number" min="0" step="100" required value="${existing ? existing.price : ''}" placeholder="15000" />
          </div>
        </div>

        <div class="field">
          <label for="prod-type">Control de Stock al vender</label>
          <select id="prod-type">
            <option value="direct" ${isDirectInit ? 'selected' : ''}>Botella / Lata — Descuenta 1 unidad automática del stock</option>
            <option value="prepared" ${!isDirectInit ? 'selected' : ''}>Trago preparado — NO descuenta stock automático</option>
          </select>
        </div>

        <div id="direct-stock-box" class="field ${isDirectInit ? '' : 'hidden'}">
          <label for="prod-direct-ing">Botella / Lata en Stock que descuenta (1 u por venta)</label>
          <select id="prod-direct-ing">
            <option value="">Sin vincular a stock</option>
            ${state.ingredients
              .map(
                (i) =>
                  `<option value="${i.id}" ${Number(currentIngId) === i.id ? 'selected' : ''}>${escapeHtml(i.name)} (stock actual: ${formatQtyShort(i.stock, i.unit)})</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--primary">${existing ? 'Guardar Cambios' : 'Crear Producto'}</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;

        const typeSel = box.querySelector('#prod-type');
        const catSel = box.querySelector('#prod-cat');
        const directBox = box.querySelector('#direct-stock-box');

        const syncDirectVisibility = () => {
          directBox.classList.toggle('hidden', typeSel.value !== 'direct');
        };
        typeSel.addEventListener('change', syncDirectVisibility);

        // Si elige categoría "Tragos", sugerir automáticamente "Trago preparado"
        catSel.addEventListener('change', () => {
          const cat = state.categories.find((c) => c.id === Number(catSel.value));
          if (cat && /trago/i.test(cat.name)) {
            typeSel.value = 'prepared';
          } else {
            typeSel.value = 'direct';
          }
          syncDirectVisibility();
        });

        box.querySelector('#form-product').onsubmit = async (e) => {
          e.preventDefault();
          const isDirect = typeSel.value === 'direct';
          const ingId = Number(box.querySelector('#prod-direct-ing').value || 0);
          const recipe = isDirect && ingId > 0 ? [{ ingredient_id: ingId, quantity: 1 }] : [];

          const payload = {
            name: box.querySelector('#prod-name').value.trim(),
            category_id: Number(catSel.value),
            price: Number(box.querySelector('#prod-price').value),
            is_direct: isDirect,
            recipe
          };
          try {
            if (existing) {
              await apiFetch(`/api/products/${existing.id}`, { method: 'PUT', body: payload });
              showToast('Producto actualizado (Carta sincronizada)', 'success');
            } else {
              await apiFetch('/api/products', { method: 'POST', body: payload });
              showToast('Producto creado y publicado en /carta', 'success');
            }
            closeModal();
            await loadBootstrap(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function renderCatalogo() {
    mainContent.innerHTML = `
      <div class="section-bar">
        <h2>Productos y Secciones de la Carta</h2>
        <div class="btn-group">
          <button type="button" class="btn btn--ghost" id="btn-new-cat">+ Nueva Sección</button>
          <button type="button" class="btn btn--primary" id="btn-new-prod">+ Nuevo Producto</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>Secciones en la Carta Pública (Ocultar / Agotado en 1 toque)</span>
          <a href="${escapeHtml(getCartaHref())}" target="_blank" rel="noopener" class="btn btn--ghost btn--sm">Ver Carta</a>
        </div>
        <div class="grid-2">
          ${state.categories
            .map((c) => {
              const isTragos = /trago/i.test(c.name);
              const count = state.products.filter((p) => p.category_id === c.id).length;
              return `
                <div style="padding:18px;border-radius:2px;background:rgba(255,255,255,0.03);border:1px solid ${isTragos ? 'rgba(179,25,56,0.55)' : 'var(--border)'};display:flex;flex-direction:column;gap:12px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <div style="display:flex;align-items:center;gap:10px;">
                      <span class="cat-dot" style="background:${escapeHtml(c.color)}"></span>
                      <div>
                        <strong style="font-size:1.05rem;">${escapeHtml(c.name)}</strong>
                        <div style="font-size:0.78rem;color:var(--text-muted);">
                          ${count} productos · ${isTragos ? 'Tragos preparados (sin descuento de stock)' : 'Botellas / Latas (descuento automático)'}
                        </div>
                      </div>
                    </div>
                    ${
                      !c.is_active
                        ? '<span class="badge badge--muted">OCULTA</span>'
                        : c.is_out_of_stock
                        ? '<span class="badge badge--danger">AGOTADA</span>'
                        : '<span class="badge badge--ok">VISIBLE</span>'
                    }
                  </div>
                  <div class="btn-group">
                    <button type="button" class="btn btn--sm ${c.is_active ? 'btn--ghost' : 'btn--success'}" data-cat-toggle-active="${c.id}">
                      ${c.is_active ? 'Ocultar sección' : 'Mostrar sección'}
                    </button>
                    <button type="button" class="btn btn--sm ${c.is_out_of_stock ? 'btn--success' : 'btn--danger'}" data-cat-toggle-out="${c.id}">
                      ${c.is_out_of_stock ? 'Marcar disponible' : 'Marcar agotado'}
                    </button>
                    <button type="button" class="btn btn--sm btn--ghost" data-edit-cat="${c.id}">Renombrar</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>Productos (cualquier cambio actualiza /carta al instante)</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Producto</th>
                <th>Sección</th>
                <th class="num">Precio</th>
                <th>Control de Stock</th>
                <th>Estado en /carta</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              ${state.products
                .map((p) => {
                  const cat = state.categories.find((c) => c.id === p.category_id);
                  const secHidden = cat && !cat.is_active;
                  const secOut = cat && cat.is_out_of_stock;
                  return `
                <tr>
                  <td><strong>${escapeHtml(p.name)}</strong></td>
                  <td>
                    <span class="badge ${p.is_direct ? 'badge--info' : 'badge--danger'}">
                      ${escapeHtml(p.category_name)}
                    </span>
                  </td>
                  <td class="num"><strong>${formatMoney(p.price)}</strong></td>
                  <td>
                    ${
                      p.is_direct
                        ? p.recipe.length > 0
                          ? `<span class="recipe-pill">Descuenta 1 u · ${escapeHtml(p.recipe[0].ingredient_name)}</span>`
                          : `<span style="color:var(--text-muted);font-size:0.8rem;">Sin vincular</span>`
                        : `<span style="color:var(--text-muted);font-size:0.82rem;">Preparado (no descuenta stock)</span>`
                    }
                  </td>
                  <td>
                    ${
                      !p.is_active || secHidden
                        ? '<span class="badge badge--muted">Oculto</span>'
                        : p.is_out_of_stock || secOut
                        ? '<span class="badge badge--danger">Agotado</span>'
                        : '<span class="badge badge--ok">Visible</span>'
                    }
                  </td>
                  <td>
                    <div class="btn-group">
                      <button type="button" class="btn btn--sm btn--primary" data-edit-prod="${p.id}">Editar</button>
                      <button type="button" class="btn btn--sm ${p.is_out_of_stock ? 'btn--success' : 'btn--danger'}" data-toggle-out="${p.id}">
                        ${p.is_out_of_stock ? 'Disponible' : 'Agotado'}
                      </button>
                      <button type="button" class="btn btn--sm btn--ghost" data-toggle-active="${p.id}">
                        ${p.is_active ? 'Ocultar' : 'Mostrar'}
                      </button>
                    </div>
                  </td>
                </tr>
              `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('btn-new-cat').onclick = () => openCategoryModal(null);
    document.getElementById('btn-new-prod').onclick = () => openProductModal(null);

    const catMap = new Map(state.categories.map((c) => [c.id, c]));
    const prodMap = new Map(state.products.map((p) => [p.id, p]));

    mainContent.querySelectorAll('[data-edit-cat]').forEach((btn) => {
      btn.onclick = () => openCategoryModal(catMap.get(Number(btn.dataset.editCat)));
    });

    mainContent.querySelectorAll('[data-cat-toggle-active]').forEach((btn) => {
      btn.onclick = async () => {
        const c = catMap.get(Number(btn.dataset.catToggleActive));
        try {
          await apiFetch(`/api/categories/${c.id}/status`, {
            method: 'PATCH',
            body: { is_active: !c.is_active }
          });
          showToast(
            !c.is_active ? `Sección "${c.name}" visible nuevamente en /carta` : `Sección "${c.name}" oculta en /carta`,
            'success'
          );
          await loadBootstrap(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    mainContent.querySelectorAll('[data-cat-toggle-out]').forEach((btn) => {
      btn.onclick = async () => {
        const c = catMap.get(Number(btn.dataset.catToggleOut));
        try {
          await apiFetch(`/api/categories/${c.id}/status`, {
            method: 'PATCH',
            body: { is_out_of_stock: !c.is_out_of_stock }
          });
          showToast(
            !c.is_out_of_stock
              ? `Sección "${c.name}" marcada como AGOTADA en /carta`
              : `Sección "${c.name}" habilitada como disponible`,
            'success'
          );
          await loadBootstrap(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    mainContent.querySelectorAll('[data-edit-prod]').forEach((btn) => {
      btn.onclick = () => openProductModal(prodMap.get(Number(btn.dataset.editProd)));
    });

    mainContent.querySelectorAll('[data-toggle-out]').forEach((btn) => {
      btn.onclick = async () => {
        const p = prodMap.get(Number(btn.dataset.toggleOut));
        try {
          await apiFetch(`/api/products/${p.id}/status`, {
            method: 'PATCH',
            body: { is_out_of_stock: !p.is_out_of_stock }
          });
          showToast(
            !p.is_out_of_stock ? `"${p.name}" marcado como Agotado en /carta` : `"${p.name}" disponible nuevamente`,
            'success'
          );
          await loadBootstrap(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    mainContent.querySelectorAll('[data-toggle-active]').forEach((btn) => {
      btn.onclick = async () => {
        const p = prodMap.get(Number(btn.dataset.toggleActive));
        try {
          await apiFetch(`/api/products/${p.id}/status`, {
            method: 'PATCH',
            body: { is_active: !p.is_active }
          });
          showToast(
            !p.is_active ? `"${p.name}" activado` : `"${p.name}" pausado (oculto en /carta)`,
            'success'
          );
          await loadBootstrap(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  }

  // =========================================================
  // TAB 5 (ADMIN): QR CARTA DE PRECIOS PÚBLICA
  // =========================================================
  function getCartaUrl() {
    const custom = (state.settings.public_base_url || '').trim().replace(/\/+$/, '');
    if (custom) return `${custom}/carta`;
    if (window.location.protocol === 'file:') return 'https://lamansion247.up.railway.app/carta';
    if (/\.github\.io$/i.test(window.location.hostname)) {
      return new URL('carta.html', window.location.href).href;
    }
    return `${window.location.origin}/carta`;
  }

  function downloadDataUrl(dataUrl, filename) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function openPaymentQrModal(amount) {
    const alias = state.settings.contact_mp_alias || '';
    const qrImg = state.settings.mp_qr_image || '';
    openModal(
      `
      <div class="modal-header">
        <h3>Pago con Mercado Pago / QR</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <div style="text-align:center;">
        ${amount > 0 ? `<div style="font-size:1.8rem;font-weight:900;color:#ffffff;margin-bottom:12px;">${formatMoney(amount)}</div>` : ''}
        ${
          qrImg
            ? `<div style="background:#fff;padding:16px;border-radius:2px;display:inline-block;margin-bottom:14px;border:2px solid #8f122c;">
                 <img src="${qrImg}" alt="QR Mercado Pago" style="max-width:260px;max-height:260px;display:block;" />
               </div>`
            : ''
        }
        ${
          alias
            ? `<div style="padding:12px 16px;border-radius:2px;background:#0a0a0d;border:1px solid rgba(179,25,56,0.45);font-size:1.05rem;">
                 <div style="font-size:0.75rem;color:var(--text-muted);text-transform:uppercase;font-weight:800;">Alias / CVU</div>
                 <strong style="color:#ffffff;letter-spacing:0.04em;">${escapeHtml(alias)}</strong>
               </div>`
            : ''
        }
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn--primary btn--block" id="btn-cancel-modal">Cerrar</button>
      </div>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
      }
    );
  }

  function renderQRSection() {
    const venue = state.settings.venue_name || 'LA MANSION 247';
    const cartaUrl = getCartaUrl();
    const mpQrImg = state.settings.mp_qr_image || '';
    const mpAlias = state.settings.contact_mp_alias || '';

    const contactPosterLine = [
      state.settings.contact_instagram ? `@${state.settings.contact_instagram.replace(/^@+/, '')}` : '',
      state.settings.contact_address || ''
    ]
      .filter(Boolean)
      .join(' · ');

    mainContent.innerHTML = `
      <div class="section-bar">
        <h2>QR Carta de Precios y QR de Pago</h2>
        <a href="${escapeHtml(getCartaHref())}" target="_blank" rel="noopener" class="btn btn--primary">Abrir Carta Pública</a>
      </div>

      <div class="qr-layout">
        <div class="qr-preview-box">
          <div class="qr-preview-title">${escapeHtml(venue)}</div>
          <canvas id="qr-canvas"></canvas>
          <div style="font-weight:800;font-size:0.9rem;">ESCANEÁ PARA VER LOS PRECIOS</div>
          <div class="qr-preview-url" id="qr-url-label">${escapeHtml(cartaUrl)}</div>
        </div>

        <div>
          <div class="card">
            <div class="card-title">1. QR de la Carta de Precios (Barra y Mesas)</div>
            <p style="color:var(--text-muted);font-size:0.9rem;margin-bottom:14px;">
              Este código QR apunta directamente a la carta pública en vivo (<code>/carta</code>), sin contraseña ni datos internos. Cada cambio de precio, producto o dato de contacto se actualiza al instante.
            </p>
            <div class="btn-group" style="margin-bottom:16px;">
              <button type="button" class="btn btn--primary" id="btn-dl-qr-png">Descargar QR PNG (Alta Calidad)</button>
              <button type="button" class="btn btn--success" id="btn-dl-poster-png">Descargar Cartel PNG (${escapeHtml(venue)})</button>
              <button type="button" class="btn btn--info" id="btn-print-poster">Imprimir Cartel / Mesa</button>
              <button type="button" class="btn btn--ghost" id="btn-copy-carta-url">Copiar Link</button>
            </div>
          </div>

          <div class="card">
            <div class="card-title">2. QR de Pago (Mercado Pago / Transferencia)</div>
            <p style="color:var(--text-muted);font-size:0.88rem;margin-bottom:14px;">
              Subí la imagen de tu QR de Mercado Pago (o generá uno pegando un link de cobro). Cuando en <strong>Barra</strong> elijan <strong>MP / QR</strong>, podrán mostrarlo en pantalla al instante.
            </p>
            <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center;">
              <div style="width:150px;height:150px;border-radius:2px;background:${mpQrImg ? '#fff' : '#0a0a0d'};border:1px solid var(--border);display:flex;align-items:center;justify-content:center;padding:8px;overflow:hidden;flex-shrink:0;">
                ${
                  mpQrImg
                    ? `<img src="${mpQrImg}" alt="QR de Pago" style="max-width:100%;max-height:100%;object-fit:contain;" />`
                    : `<span style="color:var(--text-muted);font-size:0.78rem;text-align:center;">Sin QR de pago cargado</span>`
                }
              </div>
              <div style="flex:1;min-width:220px;">
                <div class="field" style="margin-bottom:10px;">
                  <label for="mp-qr-file">Subir imagen de QR (PNG / JPG)</label>
                  <input id="mp-qr-file" type="file" accept="image/*" style="padding:8px;" />
                </div>
                <div class="field" style="margin-bottom:10px;">
                  <label for="mp-alias-quick">Alias / CVU Mercado Pago</label>
                  <input id="mp-alias-quick" type="text" value="${escapeHtml(mpAlias)}" placeholder="Ej: lamansion247.mp" />
                </div>
                <div class="btn-group">
                  <button type="button" class="btn btn--primary btn--sm" id="btn-save-mp-alias">Guardar Alias</button>
                  ${mpQrImg ? `<button type="button" class="btn btn--danger btn--sm" id="btn-clear-mp-qr">Quitar Imagen QR</button>` : ''}
                </div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-title">3. Configuración de la Carta Pública y Dominio</div>
            <form id="form-carta-settings">
              <div class="field">
                <label for="set-base-url">URL Pública Base (vacío usa el dominio actual de Railway)</label>
                <input id="set-base-url" type="url" value="${escapeHtml(state.settings.public_base_url || '')}" placeholder="https://lamansion247.up.railway.app" />
              </div>
              <div class="field">
                <label for="set-out-mode">Productos marcados como "Agotado" en /carta</label>
                <select id="set-out-mode">
                  <option value="badge" ${state.settings.public_out_of_stock_mode === 'badge' ? 'selected' : ''}>Mostrar con etiqueta "Agotado"</option>
                  <option value="hide" ${state.settings.public_out_of_stock_mode === 'hide' ? 'selected' : ''}>Ocultar automáticamente de la carta</option>
                </select>
              </div>
              <div class="field">
                <label class="inline-check">
                  <input id="set-auto-zero" type="checkbox" ${state.settings.auto_pause_zero_stock ? 'checked' : ''} />
                  <span>Marcar automáticamente como "Agotado" en /carta si un insumo de la receta llega a 0</span>
                </label>
              </div>
              <button type="submit" class="btn btn--primary">Guardar Configuración</button>
            </form>
          </div>
        </div>
      </div>
    `;

    const canvas = document.getElementById('qr-canvas');
    function drawPreview(urlStr) {
      try {
        window.MansionQR.renderToCanvas(canvas, urlStr, { size: 560, quietZone: 3 });
        document.getElementById('qr-url-label').textContent = urlStr;
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
    drawPreview(cartaUrl);

    document.getElementById('btn-dl-qr-png').onclick = () => {
      const url = getCartaUrl();
      const png = window.MansionQR.toDataURL(url, { size: 1200, quietZone: 4 });
      downloadDataUrl(png, 'QR_Carta_LA_MANSION_247.png');
      showToast('QR PNG descargado en alta resolución', 'success');
    };

    document.getElementById('btn-dl-poster-png').onclick = () => {
      const url = getCartaUrl();
      const png = window.MansionQR.renderBrandedPosterDataURL(
        url,
        state.settings.venue_name || 'LA MANSION 247',
        contactPosterLine
      );
      downloadDataUrl(png, 'Cartel_QR_LA_MANSION_247.png');
      showToast('Cartel PNG listo para imprimir', 'success');
    };

    document.getElementById('btn-print-poster').onclick = () => {
      const url = getCartaUrl();
      const qrImg = window.MansionQR.toDataURL(url, { size: 1000, quietZone: 3 });
      printRoot.innerHTML = `
        <div class="print-poster">
          <div class="poster-sub">BARRA · CARTA DE PRECIOS</div>
          <h1>${escapeHtml(state.settings.venue_name || 'LA MANSION 247')}</h1>
          <img src="${qrImg}" alt="QR Carta de Precios" />
          <div class="poster-cta">ESCANEÁ EL QR CON TU CELULAR</div>
          <div style="font-size:11pt;margin-top:6px;">Tragos, cervezas y precios actualizados al instante</div>
          ${contactPosterLine ? `<div style="font-size:10pt;font-weight:700;margin-top:8px;">${escapeHtml(contactPosterLine)}</div>` : ''}
          <div class="poster-url">${escapeHtml(url)}</div>
        </div>
      `;
      setTimeout(() => window.print(), 100);
    };

    document.getElementById('btn-copy-carta-url').onclick = async () => {
      try {
        await navigator.clipboard.writeText(getCartaUrl());
        showToast('Enlace copiado al portapapeles', 'success');
      } catch {
        showToast(getCartaUrl(), 'info');
      }
    };

    // Upload MP QR image
    const mpFileInput = document.getElementById('mp-qr-file');
    if (mpFileInput) {
      mpFileInput.addEventListener('change', () => {
        const file = mpFileInput.files && mpFileInput.files[0];
        if (!file) return;
        if (file.size > 2.5 * 1024 * 1024) {
          showToast('La imagen no puede superar los 2.5 MB', 'error');
          return;
        }
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            await apiFetch('/api/settings', {
              method: 'PUT',
              body: { mp_qr_image: String(reader.result || '') }
            });
            showToast('QR de Pago guardado correctamente', 'success');
            await loadBootstrap(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
        reader.readAsDataURL(file);
      });
    }

    const saveAliasBtn = document.getElementById('btn-save-mp-alias');
    if (saveAliasBtn) {
      saveAliasBtn.onclick = async () => {
        try {
          await apiFetch('/api/settings', {
            method: 'PUT',
            body: { contact_mp_alias: document.getElementById('mp-alias-quick').value.trim() }
          });
          showToast('Alias de Mercado Pago guardado', 'success');
          await loadBootstrap(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    const clearMpBtn = document.getElementById('btn-clear-mp-qr');
    if (clearMpBtn) {
      clearMpBtn.onclick = async () => {
        try {
          await apiFetch('/api/settings', { method: 'PUT', body: { mp_qr_image: '' } });
          showToast('Imagen de QR eliminada', 'info');
          await loadBootstrap(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    document.getElementById('form-carta-settings').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: {
            public_base_url: document.getElementById('set-base-url').value.trim(),
            public_out_of_stock_mode: document.getElementById('set-out-mode').value,
            auto_pause_zero_stock: document.getElementById('set-auto-zero').checked
          }
        });
        showToast('Configuración guardada', 'success');
        await loadBootstrap(true);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  // =========================================================
  // TAB 6 (ADMIN): DATOS Y CONTACTO DEL LOCAL
  // =========================================================
  function renderContactoSection() {
    const s = state.settings;
    const igClean = (s.contact_instagram || '').replace(/^@+/, '');
    const waDigits = (s.contact_whatsapp || '').replace(/\D+/g, '');

    mainContent.innerHTML = `
      <div class="section-bar">
        <h2>Datos del Local y Contacto</h2>
        <div class="btn-group">
          <button type="button" class="btn btn--info" id="btn-go-qr">Ver QR Carta y Pago</button>
          <a href="${escapeHtml(getCartaHref())}" target="_blank" rel="noopener" class="btn btn--primary">Ver en Carta Pública</a>
        </div>
      </div>

      <div class="grid-2" style="align-items:start;">
        <div class="card">
          <div class="card-title">Información visible para clientes</div>
          <p style="color:var(--text-muted);font-size:0.88rem;margin-bottom:16px;">
            Los datos que completes acá se muestran automáticamente en la <strong>Carta Pública (/carta)</strong> y en los carteles QR imprimibles.
          </p>
          <form id="form-contact-info">
            <div class="field">
              <label for="c-venue">Nombre del Boliche / Local</label>
              <input id="c-venue" type="text" required value="${escapeHtml(s.venue_name || 'LA MANSION 247')}" />
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="c-wa">WhatsApp / Teléfono</label>
                <input id="c-wa" type="text" value="${escapeHtml(s.contact_whatsapp || '')}" placeholder="Ej: +54 9 11 5555-1234" />
              </div>
              <div class="field">
                <label for="c-ig">Instagram</label>
                <input id="c-ig" type="text" value="${escapeHtml(s.contact_instagram || '')}" placeholder="Ej: @lamansion247" />
              </div>
            </div>
            <div class="field">
              <label for="c-addr">Dirección / Ubicación</label>
              <input id="c-addr" type="text" value="${escapeHtml(s.contact_address || '')}" placeholder="Ej: Av. Rivadavia 2470, Buenos Aires" />
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="c-hours">Días y Horarios</label>
                <input id="c-hours" type="text" value="${escapeHtml(s.contact_hours || '')}" placeholder="Ej: Vie y Sáb desde 00:00 hs" />
              </div>
              <div class="field">
                <label for="c-email">Email / Web (opcional)</label>
                <input id="c-email" type="text" value="${escapeHtml(s.contact_email || '')}" placeholder="Ej: contacto@lamansion247.com" />
              </div>
            </div>
            <div class="field">
              <label for="c-alias">Alias / CVU Mercado Pago (para cobros en barra)</label>
              <input id="c-alias" type="text" value="${escapeHtml(s.contact_mp_alias || '')}" placeholder="Ej: lamansion247.mp" />
            </div>
            <div class="field">
              <label for="c-note">Mensaje / Aviso en Carta Pública (opcional)</label>
              <textarea id="c-note" placeholder="Ej: Consultá por mesas VIP y cumpleaños por WhatsApp · Prohibida la venta de alcohol a menores de 18 años.">${escapeHtml(s.contact_note || '')}</textarea>
            </div>
            <button type="submit" class="btn btn--primary btn--lg btn--block">Guardar Datos de Contacto</button>
          </form>
        </div>

        <div class="card">
          <div class="card-title">Vista Previa en Carta Pública (/carta)</div>
          <div style="background:#070709;border:1px solid rgba(179,25,56,0.5);border-radius:2px;padding:22px;text-align:center;">
            <div style="font-family:var(--font-display);font-size:0.72rem;letter-spacing:0.24em;color:#ffffff;font-weight:600;margin-bottom:8px;">CONTACTO & REDES</div>
            <div style="font-family:var(--font-display);font-size:1.35rem;font-weight:700;letter-spacing:0.14em;margin-bottom:12px;color:#ffffff;">${escapeHtml(s.venue_name || 'LA MANSION 247')}</div>
            ${s.contact_note ? `<p style="color:#d4d4d8;font-size:0.88rem;margin-bottom:14px;">${escapeHtml(s.contact_note)}</p>` : ''}
            <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-bottom:12px;">
              ${waDigits ? `<span class="badge badge--ok" style="padding:7px 13px;font-size:0.76rem;">WhatsApp: ${escapeHtml(s.contact_whatsapp)}</span>` : ''}
              ${igClean ? `<span class="badge badge--danger" style="padding:7px 13px;font-size:0.76rem;">Instagram: @${escapeHtml(igClean)}</span>` : ''}
            </div>
            ${s.contact_address ? `<div style="color:#ffffff;font-size:0.86rem;margin-bottom:4px;">Dirección: ${escapeHtml(s.contact_address)}</div>` : ''}
            ${s.contact_hours ? `<div style="color:#a1a1aa;font-size:0.84rem;margin-bottom:4px;">Horarios: ${escapeHtml(s.contact_hours)}</div>` : ''}
            ${s.contact_email ? `<div style="color:#a1a1aa;font-size:0.84rem;">Email: ${escapeHtml(s.contact_email)}</div>` : ''}
            ${
              !waDigits && !igClean && !s.contact_address && !s.contact_hours && !s.contact_email && !s.contact_note
                ? `<div style="color:var(--text-muted);font-size:0.88rem;padding:12px 0;">Completá los datos del formulario para mostrarlos en la carta QR de tus clientes.</div>`
                : ''
            }
          </div>
          ${
            s.contact_mp_alias || s.mp_qr_image
              ? `
            <div style="margin-top:14px;padding:12px 14px;border-radius:2px;background:rgba(143,18,44,0.2);border:1px solid rgba(179,25,56,0.5);font-size:0.86rem;">
              <strong>Cobros MP en Barra:</strong>
              ${s.contact_mp_alias ? `Alias <code>${escapeHtml(s.contact_mp_alias)}</code>` : ''}
              ${s.mp_qr_image ? ' · Imagen QR cargada' : ' · Podés subir tu imagen de QR en la pestaña "QR Carta y Pago".'}
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    document.getElementById('btn-go-qr').onclick = () => switchTab('qr');

    document.getElementById('form-contact-info').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: {
            venue_name: document.getElementById('c-venue').value.trim(),
            contact_whatsapp: document.getElementById('c-wa').value.trim(),
            contact_instagram: document.getElementById('c-ig').value.trim(),
            contact_address: document.getElementById('c-addr').value.trim(),
            contact_hours: document.getElementById('c-hours').value.trim(),
            contact_email: document.getElementById('c-email').value.trim(),
            contact_mp_alias: document.getElementById('c-alias').value.trim(),
            contact_note: document.getElementById('c-note').value.trim()
          }
        });
        showToast('Datos de contacto guardados (Carta Pública actualizada)', 'success');
        await loadBootstrap(true);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  // =========================================================
  // TAB 6 (ADMIN): USUARIOS Y ROLES
  // =========================================================
  function openUserModal(existing = null) {
    openModal(
      `
      <div class="modal-header">
        <h3>${existing ? `Editar Usuario: ${escapeHtml(existing.username)}` : 'Nuevo Usuario'}</h3>
        <button type="button" class="btn btn--ghost btn--sm" id="modal-close-x">Cerrar</button>
      </div>
      <form id="form-user">
        ${
          !existing
            ? `
          <div class="field">
            <label for="u-username">Usuario (login)</label>
            <input id="u-username" type="text" required placeholder="ej: barra2" />
          </div>
        `
            : ''
        }
        <div class="grid-2">
          <div class="field">
            <label for="u-name">Nombre Visible</label>
            <input id="u-name" type="text" required value="${escapeHtml(existing ? existing.name : '')}" placeholder="Ej: Barra VIP" />
          </div>
          <div class="field">
            <label for="u-role">Rol</label>
            <select id="u-role">
              <option value="barra" ${!existing || existing.role === 'barra' ? 'selected' : ''}>Barra / Cajero</option>
              <option value="admin" ${existing && existing.role === 'admin' ? 'selected' : ''}>Admin / Dueño</option>
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="u-pass">${existing ? 'Nueva Contraseña (dejar vacío para no cambiar)' : 'Contraseña'}</label>
            <input id="u-pass" type="password" ${existing ? '' : 'required'} placeholder="••••••••" />
          </div>
          <div class="field">
            <label for="u-pin">${existing ? 'Nuevo PIN (4 dígitos, opcional)' : 'PIN Rápido (4 dígitos)'}</label>
            <input id="u-pin" type="text" inputmode="numeric" maxlength="8" placeholder="Ej: 4567" />
          </div>
        </div>
        ${
          existing
            ? `
          <div class="field">
            <label class="inline-check">
              <input id="u-active" type="checkbox" ${existing.is_active ? 'checked' : ''} />
              <span>Usuario activo (puede iniciar sesión)</span>
            </label>
          </div>
        `
            : ''
        }
        <div class="modal-actions">
          <button type="button" class="btn btn--ghost" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn--primary">Guardar</button>
        </div>
      </form>
    `,
      (box) => {
        box.querySelector('#modal-close-x').onclick = closeModal;
        box.querySelector('#btn-cancel-modal').onclick = closeModal;
        box.querySelector('#form-user').onsubmit = async (e) => {
          e.preventDefault();
          const payload = {
            name: box.querySelector('#u-name').value.trim(),
            role: box.querySelector('#u-role').value
          };
          const pass = box.querySelector('#u-pass').value;
          const pin = box.querySelector('#u-pin').value.trim();
          if (pass) payload.password = pass;
          if (!existing || pin) payload.pin = pin;
          if (!existing) {
            payload.username = box.querySelector('#u-username').value.trim().toLowerCase();
          } else {
            payload.is_active = box.querySelector('#u-active').checked;
          }
          try {
            if (existing) {
              await apiFetch(`/api/users/${existing.id}`, { method: 'PUT', body: payload });
              showToast('Usuario actualizado', 'success');
            } else {
              await apiFetch('/api/users', { method: 'POST', body: payload });
              showToast('Usuario creado', 'success');
            }
            closeModal();
            await loadUsersList();
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      }
    );
  }

  function renderUsuarios() {
    mainContent.innerHTML = `
      <div class="section-bar">
        <h2>Usuarios y Roles</h2>
        <button type="button" class="btn btn--primary" id="btn-new-user">+ Nuevo Usuario</button>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Nombre</th>
                <th>Rol</th>
                <th>PIN Rápido</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              ${state.usersList
                .map(
                  (u) => `
                <tr>
                  <td><strong>${escapeHtml(u.username)}</strong></td>
                  <td>${escapeHtml(u.name)}</td>
                  <td>${u.role === 'admin' ? '<span class="badge badge--warn">Admin / Dueño</span>' : '<span class="badge badge--info">Barra / Cajero</span>'}</td>
                  <td>${u.has_pin ? '<span class="badge badge--ok">Configurado</span>' : '<span class="badge badge--muted">Sin PIN</span>'}</td>
                  <td>${u.is_active ? '<span class="badge badge--ok">Activo</span>' : '<span class="badge badge--danger">Desactivado</span>'}</td>
                  <td>
                    <button type="button" class="btn btn--sm btn--ghost" data-edit-user="${u.id}">Editar / Cambiar PIN</button>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('btn-new-user').onclick = () => openUserModal(null);
    const uMap = new Map(state.usersList.map((u) => [u.id, u]));
    mainContent.querySelectorAll('[data-edit-user]').forEach((btn) => {
      btn.onclick = () => openUserModal(uMap.get(Number(btn.dataset.editUser)));
    });
  }

  // Exponer controlador para el Manual Interactivo paso a paso
  window.MansionApp = {
    async navigateTo(role, tab) {
      if (role && getOperatorRole() !== role) {
        setOperatorRole(role);
        state.activeTab = tab || (role === 'admin' ? 'jornada' : 'pos');
        await loadBootstrap(false);
        if (role === 'admin' && state.activeTab === 'jornada') {
          loadNightsList().catch(() => {});
        }
        return;
      }
      if (tab && state.activeTab !== tab) {
        await switchTab(tab);
      }
    },
    getCurrentState() {
      return { role: getOperatorRole(), tab: state.activeTab };
    }
  };

  // =========================================================
  // INIT (ACCESO DIRECTO SIN CONTRASEÑAS)
  // =========================================================
  async function init() {
    try {
      await enterApp();
      if (window.MansionTour) {
        window.MansionTour.maybeStartFirstTime();
      }
    } catch (err) {
      showToast(err.message || 'Error al inicializar el sistema', 'error');
    }
  }

  init();
})();
