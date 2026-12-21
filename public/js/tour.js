(function (global) {
  'use strict';

  const TOUR_SEEN_KEY = 'mansion247_tour_seen_v1';

  const STEPS = [
    {
      role: 'admin',
      tab: 'jornada',
      selector: '.role-switcher',
      title: '1. Selector Admin y Barra',
      body:
        'Desde estos dos botones alternás el modo de trabajo sin contraseñas:\n\n' +
        '• Admin: controla caja, apertura y cierre de noche, stock, precios, secciones de la carta, QR y contacto.\n' +
        '• Barra: abre el Punto de Venta táctil para anotar ventas rápido en la barra y ver tus ventas de la noche.'
    },
    {
      role: 'admin',
      tab: 'jornada',
      selector: '#night-status-pill',
      title: '2. Estado de la Jornada Nocturna',
      body:
        'El sistema trabaja por Jornada / Noche (no corta a las 00:00).\n\n' +
        '• Cuando está en blanco indica la noche actualmente abierta.\n' +
        '• Si dice "Sin noche abierta", primero abrí la jornada para que la barra pueda registrar ventas.'
    },
    {
      role: 'admin',
      tab: 'jornada',
      selector: '.section-bar',
      title: '3. Jornada y Caja (Botones principales)',
      body:
        'Aquí administrás toda la caja de la noche:\n\n' +
        '• Abrir Noche: inicia una nueva jornada (ej. Noche Sábado 20/12) con caja inicial opcional.\n' +
        '• Exportar CSV / Imprimir / PDF: descarga o imprime el cierre completo por medio de pago, productos y consumo.\n' +
        '• Cerrar Noche: finaliza la jornada y permite aplicar el Conteo Físico de Cierre para ver sobrantes o faltantes.'
    },
    {
      role: 'admin',
      tab: 'stock',
      selector: '#main-content .card',
      title: '4. Stock Barra (Reposición y Mermas)',
      body:
        'Solo las Botellas y Latas descuentan stock automáticamente al venderse. En esta sección tenés:\n\n' +
        '• + Nuevo Insumo: agrega nuevas botellas o latas al inventario.\n' +
        '• + Reponer: suma stock ingresado (por unidades o packs).\n' +
        '• - Merma: descuenta roturas, derrames o cortesías con motivo obligatorio.\n' +
        '• Editar: cambia el mínimo de alerta para el aviso de Stock Bajo.\n' +
        '• Historial de Movimientos: muestra cada ingreso, venta, anulación y merma.'
    },
    {
      role: 'admin',
      tab: 'catalogo',
      selector: '#main-content .card',
      title: '5. Productos y Secciones de la Carta',
      body:
        'La carta pública se divide en dos secciones: Botellas y Latas (descuenta stock automático) y Tragos (preparados, sin descuento de stock).\n\n' +
        '• Ocultar sección / Mostrar sección: oculta o vuelve a mostrar toda la sección de Tragos en la carta pública.\n' +
        '• Marcar agotado / Marcar disponible: coloca la etiqueta AGOTADO en toda la sección de Tragos o en un producto individual.\n' +
        '• Editar / + Nuevo Producto: modifica precios, nombres o agrega tragos y botellas con actualización instantánea en la carta.'
    },
    {
      role: 'admin',
      tab: 'qr',
      selector: '.qr-preview-box',
      title: '6. QR de la Carta Pública y QR de Pago',
      body:
        'En esta sección generás y descargás los códigos QR:\n\n' +
        '• Descargar QR PNG / Cartel PNG / Imprimir Cartel: genera el QR de alta calidad apuntando a tu carta pública (/carta) listo para mesas y barra.\n' +
        '• QR de Pago (Mercado Pago): permite subir la imagen de tu QR de cobro y cargar tu Alias para mostrarlo en la barra cuando cobren por MP / QR.'
    },
    {
      role: 'admin',
      tab: 'contacto',
      selector: '#form-contact-info',
      title: '7. Datos y Contacto del Local',
      body:
        'Completá el nombre del local, WhatsApp, Instagram, dirección, horarios, email, Alias de Mercado Pago y un aviso opcional.\n\n' +
        '• Al tocar Guardar Datos de Contacto, esa información aparece automáticamente en la Carta Pública y en los carteles QR.'
    },
    {
      role: 'barra',
      tab: 'pos',
      selector: '.pos-grid',
      title: '8. Modo Barra (POS): Cómo Anotar una Venta',
      body:
        'En la vista Barra se registran todas las ventas en segundos:\n\n' +
        '• Usá los filtros superiores (Todos, Botellas y Latas, Tragos) para ubicar más rápido cada bebida.\n' +
        '• Tocá una vez cualquier producto para agregar 1 unidad al Ticket Actual.\n' +
        '• Si volvés a tocar el mismo producto, suma otra unidad automáticamente (verás el contador en la esquina de la tarjeta).'
    },
    {
      role: 'barra',
      tab: 'pos',
      selector: '.ticket-panel',
      title: '9. Ticket Actual: Cómo Sumar, Restar y Limpiar',
      body:
        'Dentro del Ticket Actual controlás las cantidades antes de cobrar:\n\n' +
        '• Botón "+": suma 1 unidad más de ese producto.\n' +
        '• Botón "-": resta 1 unidad (si llega a 0, quita el producto del ticket).\n' +
        '• Botón "Limpiar": borra todo el ticket actual de una sola vez para empezar de cero.'
    },
    {
      role: 'barra',
      tab: 'pos',
      selector: '.payment-grid',
      title: '10. Medio de Pago, Confirmar y Anular Venta',
      body:
        'Elegí cómo paga el cliente y cerrá la venta en un clic:\n\n' +
        '• Efectivo o MP / QR: suma el importe al total de la caja (con MP / QR aparece el botón Ver QR / Alias si lo cargaste en Admin).\n' +
        '• Cortesía / Invitación: registra la entrega en $0 con motivo opcional.\n' +
        '• CONFIRMAR VENTA: guarda el ticket, suma a la jornada y descuenta automáticamente botellas o latas.\n' +
        '• Anular (en Último ticket): revierte la última venta con motivo obligatorio y devuelve el stock descontado.'
    },
    {
      role: 'admin',
      tab: 'jornada',
      selector: '#btn-open-manual',
      title: '11. Carta Pública y Botón Manual',
      body:
        'Desde "Carta Pública" podés abrir en cualquier momento el menú tal como lo ven los clientes al escanear el QR.\n\n' +
        'Este manual no volverá a abrirse solo. Cuando necesites consultarlo nuevamente, hacé clic en este botón "Manual" en la esquina superior derecha.'
    }
  ];

  let active = false;
  let stepIndex = 0;
  let initialState = null;

  let backdropEl = null;
  let spotlightEl = null;
  let balloonEl = null;

  function ensureElements() {
    if (backdropEl) return;

    backdropEl = document.createElement('div');
    backdropEl.id = 'tour-backdrop';
    backdropEl.className = 'tour-backdrop hidden';

    spotlightEl = document.createElement('div');
    spotlightEl.id = 'tour-spotlight';
    spotlightEl.className = 'tour-spotlight hidden';

    balloonEl = document.createElement('div');
    balloonEl.id = 'tour-balloon';
    balloonEl.className = 'tour-balloon hidden';
    balloonEl.setAttribute('role', 'dialog');
    balloonEl.setAttribute('aria-modal', 'true');

    document.body.appendChild(backdropEl);
    document.body.appendChild(spotlightEl);
    document.body.appendChild(balloonEl);

    backdropEl.addEventListener('click', () => finishTour(true));
    window.addEventListener('resize', positionCurrentStep);
    window.addEventListener('scroll', positionCurrentStep, true);
    document.addEventListener('keydown', (e) => {
      if (!active) return;
      if (e.key === 'Escape') finishTour(true);
      else if (e.key === 'ArrowRight') nextStep();
      else if (e.key === 'ArrowLeft') prevStep();
    });
  }

  function markSeen() {
    try {
      localStorage.setItem(TOUR_SEEN_KEY, '1');
    } catch {}
  }

  function hasSeen() {
    try {
      return localStorage.getItem(TOUR_SEEN_KEY) === '1';
    } catch {
      return false;
    }
  }

  function formatBodyHtml(text) {
    const escaped = window.MansionAPI.escapeHtml(text);
    return escaped
      .split('\n\n')
      .map((para) => {
        if (para.includes('\n• ') || para.startsWith('• ')) {
          const items = para
            .split('\n')
            .map((line) => line.replace(/^•\s*/, '').trim())
            .filter(Boolean);
          return `<ul class="tour-list">${items.map((it) => `<li>${it}</li>`).join('')}</ul>`;
        }
        return `<p class="tour-para">${para.replace(/\n/g, '<br/>')}</p>`;
      })
      .join('');
  }

  function findTarget(selector) {
    if (!selector) return null;
    const el = document.querySelector(selector);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return el;
  }

  function positionBalloon(target) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 10;

    if (!target) {
      spotlightEl.classList.add('hidden');
      balloonEl.dataset.placement = 'center';
      const bw = Math.min(440, vw - 28);
      balloonEl.style.width = bw + 'px';
      balloonEl.style.left = Math.max(14, (vw - bw) / 2) + 'px';
      balloonEl.style.top = Math.max(24, (vh - balloonEl.offsetHeight) / 2) + 'px';
      return;
    }

    const r = target.getBoundingClientRect();
    const sx = Math.max(4, r.left - 6);
    const sy = Math.max(4, r.top - 6);
    const sw = Math.min(vw - sx - 4, r.width + 12);
    const sh = Math.min(vh - sy - 4, r.height + 12);

    spotlightEl.classList.remove('hidden');
    spotlightEl.style.left = sx + 'px';
    spotlightEl.style.top = sy + 'px';
    spotlightEl.style.width = sw + 'px';
    spotlightEl.style.height = sh + 'px';

    const bw = Math.min(420, vw - 24);
    balloonEl.style.width = bw + 'px';
    const bh = balloonEl.offsetHeight || 240;

    const spaceBelow = vh - (r.bottom + pad);
    const spaceAbove = r.top - pad;
    const spaceRight = vw - (r.right + pad);
    const spaceLeft = r.left - pad;

    let left = r.left + r.width / 2 - bw / 2;
    let top = r.bottom + 14;
    let placement = 'bottom';

    if (spaceBelow >= bh + 18) {
      placement = 'bottom';
      top = r.bottom + 14;
      left = r.left + r.width / 2 - bw / 2;
    } else if (spaceAbove >= bh + 18) {
      placement = 'top';
      top = r.top - bh - 14;
      left = r.left + r.width / 2 - bw / 2;
    } else if (spaceLeft >= bw + 20) {
      placement = 'left';
      left = r.left - bw - 14;
      top = r.top + r.height / 2 - bh / 2;
    } else if (spaceRight >= bw + 20) {
      placement = 'right';
      left = r.right + 14;
      top = r.top + r.height / 2 - bh / 2;
    } else {
      placement = 'bottom';
      top = Math.min(vh - bh - 14, Math.max(14, r.bottom + 12));
      left = (vw - bw) / 2;
    }

    left = Math.max(12, Math.min(vw - bw - 12, left));
    top = Math.max(12, Math.min(vh - bh - 12, top));

    balloonEl.dataset.placement = placement;
    balloonEl.style.left = Math.round(left) + 'px';
    balloonEl.style.top = Math.round(top) + 'px';

    // Align pointer arrow toward the center of the target element
    const arrow = balloonEl.querySelector('.tour-arrow');
    if (arrow) {
      if (placement === 'bottom' || placement === 'top') {
        const targetCenterX = r.left + r.width / 2;
        const arrowX = Math.max(22, Math.min(bw - 22, targetCenterX - left));
        arrow.style.left = Math.round(arrowX) + 'px';
        arrow.style.top = '';
      } else {
        const targetCenterY = r.top + r.height / 2;
        const arrowY = Math.max(22, Math.min(bh - 22, targetCenterY - top));
        arrow.style.top = Math.round(arrowY) + 'px';
        arrow.style.left = '';
      }
    }
  }

  function positionCurrentStep() {
    if (!active) return;
    const step = STEPS[stepIndex];
    if (!step) return;
    const target = findTarget(step.selector);
    positionBalloon(target);
  }

  async function renderStep() {
    const step = STEPS[stepIndex];
    if (!step) return;

    if (window.MansionApp && typeof window.MansionApp.navigateTo === 'function') {
      await window.MansionApp.navigateTo(step.role, step.tab);
    }

    // Small delay for DOM layout
    await new Promise((r) => setTimeout(r, 80));

    const target = findTarget(step.selector);
    if (target) {
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      } catch {}
    }

    await new Promise((r) => setTimeout(r, 140));

    const pct = Math.round(((stepIndex + 1) / STEPS.length) * 100);
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === STEPS.length - 1;

    balloonEl.innerHTML = `
      <span class="tour-arrow" aria-hidden="true"></span>
      <div class="tour-head">
        <span class="tour-counter">Paso ${stepIndex + 1} de ${STEPS.length}</span>
        <button type="button" class="tour-close" id="tour-btn-close">Cerrar</button>
      </div>
      <div class="tour-progress"><span style="width:${pct}%"></span></div>
      <h3 class="tour-title">${window.MansionAPI.escapeHtml(step.title)}</h3>
      <div class="tour-body">${formatBodyHtml(step.body)}</div>
      <div class="tour-footer">
        <button type="button" class="btn btn--ghost btn--sm" id="tour-btn-prev" ${isFirst ? 'disabled' : ''}>Anterior</button>
        <button type="button" class="btn btn--primary btn--sm" id="tour-btn-next">${isLast ? 'Finalizar' : 'Siguiente'}</button>
      </div>
    `;

    backdropEl.classList.remove('hidden');
    balloonEl.classList.remove('hidden');

    balloonEl.querySelector('#tour-btn-close').onclick = () => finishTour(true);
    balloonEl.querySelector('#tour-btn-prev').onclick = prevStep;
    balloonEl.querySelector('#tour-btn-next').onclick = () => {
      if (isLast) finishTour(true);
      else nextStep();
    };

    positionBalloon(findTarget(step.selector));
  }

  function nextStep() {
    if (stepIndex < STEPS.length - 1) {
      stepIndex++;
      renderStep();
    } else {
      finishTour(true);
    }
  }

  function prevStep() {
    if (stepIndex > 0) {
      stepIndex--;
      renderStep();
    }
  }

  async function startTour() {
    ensureElements();
    if (window.MansionApp && typeof window.MansionApp.getCurrentState === 'function') {
      initialState = window.MansionApp.getCurrentState();
    }
    active = true;
    stepIndex = 0;
    await renderStep();
  }

  async function finishTour(restoreView) {
    active = false;
    markSeen();
    if (backdropEl) backdropEl.classList.add('hidden');
    if (spotlightEl) spotlightEl.classList.add('hidden');
    if (balloonEl) balloonEl.classList.add('hidden');

    if (restoreView && initialState && window.MansionApp && typeof window.MansionApp.navigateTo === 'function') {
      await window.MansionApp.navigateTo(initialState.role, initialState.tab);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    initialState = null;
  }

  function maybeStartFirstTime() {
    if (!hasSeen()) {
      setTimeout(() => {
        startTour();
      }, 350);
    }
  }

  // Wire small top-right "Manual" button
  const manualBtn = document.getElementById('btn-open-manual');
  if (manualBtn) {
    manualBtn.addEventListener('click', () => {
      startTour();
    });
  }

  global.MansionTour = {
    startTour,
    maybeStartFirstTime
  };
})(window);
