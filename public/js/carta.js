(function () {
  'use strict';

  const { formatMoney, escapeHtml, apiFetch, isFileMode, STORAGE_KEY } = window.MansionAPI;
  const venueTitleEl = document.getElementById('venue-name');
  const footerVenueEl = document.getElementById('footer-venue');
  const navEl = document.getElementById('cat-nav');
  const contentEl = document.getElementById('carta-content');

  let cartaData = null;
  let selectedCatId = 'all';

  function render() {
    if (!cartaData) return;
    const venue = cartaData.venueName || 'LA MANSION 247';
    document.title = `${venue} — Carta de Precios`;
    venueTitleEl.textContent = venue;
    footerVenueEl.textContent = venue;

    const cats = cartaData.categories || [];
    if (selectedCatId !== 'all' && !cats.some((c) => String(c.id) === String(selectedCatId))) {
      selectedCatId = 'all';
    }

    if (cats.length > 1) {
      navEl.innerHTML = [
        `<button type="button" class="cat-pill ${selectedCatId === 'all' ? 'active' : ''}" data-cat="all">Todo</button>`,
        ...cats.map(
          (c) =>
            `<button type="button" class="cat-pill ${String(selectedCatId) === String(c.id) ? 'active' : ''}" data-cat="${c.id}">${escapeHtml(c.name)}</button>`
        )
      ].join('');
    } else {
      navEl.innerHTML = '';
    }

    const visibleCats =
      selectedCatId === 'all' ? cats : cats.filter((c) => String(c.id) === String(selectedCatId));

    if (visibleCats.length === 0) {
      contentEl.innerHTML = `
        <div class="empty-card">
          <p>La carta se está actualizando en este momento.</p>
        </div>
      `;
      return;
    }

    const contact = cartaData.contact || {};
    const igClean = (contact.instagram || '').replace(/^@+/, '');
    const waDigits = (contact.whatsapp || '').replace(/\D+/g, '');
    const hasContact = Boolean(
      waDigits || igClean || contact.address || contact.hours || contact.email || contact.note
    );

    const contactHtml = hasContact
      ? `
      <section class="contact-card">
        <div class="contact-kicker">CONTACTO & REDES</div>
        ${contact.note ? `<p class="contact-note">${escapeHtml(contact.note)}</p>` : ''}
        ${
          waDigits || igClean
            ? `
          <div class="contact-actions">
            ${
              waDigits
                ? `<a class="contact-btn contact-btn--wa" href="https://wa.me/${encodeURIComponent(waDigits)}" target="_blank" rel="noopener">WhatsApp</a>`
                : ''
            }
            ${
              igClean
                ? `<a class="contact-btn contact-btn--ig" href="https://instagram.com/${encodeURIComponent(igClean)}" target="_blank" rel="noopener">Instagram @${escapeHtml(igClean)}</a>`
                : ''
            }
          </div>
        `
            : ''
        }
        <div class="contact-meta">
          ${contact.address ? `<div>Dirección: ${escapeHtml(contact.address)}</div>` : ''}
          ${contact.hours ? `<div>Horarios: ${escapeHtml(contact.hours)}</div>` : ''}
          ${contact.email ? `<div>Email: ${escapeHtml(contact.email)}</div>` : ''}
        </div>
      </section>
    `
      : '';

    contentEl.innerHTML =
      visibleCats
        .map(
          (cat) => `
      <section class="menu-section">
        <div class="section-header">
          <span class="section-accent" style="background:${escapeHtml(cat.color || '#B91C3C')}"></span>
          <h2 class="section-title">${escapeHtml(cat.name)}</h2>
          ${cat.sectionOutOfStock ? '<span class="section-out-badge">Agotado</span>' : ''}
        </div>
        <ul class="menu-list">
          ${cat.items
            .map(
              (item) => `
            <li class="menu-item ${item.available ? '' : 'menu-item--out'}">
              <div class="item-left">
                <span class="item-name">${escapeHtml(item.name)}</span>
                ${item.available ? '' : '<span class="item-out-badge">Agotado</span>'}
              </div>
              <span class="item-price">${formatMoney(item.price)}</span>
            </li>
          `
            )
            .join('')}
        </ul>
      </section>
    `
        )
        .join('') + contactHtml;
  }

  navEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-pill');
    if (!btn) return;
    selectedCatId = btn.dataset.cat;
    render();
  });

  async function loadCarta() {
    try {
      cartaData = await apiFetch('/api/public/carta');
      render();
    } catch {
      if (!cartaData) {
        contentEl.innerHTML = `
          <div class="empty-card">
            <p>No pudimos cargar la carta. Recargá la página para reintentar.</p>
          </div>
        `;
      }
    }
  }

  // Real-time sync: SSE en servidor / storage event en modo local file://
  function connectEvents() {
    if (isFileMode) {
      window.addEventListener('storage', (e) => {
        if (e.key === STORAGE_KEY) loadCarta();
      });
      return;
    }
    try {
      const es = new EventSource('/api/public/events');
      es.addEventListener('carta_updated', () => {
        loadCarta();
      });
    } catch {}
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadCarta();
  });

  loadCarta();
  connectEvents();
})();
