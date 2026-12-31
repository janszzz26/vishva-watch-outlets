/* ============================================================================
 * VISHVA WATCH OUTLET — Kuala Lumpur, Malaysia
 * Interactive Application Controller (Zero-dependency, file:// compatible)
 * ============================================================================ */
(function () {
  'use strict';

  const DATA = window.VWO_DATA;
  const QR = window.VWO_QR;

  const STORAGE_KEYS = {
    bag: 'vwo_bag_v1',
    wishlist: 'vwo_wishlist_v1',
    shipments: 'vwo_shipments_v1',
    sells: 'vwo_sells_v1',
    promo: 'vwo_promo_v1'
  };

  // ------------------------- Helpers -------------------------
  const fmtRM = (n) => 'RM ' + Math.round(Number(n) || 0).toLocaleString('en-MY');
  const fmtRM2 = (n) => 'RM ' + (Number(n) || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const escapeHTML = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const loadJSON = (k, fallback) => {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  };

  function nowMYT() {
    try {
      return new Intl.DateTimeFormat('en-MY', {
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: true,
        timeZone: 'Asia/Kuala_Lumpur'
      }).format(new Date()) + ' MYT';
    } catch (e) {
      return new Date().toLocaleString() + ' MYT';
    }
  }

  function showToast(msg) {
    const c = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(16px)';
      el.style.transition = 'all 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  function copyText(txt, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => showToast((label || 'Copied') + ': ' + txt)).catch(() => fallbackCopy(txt, label));
    } else {
      fallbackCopy(txt, label);
    }
  }

  function fallbackCopy(txt, label) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
    showToast((label || 'Copied') + ': ' + txt);
  }

  // ------------------------- App State -------------------------
  const state = {
    view: 'home',
    category: 'All',
    condition: 'All',
    search: '',
    sort: 'featured',
    bag: loadJSON(STORAGE_KEYS.bag, []),
    wishlist: loadJSON(STORAGE_KEYS.wishlist, []),
    promoCode: loadJSON(STORAGE_KEYS.promo, ''),
    shipments: loadJSON(STORAGE_KEYS.shipments, DATA.sampleShipments),
    sellSubmissions: loadJSON(STORAGE_KEYS.sells, []),
    activeTrackingId: null,
    // Checkout flow state
    checkoutStep: 1,
    paymentTab: 'duitnow', // 'duitnow' | 'fpx'
    selectedCourierId: 'armored-kv',
    shipping: {
      name: '',
      phone: '',
      email: '',
      address: '',
      city: 'Kuala Lumpur',
      postcode: '55100',
      state: 'W.P. Kuala Lumpur'
    },
    pendingOrder: null,
    lastCompletedOrder: null,
    qrTimerSeconds: 600,
    qrTimerHandle: null,
    // Sell form state
    sellRoute: 'direct',
    sellPhotos: []
  };

  state.activeTrackingId = (state.shipments[0] && state.shipments[0].trackingId) || '';

  // ------------------------- Bag Calculations -------------------------
  function getWatch(id) {
    return DATA.watches.find((w) => w.id === id);
  }

  function getBagDetailed() {
    return state.bag
      .map((item) => {
        const watch = getWatch(item.id);
        return watch ? Object.assign({}, watch, { qty: item.qty }) : null;
      })
      .filter(Boolean);
  }

  function getBagTotals(courierId) {
    const items = getBagDetailed();
    const subtotal = items.reduce((s, w) => s + w.price * w.qty, 0);
    let discount = 0;
    const promo = DATA.promoCodes[(state.promoCode || '').toUpperCase()];
    if (promo && subtotal > 0) {
      discount = promo.type === 'percent' ? Math.round(subtotal * (promo.value / 100)) : Math.min(promo.value, subtotal);
    }
    const afterDiscount = Math.max(0, subtotal - discount);
    const courier = DATA.couriers.find((c) => c.id === (courierId || state.selectedCourierId)) || DATA.couriers[0];
    let shippingFee = 0;
    if (items.length > 0) {
      if (courier.fee === 0) shippingFee = 0;
      else if (courier.freeAbove && afterDiscount >= courier.freeAbove) shippingFee = 0;
      else shippingFee = courier.fee;
    }
    const total = afterDiscount + shippingFee;
    const count = items.reduce((s, w) => s + w.qty, 0);
    return { items, subtotal, discount, promo, courier, shippingFee, total, count };
  }

  function addToBag(watchId, openDrawerAfter) {
    const watch = getWatch(watchId);
    if (!watch) return;
    const existing = state.bag.find((i) => i.id === watchId);
    if (existing) {
      if (existing.qty >= watch.stock) {
        showToast('Maximum available vault stock reached for ' + watch.name);
        return;
      }
      existing.qty += 1;
    } else {
      state.bag.push({ id: watchId, qty: 1 });
    }
    saveJSON(STORAGE_KEYS.bag, state.bag);
    updateBagBadge();
    renderBagDrawer();
    showToast(watch.brand + ' ' + watch.name + ' added to bag.');
    if (openDrawerAfter) openBagDrawer();
  }

  function updateBagQty(watchId, delta) {
    const idx = state.bag.findIndex((i) => i.id === watchId);
    if (idx === -1) return;
    const watch = getWatch(watchId);
    const next = state.bag[idx].qty + delta;
    if (next <= 0) {
      state.bag.splice(idx, 1);
    } else if (watch && next > watch.stock) {
      showToast('Only ' + watch.stock + ' available in our KL vault.');
      return;
    } else {
      state.bag[idx].qty = next;
    }
    saveJSON(STORAGE_KEYS.bag, state.bag);
    updateBagBadge();
    renderBagDrawer();
    if (state.view === 'checkout' && state.checkoutStep === 1) renderCheckout();
  }

  function removeFromBag(watchId) {
    state.bag = state.bag.filter((i) => i.id !== watchId);
    saveJSON(STORAGE_KEYS.bag, state.bag);
    updateBagBadge();
    renderBagDrawer();
    if (state.view === 'checkout' && state.checkoutStep === 1) renderCheckout();
  }

  function updateBagBadge() {
    const { count } = getBagTotals();
    document.getElementById('bagCount').textContent = count;
  }

  function toggleWishlist(watchId) {
    const idx = state.wishlist.indexOf(watchId);
    if (idx === -1) {
      state.wishlist.push(watchId);
      showToast('Saved to your personal wishlist.');
    } else {
      state.wishlist.splice(idx, 1);
      showToast('Removed from wishlist.');
    }
    saveJSON(STORAGE_KEYS.wishlist, state.wishlist);
    renderFeatured();
    renderCatalog();
  }

  // ------------------------- Navigation -------------------------
  function navigate(viewName) {
    state.view = viewName;
    document.querySelectorAll('.view-section').forEach((s) => s.classList.remove('active'));
    const target = document.getElementById('view-' + viewName);
    if (target) target.classList.add('active');

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      if (btn.classList.contains('nav-btn')) {
        btn.classList.toggle('active', btn.getAttribute('data-nav') === viewName);
      }
    });

    document.getElementById('mobileNav').classList.remove('open');
    closeBagDrawer();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (viewName === 'checkout') {
      if (state.checkoutStep === 3 && !state.lastCompletedOrder) state.checkoutStep = 1;
      if (state.checkoutStep === 2 && !state.pendingOrder) state.checkoutStep = 1;
      renderCheckout();
    } else if (viewName === 'tracking') {
      renderTracking();
    } else if (viewName === 'sell') {
      updateSellEstimate();
      renderSellSubmissions();
    }
  }

  // ------------------------- Watch Cards & Modal -------------------------
  function watchCardHTML(w) {
    const savePct = Math.round(((w.retail - w.price) / w.retail) * 100);
    const wished = state.wishlist.includes(w.id);
    const condClass = w.condition === 'Vault Rare' ? 'badge-gold' : (w.condition === 'Unworn Outlet' ? 'badge-green' : 'badge-dark');
    return `
      <article class="watch-card">
        <div class="watch-media" data-open-watch="${w.id}">
          <img src="${w.image}" alt="${escapeHTML(w.brand + ' ' + w.name)}" loading="lazy" />
          <div class="watch-badges">
            <span class="badge ${condClass}">${escapeHTML(w.condition)}</span>
            <button class="wish-btn ${wished ? 'active' : ''}" data-wish="${w.id}" aria-label="Save to wishlist">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="${wished ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/></svg>
            </button>
          </div>
        </div>
        <div class="watch-body">
          <div class="watch-brand-row">
            <span class="watch-brand">${escapeHTML(w.brand)}</span>
            <span class="watch-ref">${escapeHTML(w.ref)}</span>
          </div>
          <h3 class="watch-name" data-open-watch="${w.id}">${escapeHTML(w.name)}</h3>
          <div class="watch-meta-line">
            <span>${escapeHTML(w.caseSize)}</span>
            <span>${escapeHTML(w.category)}</span>
            <span>${w.year}</span>
          </div>
          <div class="watch-price-row">
            <div>
              <div class="price-now">${fmtRM(w.price)}</div>
              <div class="price-retail">${fmtRM(w.retail)}</div>
            </div>
            <span class="watch-save">-${savePct}%</span>
          </div>
          <div class="watch-card-actions">
            <button class="btn btn-outline btn-sm" data-add-bag="${w.id}">Add to Bag</button>
            <button class="btn btn-gold btn-sm" data-buy-now="${w.id}">Buy Now</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderFeatured() {
    const grid = document.getElementById('featuredWatchGrid');
    if (!grid) return;
    const featured = DATA.watches.filter((w) => w.featured).slice(0, 6);
    grid.innerHTML = featured.map(watchCardHTML).join('');
  }

  function renderCatalog() {
    const grid = document.getElementById('catalogWatchGrid');
    if (!grid) return;

    const q = state.search.trim().toLowerCase();
    let list = DATA.watches.filter((w) => {
      if (state.category !== 'All' && w.category !== state.category) return false;
      if (state.condition !== 'All' && w.condition !== state.condition) return false;
      if (q) {
        const hay = (w.brand + ' ' + w.name + ' ' + w.ref + ' ' + w.category + ' ' + w.caseMaterial).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.sort === 'price-asc') list.sort((a, b) => a.price - b.price);
    else if (state.sort === 'price-desc') list.sort((a, b) => b.price - a.price);
    else if (state.sort === 'savings') list.sort((a, b) => ((b.retail - b.price) / b.retail) - ((a.retail - a.price) / a.retail));

    document.getElementById('catalogCount').textContent = `Showing ${list.length} Timepiece${list.length === 1 ? '' : 's'} · Authenticated in Kuala Lumpur`;

    if (list.length === 0) {
      grid.innerHTML = `
        <div class="panel" style="grid-column:1/-1; text-align:center; padding:54px 24px;">
          <h3 style="margin-bottom:8px;">No Matching Timepieces</h3>
          <p style="color:var(--text-secondary); margin-bottom:20px;">Try clearing your search or switching condition filters.</p>
          <button class="btn btn-outline btn-sm" id="resetCatalogBtn">Reset Filters</button>
        </div>
      `;
      const rb = document.getElementById('resetCatalogBtn');
      if (rb) rb.addEventListener('click', () => {
        state.category = 'All'; state.condition = 'All'; state.search = ''; state.sort = 'featured';
        document.getElementById('catalogSearch').value = '';
        document.getElementById('conditionFilter').value = 'All';
        document.getElementById('sortSelect').value = 'featured';
        document.querySelectorAll('#categoryFilters .pill-btn').forEach((b) => b.classList.toggle('active', b.dataset.cat === 'All'));
        renderCatalog();
      });
      return;
    }

    grid.innerHTML = list.map(watchCardHTML).join('');
  }

  function openWatchModal(watchId) {
    const w = getWatch(watchId);
    if (!w) return;
    const saveRM = w.retail - w.price;
    const savePct = Math.round((saveRM / w.retail) * 100);
    const modalBody = document.getElementById('watchModalBody');
    modalBody.innerHTML = `
      <div class="detail-grid">
        <div class="detail-image-pane">
          <img src="${w.image}" alt="${escapeHTML(w.brand + ' ' + w.name)}" />
          <div class="watch-badges" style="top:18px; left:18px;">
            <span class="badge badge-gold">${escapeHTML(w.condition)} · ${w.year}</span>
          </div>
        </div>
        <div class="detail-info-pane">
          <div class="watch-brand-row" style="margin-bottom:8px;">
            <span class="watch-brand">${escapeHTML(w.brand)}</span>
            <span class="watch-ref">REF: ${escapeHTML(w.ref)}</span>
          </div>
          <h2 id="modalWatchTitle" class="serif" style="font-size:28px; letter-spacing:0.04em; line-height:1.15; margin-bottom:12px;">${escapeHTML(w.name)}</h2>
          <p style="font-size:14px; color:var(--text-secondary); line-height:1.65; margin-bottom:18px;">${escapeHTML(w.description)}</p>

          <div style="display:flex; align-items:baseline; gap:14px; flex-wrap:wrap; margin-bottom:16px;">
            <span class="mono" style="font-size:28px; font-weight:600; color:var(--gold-light);">${fmtRM(w.price)}</span>
            <span class="mono" style="font-size:14px; color:var(--text-muted); text-decoration:line-through;">${fmtRM(w.retail)}</span>
            <span class="watch-save">Save ${fmtRM(saveRM)} (${savePct}%)</span>
          </div>

          <div class="spec-grid">
            <div class="spec-box"><label>Movement</label><span>${escapeHTML(w.movement)}</span></div>
            <div class="spec-box"><label>Power Reserve</label><span>${escapeHTML(w.powerReserve)}</span></div>
            <div class="spec-box"><label>Case Size / Material</label><span>${escapeHTML(w.caseSize)} · ${escapeHTML(w.caseMaterial)}</span></div>
            <div class="spec-box"><label>Water Resistance</label><span>${escapeHTML(w.waterResistance)}</span></div>
            <div class="spec-box"><label>Dial / Bezel</label><span>${escapeHTML(w.dial)}</span></div>
            <div class="spec-box"><label>Bracelet / Strap</label><span>${escapeHTML(w.strap)}</span></div>
          </div>

          <div class="detail-perks">
            <div><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Includes: ${escapeHTML(w.setIncludes)}</span></div>
            <div><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>24-Month Vishva Kuala Lumpur Mechanical Warranty</span></div>
            <div><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Instant DuitNow QR · Zero Payment Surcharge · ${w.stock} in Vault</span></div>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <button class="btn btn-outline" data-modal-add="${w.id}">Add to Bag</button>
            <button class="btn btn-gold" data-modal-buy="${w.id}">Buy with DuitNow QR</button>
          </div>
        </div>
      </div>
    `;
    document.getElementById('watchModal').classList.add('open');
    document.getElementById('watchModal').setAttribute('aria-hidden', 'false');
  }

  function closeWatchModal() {
    document.getElementById('watchModal').classList.remove('open');
    document.getElementById('watchModal').setAttribute('aria-hidden', 'true');
  }

  // ------------------------- Bag Drawer -------------------------
  function openBagDrawer() {
    renderBagDrawer();
    document.getElementById('bagBackdrop').classList.add('open');
    document.getElementById('bagDrawer').classList.add('open');
  }

  function closeBagDrawer() {
    document.getElementById('bagBackdrop').classList.remove('open');
    document.getElementById('bagDrawer').classList.remove('open');
  }

  function renderBagDrawer() {
    const body = document.getElementById('bagItemsBody');
    const foot = document.getElementById('bagFoot');
    const { items, subtotal, discount, promo, total } = getBagTotals();

    if (items.length === 0) {
      body.innerHTML = `
        <div style="text-align:center; padding:54px 12px; color:var(--text-secondary);">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--gold-dim)" stroke-width="1.4" style="margin:0 auto 14px;"><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 01-8 0"/></svg>
          <p style="font-size:15px; color:var(--text-primary); margin-bottom:6px;">Your vault bag is empty</p>
          <p style="font-size:13px; margin-bottom:22px;">Explore authenticated Swiss &amp; Japanese pieces ready for Malaysian dispatch.</p>
          <button class="btn btn-gold btn-sm" id="bagBrowseBtn">Browse Collection</button>
        </div>
      `;
      foot.innerHTML = '';
      const bb = document.getElementById('bagBrowseBtn');
      if (bb) bb.addEventListener('click', () => navigate('catalog'));
      return;
    }

    body.innerHTML = items.map((item) => `
      <div class="bag-item">
        <img src="${item.image}" alt="${escapeHTML(item.name)}" />
        <div class="bag-item-info">
          <div style="font-size:10.5px; letter-spacing:0.18em; color:var(--gold); text-transform:uppercase; font-weight:700;">${escapeHTML(item.brand)}</div>
          <div style="font-size:14.5px; font-weight:500; color:var(--text-primary); margin:2px 0 4px;">${escapeHTML(item.name)}</div>
          <div class="mono" style="font-size:13.5px; color:var(--text-secondary);">${fmtRM(item.price)}</div>
          <div class="bag-qty-row">
            <div class="qty-ctrl">
              <button data-qty-dec="${item.id}" aria-label="Decrease">−</button>
              <span>${item.qty}</span>
              <button data-qty-inc="${item.id}" aria-label="Increase">+</button>
            </div>
            <button style="font-size:11.5px; color:var(--text-muted); text-decoration:underline;" data-remove-bag="${item.id}">Remove</button>
          </div>
        </div>
      </div>
    `).join('');

    foot.innerHTML = `
      <div class="promo-inline">
        <input class="input" id="promoInput" placeholder="Promo code (e.g. VISHVA10)" value="${escapeHTML(state.promoCode)}" style="padding:9px 12px; font-size:12.5px;" />
        <button class="btn btn-outline btn-sm" id="applyPromoBtn">Apply</button>
      </div>
      <div class="summary-row"><span>Subtotal</span><span class="mono">${fmtRM(subtotal)}</span></div>
      ${discount > 0 ? `<div class="summary-row" style="color:#5ee3b0;"><span>Promo (${escapeHTML(promo ? state.promoCode.toUpperCase() : '')})</span><span class="mono">−${fmtRM(discount)}</span></div>` : ''}
      <div class="summary-row"><span>Insured Delivery (MY)</span><span class="mono">${subtotal - discount >= 10000 ? 'FREE' : 'From RM 28'}</span></div>
      <div class="summary-row total"><span>Estimated Total</span><span class="mono" style="color:var(--gold-light);">${fmtRM(Math.max(0, subtotal - discount))}</span></div>
      <div style="margin-top:16px;">
        <button class="btn btn-duitnow btn-block" id="drawerCheckoutBtn">Proceed to DuitNow QR Checkout</button>
      </div>
    `;

    document.getElementById('applyPromoBtn').addEventListener('click', () => {
      const code = document.getElementById('promoInput').value.trim().toUpperCase();
      if (!code) {
        state.promoCode = '';
        saveJSON(STORAGE_KEYS.promo, '');
        renderBagDrawer();
        return;
      }
      if (DATA.promoCodes[code]) {
        state.promoCode = code;
        saveJSON(STORAGE_KEYS.promo, code);
        showToast('Applied: ' + DATA.promoCodes[code].label);
        renderBagDrawer();
        if (state.view === 'checkout' && state.checkoutStep === 1) renderCheckout();
      } else {
        showToast('Invalid code. Try VISHVA10, MERDEKA5, or KL500.');
      }
    });

    document.getElementById('drawerCheckoutBtn').addEventListener('click', () => {
      state.checkoutStep = 1;
      navigate('checkout');
    });
  }

  // ------------------------- Checkout & DuitNow QR -------------------------
  function stopQRTimer() {
    if (state.qrTimerHandle) {
      clearInterval(state.qrTimerHandle);
      state.qrTimerHandle = null;
    }
  }

  function startQRTimer() {
    stopQRTimer();
    state.qrTimerSeconds = 600;
    state.qrTimerHandle = setInterval(() => {
      if (state.view !== 'checkout' || state.checkoutStep !== 2) {
        stopQRTimer();
        return;
      }
      state.qrTimerSeconds = Math.max(0, state.qrTimerSeconds - 1);
      const el = document.getElementById('qrCountdown');
      if (el) {
        const m = String(Math.floor(state.qrTimerSeconds / 60)).padStart(2, '0');
        const s = String(state.qrTimerSeconds % 60).padStart(2, '0');
        el.textContent = m + ':' + s;
      }
      if (state.qrTimerSeconds === 0) {
        stopQRTimer();
        showToast('QR session expired. Click Regenerate QR for a fresh code.');
      }
    }, 1000);
  }

  function renderCheckout() {
    const content = document.getElementById('checkoutContent');
    document.querySelectorAll('#checkoutSteps .step-chip').forEach((chip) => {
      const s = Number(chip.dataset.step);
      chip.classList.toggle('active', s === state.checkoutStep);
      chip.classList.toggle('done', s < state.checkoutStep);
    });

    // Empty bag guard on step 1
    if (state.checkoutStep === 1 && state.bag.length === 0) {
      stopQRTimer();
      content.innerHTML = `
        <div class="panel panel-gold" style="max-width:740px; margin:0 auto; text-align:center; padding:44px 28px;">
          <span class="badge badge-duitnow" style="margin-bottom:14px;">DuitNow QR Ready</span>
          <h3 style="font-size:26px; margin-bottom:10px;">Select a Timepiece to Checkout</h3>
          <p style="color:var(--text-secondary); max-width:480px; margin:0 auto 26px;">Your shopping bag is currently empty. Add a watch from our collection, or load a featured piece below to preview our instant Malaysian DuitNow QR payment flow.</p>
          <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;">
            <button class="btn btn-gold" data-nav="catalog">Browse Collection</button>
            <button class="btn btn-outline" id="quickLoadDemoWatch">Load Meridian GMT (RM 18,400)</button>
          </div>
        </div>
      `;
      document.getElementById('quickLoadDemoWatch').addEventListener('click', () => {
        addToBag('vwo-003', false);
        renderCheckout();
      });
      return;
    }

    // STEP 1: Delivery Details
    if (state.checkoutStep === 1) {
      stopQRTimer();
      const { items, subtotal, discount, promo, courier, shippingFee, total } = getBagTotals(state.selectedCourierId);
      content.innerHTML = `
        <div class="checkout-layout">
          <form class="panel" id="checkoutShippingForm">
            <h3>Malaysian Delivery Details</h3>
            <div class="form-grid">
              <div class="form-group">
                <label for="shipName">Recipient Full Name</label>
                <input class="input" id="shipName" required value="${escapeHTML(state.shipping.name)}" placeholder="e.g. Rajesh Kumar" />
              </div>
              <div class="form-group">
                <label for="shipPhone">Mobile Number (+60)</label>
                <input class="input mono" id="shipPhone" required value="${escapeHTML(state.shipping.phone)}" placeholder="+60 12-345 6789" />
              </div>
              <div class="form-group full">
                <label for="shipEmail">Email Address (For Receipt &amp; Tracking)</label>
                <input class="input" id="shipEmail" type="email" required value="${escapeHTML(state.shipping.email)}" placeholder="name@email.com.my" />
              </div>
              <div class="form-group full">
                <label for="shipAddress">Street Address / Unit / Condo</label>
                <input class="input" id="shipAddress" required value="${escapeHTML(state.shipping.address)}" placeholder="e.g. Unit 18-02, The Troika, Jalan Binjai" />
              </div>
              <div class="form-group">
                <label for="shipCity">City / District</label>
                <input class="input" id="shipCity" required value="${escapeHTML(state.shipping.city)}" placeholder="e.g. Kuala Lumpur" />
              </div>
              <div class="form-group">
                <label for="shipPostcode">Postcode (5 Digits)</label>
                <input class="input mono" id="shipPostcode" required maxlength="5" value="${escapeHTML(state.shipping.postcode)}" placeholder="50450" />
              </div>
              <div class="form-group full">
                <label for="shipState">State / Federal Territory</label>
                <select class="select" id="shipState">
                  ${DATA.malaysiaStates.map((st) => `<option value="${escapeHTML(st)}" ${state.shipping.state === st ? 'selected' : ''}>${escapeHTML(st)}</option>`).join('')}
                </select>
              </div>
            </div>

            <h3 style="margin-top:28px;">Select Insured Courier (Malaysia)</h3>
            <div class="courier-grid" id="courierSelectList">
              ${DATA.couriers.map((c) => {
                const effFee = (c.fee === 0 || (c.freeAbove && (subtotal - discount) >= c.freeAbove)) ? 0 : c.fee;
                const sel = c.id === state.selectedCourierId;
                return `
                  <button type="button" class="courier-option ${sel ? 'selected' : ''}" data-courier="${c.id}">
                    <div class="courier-option-left">
                      <div class="radio-dot"></div>
                      <div style="text-align:left;">
                        <div style="font-size:13.5px; font-weight:600; color:var(--text-primary);">${escapeHTML(c.name)} <span style="font-weight:400; color:var(--gold); font-size:11.5px;">· ${escapeHTML(c.region)}</span></div>
                        <div style="font-size:12px; color:var(--text-secondary); margin-top:2px;">${escapeHTML(c.eta)} — ${escapeHTML(c.desc)}</div>
                      </div>
                    </div>
                    <div class="mono" style="font-size:13px; font-weight:600; color:${effFee === 0 ? '#5ee3b0' : 'var(--text-primary)'}; flex-shrink:0;">
                      ${effFee === 0 ? 'FREE' : fmtRM(effFee)}
                    </div>
                  </button>
                `;
              }).join('')}
            </div>

            <div style="margin-top:26px;">
              <button type="submit" class="btn btn-duitnow btn-block">Continue to DuitNow QR Payment →</button>
            </div>
          </form>

          <aside class="panel panel-gold">
            <h3>Order Summary</h3>
            <div style="display:flex; flex-direction:column; gap:14px; margin-bottom:20px;">
              ${items.map((w) => `
                <div style="display:flex; gap:12px; align-items:center;">
                  <img src="${w.image}" alt="${escapeHTML(w.name)}" style="width:58px; height:58px; border-radius:4px; object-fit:cover; border:1px solid var(--border-subtle);" />
                  <div style="flex:1; min-width:0;">
                    <div style="font-size:10px; color:var(--gold); letter-spacing:0.16em; font-weight:700;">${escapeHTML(w.brand)}</div>
                    <div style="font-size:13.5px; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHTML(w.name)} × ${w.qty}</div>
                  </div>
                  <div class="mono" style="font-size:13px;">${fmtRM(w.price * w.qty)}</div>
                </div>
              `).join('')}
            </div>
            <div style="border-top:1px solid var(--border-subtle); padding-top:16px;">
              <div class="summary-row"><span>Subtotal</span><span class="mono">${fmtRM(subtotal)}</span></div>
              ${discount > 0 ? `<div class="summary-row" style="color:#5ee3b0;"><span>Discount (${escapeHTML(state.promoCode.toUpperCase())})</span><span class="mono">−${fmtRM(discount)}</span></div>` : ''}
              <div class="summary-row"><span>${escapeHTML(courier.name.split(' ')[0])} Shipping</span><span class="mono">${shippingFee === 0 ? 'FREE' : fmtRM(shippingFee)}</span></div>
              <div class="summary-row total"><span>Total Payable (MYR)</span><span class="mono" style="color:var(--gold-light);">${fmtRM2(total)}</span></div>
            </div>
            <div style="margin-top:16px; font-size:11.5px; color:var(--text-muted); line-height:1.55;">
              Includes complimentary transit insurance &amp; tamper-evident Vishva hologram vault seal. DuitNow QR carries 0% surcharge.
            </div>
          </aside>
        </div>
      `;

      document.querySelectorAll('#courierSelectList .courier-option').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.selectedCourierId = btn.dataset.courier;
          renderCheckout();
        });
      });

      document.getElementById('checkoutShippingForm').addEventListener('submit', (e) => {
        e.preventDefault();
        state.shipping = {
          name: document.getElementById('shipName').value.trim(),
          phone: document.getElementById('shipPhone').value.trim(),
          email: document.getElementById('shipEmail').value.trim(),
          address: document.getElementById('shipAddress').value.trim(),
          city: document.getElementById('shipCity').value.trim(),
          postcode: document.getElementById('shipPostcode').value.trim(),
          state: document.getElementById('shipState').value
        };
        const totals = getBagTotals(state.selectedCourierId);
        const orderRef = 'VWO-2026-' + String(Math.floor(1000 + Math.random() * 8999));
        const paymentRef = 'DNQ' + new Date().toISOString().replace(/\D/g, '').slice(0, 10) + String(Math.floor(10 + Math.random() * 89));
        state.pendingOrder = {
          orderRef,
          paymentRef,
          items: totals.items,
          subtotal: totals.subtotal,
          discount: totals.discount,
          shippingFee: totals.shippingFee,
          total: totals.total,
          courier: totals.courier,
          shipping: Object.assign({}, state.shipping)
        };
        state.checkoutStep = 2;
        renderCheckout();
        startQRTimer();
      });
      return;
    }

    // STEP 2: DuitNow QR Payment
    if (state.checkoutStep === 2 && state.pendingOrder) {
      const ord = state.pendingOrder;
      const qrPayload = QR.buildDuitNowPayload(ord.total, ord.orderRef);
      const qrSVG = QR.renderQRSVG(qrPayload, { size: 224, showBadge: true, badgeColor: '#E1115C' });
      const mm = String(Math.floor(state.qrTimerSeconds / 60)).padStart(2, '0');
      const ss = String(state.qrTimerSeconds % 60).padStart(2, '0');

      content.innerHTML = `
        <div class="checkout-layout">
          <div class="panel panel-gold">
            <div class="tab-switch">
              <button class="tab-btn dn ${state.paymentTab === 'duitnow' ? 'active' : ''}" id="tabDuitNow">DuitNow QR (Recommended)</button>
              <button class="tab-btn ${state.paymentTab === 'fpx' ? 'active' : ''}" id="tabFPX">FPX Online Banking</button>
            </div>

            <div class="qr-timer-bar">
              <span>Order Reference: <strong class="mono" style="color:var(--gold-light);">${escapeHTML(ord.orderRef)}</strong></span>
              <span>Expires in <strong class="mono" id="qrCountdown" style="color:#ff7ab0;">${mm}:${ss}</strong></span>
            </div>

            ${state.paymentTab === 'duitnow' ? `
              <div class="duitnow-card">
                <div class="duitnow-card-head">
                  <div>
                    <div style="font-size:10px; letter-spacing:0.16em; text-transform:uppercase; opacity:0.88;">Malaysia National QR</div>
                    <div style="font-weight:800; font-size:15px;">DuitNow QR</div>
                  </div>
                  <div class="duitnow-logo-pill">MY · RM</div>
                </div>
                <div class="duitnow-card-body">
                  <div class="duitnow-merchant">VISHVA WATCH OUTLET SDN BHD</div>
                  <div class="duitnow-city">Kuala Lumpur · Merchant ${DATA.company.duitnowId}</div>
                  <div class="duitnow-qr-box" id="liveDuitNowQRBox">${qrSVG}</div>
                  <div class="duitnow-amount-strip">
                    <small>Exact Payable Amount</small>
                    <strong>${fmtRM2(ord.total)}</strong>
                  </div>
                  <div style="margin-top:12px; font-size:11.5px; color:#4b5563;">
                    Ref: <strong class="mono">${escapeHTML(ord.orderRef)}</strong> &nbsp;·&nbsp; Zero Fee
                  </div>
                </div>
                <div class="duitnow-banks">
                  Scan with any Malaysian banking or eWallet app
                  <div class="duitnow-bank-tags">
                    <span>Maybank MAE</span><span>CIMB OCTO</span><span>TNG eWallet</span><span>Public Bank</span><span>RHB</span><span>Hong Leong</span><span>GrabPay</span><span>Boost</span>
                  </div>
                </div>
              </div>

              <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:20px;">
                <button class="btn btn-outline btn-sm" id="copyRefBtn">Copy Ref ID</button>
                <button class="btn btn-outline btn-sm" id="copyAmtBtn">Copy Amount</button>
                <button class="btn btn-outline btn-sm" id="downloadQRBtn">Save QR (.SVG)</button>
                <button class="btn btn-ghost btn-sm" id="regenQRBtn">Regenerate QR</button>
              </div>
            ` : `
              <div style="padding:12px 0;">
                <p style="font-size:13.5px; color:var(--text-secondary); margin-bottom:16px;">Select your Malaysian FPX participating bank for instant settlement via PayNet.</p>
                <div class="form-group">
                  <label for="fpxBankSelect">Select Bank (FPX Malaysia)</label>
                  <select class="select" id="fpxBankSelect">
                    ${DATA.malaysiaBanks.map((b) => `<option>${escapeHTML(b)}</option>`).join('')}
                  </select>
                </div>
                <div style="margin-top:16px; padding:14px 16px; border:1px solid var(--border-subtle); border-radius:4px; background:rgba(255,255,255,0.02); font-size:13px; color:var(--text-secondary);">
                  Amount to authorise: <strong class="mono" style="color:var(--gold-light);">${fmtRM2(ord.total)}</strong><br />
                  Recipient: <strong style="color:var(--text-primary);">VISHVA WATCH OUTLET SDN BHD</strong>
                </div>
              </div>
            `}

            <div style="display:flex; gap:12px; margin-top:26px; flex-wrap:wrap;">
              <button class="btn btn-ghost" id="backToStep1Btn">← Edit Details</button>
              <button class="btn btn-gold" style="flex:1;" id="confirmPaidBtn">
                I Have Completed Payment (Confirm Order)
              </button>
            </div>
            <p style="font-size:11.5px; color:var(--text-muted); text-align:center; margin-top:12px;">
              Interactive demo gateway: QR code is a valid scannable EMVCo structure containing your exact MYR total &amp; ref. No real funds are charged.
            </p>
          </div>

          <aside class="panel">
            <h3>Dispatch Summary</h3>
            <div style="font-size:13px; color:var(--text-secondary); line-height:1.7; margin-bottom:18px;">
              <strong style="color:var(--text-primary); display:block;">${escapeHTML(ord.shipping.name)}</strong>
              ${escapeHTML(ord.shipping.address)}<br />
              ${escapeHTML(ord.shipping.postcode + ' ' + ord.shipping.city)}, ${escapeHTML(ord.shipping.state)}<br />
              <span class="mono" style="color:var(--gold);">${escapeHTML(ord.shipping.phone)}</span>
            </div>
            <div style="border-top:1px solid var(--border-subtle); padding-top:14px; margin-bottom:14px;">
              <div class="summary-row"><span>Courier</span><span style="color:var(--text-primary); text-align:right;">${escapeHTML(ord.courier.name)}</span></div>
              <div class="summary-row"><span>Items</span><span class="mono">${ord.items.reduce((s, i) => s + i.qty, 0)}</span></div>
              <div class="summary-row total"><span>Total MYR</span><span class="mono" style="color:var(--gold-light);">${fmtRM2(ord.total)}</span></div>
            </div>
            <div style="background:rgba(46,184,134,0.08); border:1px solid rgba(46,184,134,0.3); border-radius:4px; padding:12px 14px; font-size:12px; color:#86ecc5;">
              Once confirmed, your order is immediately assigned a live Malaysian tracking ID and tamper-evident vault seal.
            </div>
          </aside>
        </div>
      `;

      document.getElementById('tabDuitNow').addEventListener('click', () => { state.paymentTab = 'duitnow'; renderCheckout(); });
      document.getElementById('tabFPX').addEventListener('click', () => { state.paymentTab = 'fpx'; renderCheckout(); });
      document.getElementById('backToStep1Btn').addEventListener('click', () => { state.checkoutStep = 1; renderCheckout(); });

      const copyRefBtn = document.getElementById('copyRefBtn');
      if (copyRefBtn) copyRefBtn.addEventListener('click', () => copyText(ord.orderRef, 'Order Ref'));
      const copyAmtBtn = document.getElementById('copyAmtBtn');
      if (copyAmtBtn) copyAmtBtn.addEventListener('click', () => copyText(ord.total.toFixed(2), 'Amount (MYR)'));
      const regenQRBtn = document.getElementById('regenQRBtn');
      if (regenQRBtn) regenQRBtn.addEventListener('click', () => {
        ord.paymentRef = 'DNQ' + new Date().toISOString().replace(/\D/g, '').slice(0, 10) + String(Math.floor(10 + Math.random() * 89));
        state.qrTimerSeconds = 600;
        startQRTimer();
        renderCheckout();
        showToast('Fresh DuitNow QR generated.');
      });
      const dlBtn = document.getElementById('downloadQRBtn');
      if (dlBtn) dlBtn.addEventListener('click', () => {
        const blob = new Blob([qrSVG], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Vishva-DuitNow-${ord.orderRef}.svg`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('DuitNow QR saved as SVG.');
      });

      document.getElementById('confirmPaidBtn').addEventListener('click', (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Verifying Settlement with DuitNow...';
        setTimeout(() => {
          stopQRTimer();
          const trackingId = 'VWO-MY-' + String(Math.floor(100000 + Math.random() * 899999));
          const sealCode = 'SEAL-KL-' + String(Math.floor(1000 + Math.random() * 8999)) + 'V';
          const itemLabel = ord.items.map((i) => `${i.brand} — ${i.name}${i.qty > 1 ? ' ×' + i.qty : ''}`).join(', ');
          const methodLabel = state.paymentTab === 'duitnow' ? 'DuitNow QR' : ('FPX (' + (document.getElementById('fpxBankSelect')?.value || 'Maybank') + ')');

          const shipment = {
            trackingId,
            orderRef: ord.orderRef,
            itemName: itemLabel,
            totalRM: ord.total,
            paymentMethod: methodLabel,
            paymentRef: ord.paymentRef,
            courier: ord.courier.name,
            sealCode,
            destinationCity: `${ord.shipping.city}, ${ord.shipping.state}`,
            destinationState: ord.shipping.state,
            eta: ord.courier.eta,
            stage: 0,
            events: [
              {
                time: nowMYT(),
                location: state.paymentTab === 'duitnow' ? 'DuitNow Gateway Malaysia' : 'PayNet FPX Gateway',
                title: 'Order Confirmed & Paid',
                desc: `${methodLabel} settlement verified (${ord.paymentRef}). Allocated to Bukit Bintang Authentication Lab.`
              }
            ]
          };

          state.shipments.unshift(shipment);
          saveJSON(STORAGE_KEYS.shipments, state.shipments);
          state.activeTrackingId = trackingId;
          state.lastCompletedOrder = Object.assign({}, ord, { trackingId, sealCode, methodLabel, paidAt: nowMYT() });

          // Clear bag
          state.bag = [];
          state.promoCode = '';
          saveJSON(STORAGE_KEYS.bag, []);
          saveJSON(STORAGE_KEYS.promo, '');
          updateBagBadge();

          state.checkoutStep = 3;
          renderCheckout();
          showToast('Payment confirmed! Tracking ID: ' + trackingId);
        }, 1250);
      });
      return;
    }

    // STEP 3: Confirmation Receipt
    if (state.checkoutStep === 3 && state.lastCompletedOrder) {
      const r = state.lastCompletedOrder;
      content.innerHTML = `
        <div class="receipt-card">
          <div class="receipt-check">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <span class="eyebrow" style="justify-content:center;">Settlement Verified · Malaysia</span>
          <h2 class="serif" style="font-size:32px; letter-spacing:0.05em; margin-bottom:8px;">Thank You, ${escapeHTML(r.shipping.name)}</h2>
          <p style="color:var(--text-secondary); max-width:480px; margin:0 auto;">Your timepiece has been reserved in our Bukit Bintang vault and assigned a live insured tracking number.</p>

          <div class="receipt-meta-grid">
            <div>
              <div style="font-size:10.5px; color:var(--text-muted); letter-spacing:0.14em; text-transform:uppercase;">Order Reference</div>
              <div class="mono" style="font-size:14.5px; color:var(--text-primary); margin-top:3px;">${escapeHTML(r.orderRef)}</div>
            </div>
            <div>
              <div style="font-size:10.5px; color:var(--text-muted); letter-spacing:0.14em; text-transform:uppercase;">Live Tracking ID</div>
              <div class="mono" style="font-size:14.5px; color:var(--gold-light); margin-top:3px;">${escapeHTML(r.trackingId)}</div>
            </div>
            <div>
              <div style="font-size:10.5px; color:var(--text-muted); letter-spacing:0.14em; text-transform:uppercase;">Payment Method &amp; Ref</div>
              <div class="mono" style="font-size:13px; color:#5ee3b0; margin-top:3px;">${escapeHTML(r.methodLabel)} · ${escapeHTML(r.paymentRef)}</div>
            </div>
            <div>
              <div style="font-size:10.5px; color:var(--text-muted); letter-spacing:0.14em; text-transform:uppercase;">Total Paid (MYR)</div>
              <div class="mono" style="font-size:15px; font-weight:600; color:var(--text-primary); margin-top:3px;">${fmtRM2(r.total)}</div>
            </div>
            <div>
              <div style="font-size:10.5px; color:var(--text-muted); letter-spacing:0.14em; text-transform:uppercase;">Courier &amp; Seal</div>
              <div style="font-size:13px; color:var(--text-primary); margin-top:3px;">${escapeHTML(r.courier.name)} (${escapeHTML(r.sealCode)})</div>
            </div>
            <div>
              <div style="font-size:10.5px; color:var(--text-muted); letter-spacing:0.14em; text-transform:uppercase;">Destination</div>
              <div style="font-size:13px; color:var(--text-primary); margin-top:3px;">${escapeHTML(r.shipping.city)}, ${escapeHTML(r.shipping.state)}</div>
            </div>
          </div>

          <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;" class="no-print">
            <button class="btn btn-gold" id="jumpToTrackingBtn">Track My Delivery Now →</button>
            <button class="btn btn-outline" onclick="window.print()">Print Receipt</button>
            <button class="btn btn-ghost" data-nav="catalog">Continue Browsing</button>
          </div>
        </div>
      `;

      document.getElementById('jumpToTrackingBtn').addEventListener('click', () => {
        state.activeTrackingId = r.trackingId;
        navigate('tracking');
      });
    }
  }

  // ------------------------- Sell Watch -------------------------
  function initSellForm() {
    const brandSel = document.getElementById('sellBrand');
    brandSel.innerHTML = Object.keys(DATA.sellBrandBases).map((b) => `<option value="${escapeHTML(b)}">${escapeHTML(b)}</option>`).join('');

    const stSel = document.getElementById('sellerState');
    stSel.innerHTML = DATA.malaysiaStates.map((s) => `<option value="${escapeHTML(s)}">${escapeHTML(s)}</option>`).join('');

    const bankSel = document.getElementById('sellerPayoutBank');
    bankSel.innerHTML = [
      'DuitNow Instant Transfer (Mobile / NRIC)',
      ...DATA.malaysiaBanks.map((b) => 'Bank Transfer — ' + b)
    ].map((b) => `<option value="${escapeHTML(b)}">${escapeHTML(b)}</option>`).join('');

    document.querySelectorAll('#sellRouteCards .route-card').forEach((card) => {
      card.addEventListener('click', () => {
        state.sellRoute = card.dataset.route;
        document.querySelectorAll('#sellRouteCards .route-card').forEach((c) => c.classList.toggle('active', c === card));
        updateSellEstimate();
      });
    });

    ['sellBrand', 'sellYear', 'sellCondition', 'sellMaterial', 'hasBox', 'hasPapers', 'hasService', 'hasLinks'].forEach((id) => {
      document.getElementById(id).addEventListener('change', updateSellEstimate);
      document.getElementById(id).addEventListener('input', updateSellEstimate);
    });

    // Photo upload
    const zone = document.getElementById('sellUploadZone');
    const fileInput = document.getElementById('sellPhotosInput');
    zone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const files = Array.from(fileInput.files || []).slice(0, 4 - state.sellPhotos.length);
      files.forEach((file) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
          state.sellPhotos.push({ name: file.name, dataUrl: ev.target.result });
          renderSellPhotoPreviews();
        };
        reader.readAsDataURL(file);
      });
      fileInput.value = '';
    });

    document.getElementById('sellWatchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const est = calcSellEstimate();
      const ticketId = 'SELL-MY-' + String(Math.floor(1000 + Math.random() * 8999));
      const record = {
        ticketId,
        brand: document.getElementById('sellBrand').value,
        model: document.getElementById('sellModel').value.trim(),
        ref: document.getElementById('sellRef').value.trim(),
        year: document.getElementById('sellYear').value,
        route: state.sellRoute,
        condition: document.getElementById('sellCondition').value,
        estimateLow: est.low,
        estimateHigh: est.high,
        sellerName: document.getElementById('sellerName').value.trim(),
        sellerPhone: document.getElementById('sellerPhone').value.trim(),
        state: document.getElementById('sellerState').value,
        payout: document.getElementById('sellerPayoutBank').value,
        photoCount: state.sellPhotos.length,
        createdAt: nowMYT(),
        status: 'Pending KL Horologist Review'
      };
      state.sellSubmissions.unshift(record);
      saveJSON(STORAGE_KEYS.sells, state.sellSubmissions);
      renderSellSubmissions();
      showToast(`Appraisal submitted! Ticket ${ticketId}. Our KL desk will WhatsApp you shortly.`);
      document.getElementById('sellModel').value = '';
      document.getElementById('sellRef').value = '';
      document.getElementById('sellerNotes').value = '';
      state.sellPhotos = [];
      renderSellPhotoPreviews();
    });
  }

  function renderSellPhotoPreviews() {
    const strip = document.getElementById('sellPhotoPreview');
    strip.innerHTML = state.sellPhotos.map((p, idx) => `
      <div class="preview-thumb">
        <img src="${p.dataUrl}" alt="Watch preview" />
        <button type="button" data-del-photo="${idx}" aria-label="Remove photo">×</button>
      </div>
    `).join('');
    strip.querySelectorAll('[data-del-photo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.sellPhotos.splice(Number(btn.dataset.delPhoto), 1);
        renderSellPhotoPreviews();
      });
    });
  }

  function calcSellEstimate() {
    const brand = document.getElementById('sellBrand').value || 'Rolex';
    const year = Math.min(2026, Math.max(1960, Number(document.getElementById('sellYear').value) || 2022));
    const cond = document.getElementById('sellCondition').value;
    const mat = document.getElementById('sellMaterial').value;
    const hasBox = document.getElementById('hasBox').checked;
    const hasPapers = document.getElementById('hasPapers').checked;
    const hasService = document.getElementById('hasService').checked;
    const hasLinks = document.getElementById('hasLinks').checked;

    const base = DATA.sellBrandBases[brand] || [5000, 15000];
    let low = base[0];
    let high = base[1];

    // Condition multiplier
    const condMult = { unworn: 1.15, mint: 1.0, good: 0.86, worn: 0.68 }[cond] || 1;
    // Material multiplier
    const matMult = { steel: 1.0, titanium: 1.06, twotone: 1.18, gold: 1.48, bronze: 0.92 }[mat] || 1;
    // Age factor (gentler for vintage icons, slight dip for mid-age)
    const age = 2026 - year;
    const yearMult = age <= 2 ? 1.08 : age <= 6 ? 1.0 : age <= 15 ? 0.92 : 0.96;
    // Full set bonus
    const docMult = 0.82 + (hasBox ? 0.06 : 0) + (hasPapers ? 0.09 : 0) + (hasService ? 0.03 : 0) + (hasLinks ? 0.02 : 0);
    // Selling route bonus
    const routeMult = state.sellRoute === 'consign' ? 1.12 : state.sellRoute === 'tradein' ? 1.06 : 1.0;

    low = Math.round((low * condMult * matMult * yearMult * docMult * routeMult) / 100) * 100;
    high = Math.round((high * condMult * matMult * yearMult * docMult * routeMult) / 100) * 100;
    return { low, high, condMult, matMult, docMult, routeMult, brand, hasBox, hasPapers };
  }

  function updateSellEstimate() {
    const est = calcSellEstimate();
    document.getElementById('sellEstimateRange').textContent = `${fmtRM(est.low)} – ${fmtRM(est.high)}`;
    const badgeMap = {
      direct: 'Direct Sale · DuitNow Payout',
      consign: 'Consignment · +12% Higher Net',
      tradein: 'Trade-In · +6% Outlet Bonus'
    };
    document.getElementById('sellRouteBadge').textContent = badgeMap[state.sellRoute];
    document.getElementById('sellEstimateBreakdown').innerHTML = `
      <div class="summary-row" style="margin:0;"><span>Brand Market Tier</span><span style="color:var(--text-primary);">${escapeHTML(est.brand)}</span></div>
      <div class="summary-row" style="margin:0;"><span>Full-Set Documentation</span><span style="color:${est.hasBox && est.hasPapers ? '#5ee3b0' : 'var(--warning)'};">${est.hasBox && est.hasPapers ? 'Complete (+15%)' : 'Partial'}</span></div>
      <div class="summary-row" style="margin:0;"><span>Selling Route Bonus</span><span class="mono" style="color:var(--gold-light);">${est.routeMult === 1 ? 'Standard Cash' : '+' + Math.round((est.routeMult - 1) * 100) + '%'}</span></div>
      <div class="summary-row" style="margin:0;"><span>Courier Pickup (MY)</span><span style="color:#5ee3b0;">Complimentary</span></div>
    `;
  }

  function renderSellSubmissions() {
    const box = document.getElementById('sellSubmissionsList');
    if (state.sellSubmissions.length === 0) {
      box.innerHTML = '<p style="color:var(--text-muted); font-size:12.5px;">No appraisals submitted yet. Complete the form to generate a live RM valuation ticket.</p>';
      return;
    }
    box.innerHTML = state.sellSubmissions.map((s) => `
      <div style="padding:12px 0; border-bottom:1px solid var(--border-subtle);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px;">
          <strong class="mono" style="color:var(--gold-light); font-size:12px;">${escapeHTML(s.ticketId)}</strong>
          <span class="badge badge-gold" style="font-size:9px;">${escapeHTML(s.route)}</span>
        </div>
        <div style="color:var(--text-primary); font-weight:500;">${escapeHTML(s.brand + ' ' + s.model)} (${escapeHTML(s.year)})</div>
        <div class="mono" style="font-size:12px; color:#5ee3b0; margin:2px 0;">Est: ${fmtRM(s.estimateLow)} – ${fmtRM(s.estimateHigh)}</div>
        <div style="font-size:11.5px; color:var(--text-muted);">${escapeHTML(s.status)} · ${escapeHTML(s.state)}</div>
      </div>
    `).join('');
  }

  // ------------------------- Delivery Tracking -------------------------
  function renderMalaysiaMapSVG(destState, stage) {
    const origin = { x: 146, y: 128, label: 'KL Vault' };
    const dest = DATA.mapCoords[destState] || { x: 196, y: 178, label: destState };
    const isSameKL = destState === 'W.P. Kuala Lumpur' || destState === 'Selangor' || destState === 'W.P. Putrajaya';
    const progress = Math.min(1, Math.max(0.08, stage / 5));

    // Quadratic curve control point
    const cx = (origin.x + dest.x) / 2;
    const cy = isSameKL ? origin.y - 26 : Math.min(origin.y, dest.y) - 34;

    // Approximate point along curve at t = progress
    const t = progress;
    const px = (1 - t) * (1 - t) * origin.x + 2 * (1 - t) * t * cx + t * t * dest.x;
    const py = (1 - t) * (1 - t) * origin.y + 2 * (1 - t) * t * cy + t * t * dest.y;

    return `
      <svg viewBox="0 0 560 220" width="100%" style="display:block; max-height:210px;" aria-label="Malaysia Delivery Route Map">
        <defs>
          <linearGradient id="landGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#1e2430"/>
            <stop offset="100%" stop-color="#131720"/>
          </linearGradient>
        </defs>
        <!-- Subtle grid lines -->
        <g stroke="rgba(255,255,255,0.035)" stroke-width="1">
          <line x1="0" y1="55" x2="560" y2="55"/><line x1="0" y1="110" x2="560" y2="110"/><line x1="0" y1="165" x2="560" y2="165"/>
          <line x1="140" y1="0" x2="140" y2="220"/><line x1="280" y1="0" x2="280" y2="220"/><line x1="420" y1="0" x2="420" y2="220"/>
        </g>

        <!-- Stylized Peninsular Malaysia -->
        <path d="M98,26 L122,28 L142,46 L160,52 L176,68 L184,96 L186,124 L196,154 L214,174 L198,188 L178,176 L156,156 L138,136 L122,110 L108,84 L100,56 Z"
              fill="url(#landGrad)" stroke="rgba(200,164,93,0.32)" stroke-width="1.2"/>

        <!-- Stylized East Malaysia (Sarawak + Sabah) -->
        <path d="M294,162 L322,148 L354,142 L386,128 L412,114 L434,92 L456,64 L484,48 L516,58 L528,82 L502,94 L478,108 L452,114 L424,132 L396,152 L366,172 L334,182 L302,178 Z"
              fill="url(#landGrad)" stroke="rgba(200,164,93,0.32)" stroke-width="1.2"/>

        <text x="148" y="206" fill="#6c7482" font-size="9" font-family="Plus Jakarta Sans, sans-serif" letter-spacing="2" text-anchor="middle">PENINSULAR MALAYSIA</text>
        <text x="415" y="206" fill="#6c7482" font-size="9" font-family="Plus Jakarta Sans, sans-serif" letter-spacing="2" text-anchor="middle">SARAWAK &amp; SABAH</text>

        <!-- Route arc -->
        ${!isSameKL ? `
          <path d="M${origin.x},${origin.y} Q${cx},${cy} ${dest.x},${dest.y}" fill="none" stroke="rgba(200,164,93,0.28)" stroke-width="1.8" stroke-dasharray="4 4"/>
          <path d="M${origin.x},${origin.y} Q${cx},${cy} ${dest.x},${dest.y}" fill="none" stroke="#c8a45d" stroke-width="2" pathLength="100" stroke-dasharray="${Math.round(progress * 100)} 100"/>
        ` : `
          <circle cx="${origin.x}" cy="${origin.y}" r="18" fill="rgba(200,164,93,0.12)" stroke="rgba(200,164,93,0.45)" stroke-dasharray="3 3"/>
        `}

        <!-- Origin node: KL -->
        <circle cx="${origin.x}" cy="${origin.y}" r="5" fill="#e3c88b" stroke="#0b0d10" stroke-width="1.5"/>
        <text x="${origin.x - 10}" y="${origin.y - 10}" fill="#e3c88b" font-size="9.5" font-weight="600" font-family="JetBrains Mono, monospace" text-anchor="end">KL Vault</text>

        <!-- Destination node -->
        <circle cx="${dest.x}" cy="${dest.y}" r="5" fill="${stage === 5 ? '#2eb886' : '#ffffff'}" stroke="#0b0d10" stroke-width="1.5"/>
        ${!isSameKL ? `<text x="${dest.x}" y="${dest.y + 16}" fill="#f4f1ea" font-size="9.5" font-weight="600" font-family="JetBrains Mono, monospace" text-anchor="middle">${escapeHTML(dest.label)}</text>` : ''}

        <!-- Current live courier dot -->
        ${stage < 5 ? `
          <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="9" fill="rgba(200,164,93,0.24)">
            <animate attributeName="r" values="6;13;6" dur="2s" repeatCount="indefinite"/>
            <animate attributeName="opacity" values="0.9;0.15;0.9" dur="2s" repeatCount="indefinite"/>
          </circle>
          <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4" fill="#c8a45d" stroke="#08090c" stroke-width="1"/>
        ` : ''}
      </svg>
    `;
  }

  function advanceShipmentStage(trackingId) {
    const sh = state.shipments.find((s) => s.trackingId === trackingId);
    if (!sh || sh.stage >= 5) return;
    sh.stage += 1;

    const nextEntries = {
      1: { location: 'Vishva Authentication Lab, KL', title: 'Authenticated & QC Passed', desc: 'Timegrapher, serial, pressure seal & clasp tension certified by Master Horologist.' },
      2: { location: 'Bukit Bintang Vault, KL', title: 'Dispatched from Flagship', desc: `Handed over to ${sh.courier} in tamper-evident vault case ${sh.sealCode}.` },
      3: { location: `${sh.destinationState} Regional Sort Hub`, title: 'In Transit — Destination State', desc: 'Insured high-value parcel scanned into state gateway facility.' },
      4: { location: sh.destinationCity, title: 'Out for Delivery', desc: 'Courier officer en route with OTP handover verification.' },
      5: { location: sh.destinationCity, title: 'Delivered — Signed & Verified', desc: 'Handover completed in person. Tamper seal verified intact.' }
    };

    const entry = nextEntries[sh.stage];
    if (entry) {
      sh.events.unshift({ time: nowMYT(), location: entry.location, title: entry.title, desc: entry.desc });
      if (sh.stage === 5) sh.eta = 'Delivered · ' + nowMYT();
    }

    saveJSON(STORAGE_KEYS.shipments, state.shipments);
    renderTracking();
    showToast(`Status updated: ${DATA.trackingStages[sh.stage]}`);
  }

  function renderTracking() {
    const chips = document.getElementById('sampleTrackingChips');
    chips.innerHTML = '<span>Quick Lookup:</span>' + state.shipments.slice(0, 5).map((s) => `
      <button type="button" class="sample-chip ${s.trackingId === state.activeTrackingId ? 'active' : ''}" data-pick-track="${escapeHTML(s.trackingId)}">${escapeHTML(s.trackingId)}</button>
    `).join('');

    chips.querySelectorAll('[data-pick-track]').forEach((b) => {
      b.addEventListener('click', () => {
        state.activeTrackingId = b.dataset.pickTrack;
        document.getElementById('trackingInput').value = state.activeTrackingId;
        renderTracking();
      });
    });

    const input = document.getElementById('trackingInput');
    if (input && !input.value) input.value = state.activeTrackingId || '';

    const container = document.getElementById('trackingResult');
    const sh = state.shipments.find((s) => s.trackingId.toUpperCase() === (state.activeTrackingId || '').toUpperCase());

    if (!sh) {
      container.innerHTML = `
        <div class="panel" style="text-align:center; padding:44px 24px;">
          <h3 style="margin-bottom:8px;">Tracking ID Not Found</h3>
          <p style="color:var(--text-secondary);">Please check your receipt ID or select one of the active Malaysia shipments above.</p>
        </div>
      `;
      return;
    }

    const stageLabel = DATA.trackingStages[sh.stage] || 'Processing';
    container.innerHTML = `
      <div class="panel panel-gold" style="margin-bottom:24px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:18px; flex-wrap:wrap;">
          <div>
            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
              <span class="mono" style="font-size:20px; font-weight:600; color:var(--gold-light);">${escapeHTML(sh.trackingId)}</span>
              <span class="badge ${sh.stage === 5 ? 'badge-green' : 'badge-gold'}">${escapeHTML(stageLabel)}</span>
            </div>
            <div style="font-size:16px; font-weight:500; color:var(--text-primary);">${escapeHTML(sh.itemName)}</div>
            <div style="font-size:13px; color:var(--text-secondary); margin-top:4px;">
              ${escapeHTML(sh.courier)} &nbsp;·&nbsp; Seal: <span class="mono">${escapeHTML(sh.sealCode)}</span> &nbsp;·&nbsp; Paid via <span style="color:#ff7ab0;">${escapeHTML(sh.paymentMethod)}</span>
            </div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:11px; letter-spacing:0.14em; text-transform:uppercase; color:var(--text-muted);">Estimated Arrival</div>
            <div style="font-size:15px; font-weight:600; color:var(--text-primary); margin-top:2px;">${escapeHTML(sh.eta)}</div>
            ${sh.stage < 5 ? `<button class="btn btn-outline btn-sm" id="advanceDemoBtn" style="margin-top:10px;">Advance Demo Status →</button>` : ''}
          </div>
        </div>

        <div class="tracking-stage-bar">
          ${DATA.trackingStages.map((st, idx) => `
            <div class="stage-node ${idx < sh.stage ? 'done' : (idx === sh.stage ? 'current' : '')}">
              <div class="stage-dot">${idx < sh.stage ? '✓' : idx + 1}</div>
              <span>${escapeHTML(st)}</span>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="tracking-grid">
        <div class="panel">
          <h3>Courier Checkpoint History</h3>
          <div class="timeline">
            ${sh.events.map((ev, idx) => `
              <div class="timeline-item ${idx === 0 ? 'latest' : ''}">
                <h4>${escapeHTML(ev.title)}</h4>
                <div class="tl-meta">${escapeHTML(ev.time)} &nbsp;·&nbsp; ${escapeHTML(ev.location)}</div>
                <p>${escapeHTML(ev.desc)}</p>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="panel">
          <h3>Live Malaysia Route</h3>
          <div class="my-map-box">
            ${renderMalaysiaMapSVG(sh.destinationState, sh.stage)}
          </div>
          <div class="spec-grid" style="margin:0;">
            <div class="spec-box"><label>Origin Vault</label><span>Bukit Bintang, KL</span></div>
            <div class="spec-box"><label>Destination</label><span>${escapeHTML(sh.destinationCity)}</span></div>
            <div class="spec-box"><label>Insured Value</label><span class="mono">${fmtRM(sh.totalRM)}</span></div>
            <div class="spec-box"><label>Order Ref</label><span class="mono">${escapeHTML(sh.orderRef)}</span></div>
          </div>
        </div>
      </div>
    `;

    const advBtn = document.getElementById('advanceDemoBtn');
    if (advBtn) advBtn.addEventListener('click', () => advanceShipmentStage(sh.trackingId));
  }

  // ------------------------- Event Wiring -------------------------
  function bindEvents() {
    // Global click delegation
    document.addEventListener('click', (e) => {
      const navEl = e.target.closest('[data-nav]');
      if (navEl) {
        navigate(navEl.getAttribute('data-nav'));
        return;
      }

      const wishBtn = e.target.closest('[data-wish]');
      if (wishBtn) {
        e.stopPropagation();
        toggleWishlist(wishBtn.dataset.wish);
        return;
      }

      const addBtn = e.target.closest('[data-add-bag]');
      if (addBtn) {
        addToBag(addBtn.dataset.addBag, true);
        return;
      }

      const buyBtn = e.target.closest('[data-buy-now]');
      if (buyBtn) {
        addToBag(buyBtn.dataset.buyNow, false);
        state.checkoutStep = 1;
        navigate('checkout');
        return;
      }

      const openWatch = e.target.closest('[data-open-watch]');
      if (openWatch) {
        openWatchModal(openWatch.dataset.openWatch);
        return;
      }

      const modalAdd = e.target.closest('[data-modal-add]');
      if (modalAdd) {
        addToBag(modalAdd.dataset.modalAdd, true);
        closeWatchModal();
        return;
      }

      const modalBuy = e.target.closest('[data-modal-buy]');
      if (modalBuy) {
        addToBag(modalBuy.dataset.modalBuy, false);
        closeWatchModal();
        state.checkoutStep = 1;
        navigate('checkout');
        return;
      }

      const dec = e.target.closest('[data-qty-dec]');
      if (dec) { updateBagQty(dec.dataset.qtyDec, -1); return; }
      const inc = e.target.closest('[data-qty-inc]');
      if (inc) { updateBagQty(inc.dataset.qtyInc, 1); return; }
      const rem = e.target.closest('[data-remove-bag]');
      if (rem) { removeFromBag(rem.dataset.removeBag); return; }
    });

    // Mobile menu
    document.getElementById('mobileMenuBtn').addEventListener('click', () => {
      document.getElementById('mobileNav').classList.toggle('open');
    });

    // Bag drawer
    document.getElementById('openBagBtn').addEventListener('click', openBagDrawer);
    document.getElementById('closeBagBtn').addEventListener('click', closeBagDrawer);
    document.getElementById('bagBackdrop').addEventListener('click', closeBagDrawer);

    // Watch modal
    document.getElementById('closeWatchModal').addEventListener('click', closeWatchModal);
    document.getElementById('watchModal').addEventListener('click', (e) => {
      if (e.target.id === 'watchModal') closeWatchModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeWatchModal();
        closeBagDrawer();
      }
    });

    // Catalog filters
    document.querySelectorAll('#categoryFilters .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.category = btn.dataset.cat;
        document.querySelectorAll('#categoryFilters .pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderCatalog();
      });
    });

    document.getElementById('catalogSearch').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderCatalog();
    });
    document.getElementById('conditionFilter').addEventListener('change', (e) => {
      state.condition = e.target.value;
      renderCatalog();
    });
    document.getElementById('sortSelect').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderCatalog();
    });

    // Tracking search
    document.getElementById('trackingSearchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.activeTrackingId = document.getElementById('trackingInput').value.trim().toUpperCase();
      renderTracking();
    });
  }

  // ------------------------- Boot -------------------------
  function init() {
    // Render mini scannable DuitNow QR on home promo card
    const miniQR = document.getElementById('homeMiniQR');
    if (miniQR) {
      const samplePayload = QR.buildDuitNowPayload(18400, 'VWO-SAMPLE-KL');
      miniQR.innerHTML = QR.renderQRSVG(samplePayload, { size: 122, showBadge: true, badgeColor: '#E1115C', quiet: 2 });
    }

    renderFeatured();
    renderCatalog();
    updateBagBadge();
    initSellForm();
    updateSellEstimate();
    renderSellSubmissions();
    renderTracking();
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
