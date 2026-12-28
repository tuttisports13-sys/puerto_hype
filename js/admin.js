// Panel Admin Puerto Hype: productos, reseñas y textos de la página.
// Todo se guarda en el repo de GitHub a través de /api/admin-*; Vercel publica solo en 1–2 min.
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  // Rutas como "images/x.jpg" están publicadas en la misma web; las URLs completas se usan tal cual
  const imgUrl = (u) => (!u ? '' : /^(https?:|data:)/.test(u) ? u : '/' + u.replace(/^\//, ''));
  const money = (n) => `$${Number(n || 0).toLocaleString('es-MX')} MXN`;

  const state = {
    token: localStorage.getItem('admin_token'),
    products: [],
    reviews: [],
    filter: 'all',
    query: '',
    view: 'dashboard',
    editingId: null,
    gallery: [], // [{ url } | { pending: true, preview, key }]
    sizes: [],
  };

  // ---------------- utilidades de UI ----------------
  let toastTimer;
  function toast(msg, type = 'ok') {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast ${type === 'error' ? 'error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 3600);
  }
  function busy(on, text = 'Guardando…') {
    $('#busy-text').textContent = text;
    $('#busy').classList.toggle('hidden', !on);
  }

  async function api(path, payload = {}) {
    const res = await fetch(`/api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: state.token, ...payload }),
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* respuesta vacía */ }
    if (res.status === 401) {
      logout('Tu sesión expiró. Vuelve a entrar.');
      throw new Error('Sesión expirada');
    }
    if (!res.ok || data.success === false) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  // ---------------- grupos (igual que la tienda) ----------------
  function group(p) {
    if (p.category === 'mayoreo' || String(p.id).startsWith('lote-')) return 'mayoreo';
    if (/local|visita|jersey|portugal 20/i.test(p.name)) return 'jerseys';
    const shoe = (p.sizes || []).some((sz) => {
      const s = String(sz).trim(); const n = parseFloat(s);
      return (/^\d{2}(\.5)?\s*(cm)?$/i.test(s) && n >= 21 && n <= 32) || /^\d{1,2}(\.5)?\s*(mx|us)$/i.test(s);
    });
    return shoe ? 'calzado' : 'outlet';
  }

  // ---------------- login / sesión ----------------
  function showApp() {
    $('#login-view').classList.add('hidden');
    $('#app-view').classList.remove('hidden');
    go(location.hash.replace('#', '') || 'dashboard');
    loadProducts();
    loadPending();
    loadOrders();
  }
  function logout(msg) {
    localStorage.removeItem('admin_token');
    state.token = null;
    $('#app-view').classList.add('hidden');
    $('#login-view').classList.remove('hidden');
    if (msg) { $('#login-alert').textContent = msg; $('#login-alert').classList.remove('hidden'); }
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#btn-login');
    btn.disabled = true; btn.textContent = 'ENTRANDO…';
    $('#login-alert').classList.add('hidden');
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: $('#email').value, password: $('#password').value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Correo o contraseña incorrectos');
      state.token = data.token;
      localStorage.setItem('admin_token', data.token);
      $('#password').value = '';
      showApp();
    } catch (err) {
      $('#login-alert').textContent = err.message === 'Credenciales invalidas' ? 'Correo o contraseña incorrectos' : err.message;
      $('#login-alert').classList.remove('hidden');
    } finally {
      btn.disabled = false; btn.textContent = 'ENTRAR AL PANEL';
    }
  });
  $('#btn-logout').addEventListener('click', () => logout());

  // ---------------- navegación ----------------
  const VIEWS = ['dashboard', 'orders', 'users', 'products', 'new', 'reviews', 'texts', 'hype'];
  function go(view) {
    if (!VIEWS.includes(view)) view = 'dashboard';
    // "Agregar" siempre abre el formulario vacío, salvo cuando venimos de "Editar"
    if (view === 'new' && !state._openingEditor && uploading === 0) resetEditor();
    state._openingEditor = false;
    state.view = view;
    VIEWS.forEach((v) => $(`#view-${v}`).classList.toggle('hidden', v !== view));
    // Al editar un producto se marca "Productos" en el menú; "Agregar" solo para productos nuevos
    const navView = view === 'new' && state.editingId ? 'products' : view;
    $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === navView));
    if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
    window.scrollTo({ top: 0 });
    if (view === 'orders') loadOrders();
    if (view === 'users') loadUsers();
    if (view === 'reviews') { loadPending(); loadReviews(); }
    if (view === 'texts') loadTexts();
    if (view === 'hype') loadHype();
  }
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (g) go(g.dataset.go);
  });

  // ---------------- productos ----------------
  async function loadProducts() {
    $('#product-grid').innerHTML = '<p class="empty">Cargando productos…</p>';
    try {
      const { products, links, panelModels } = await api('admin-products', { action: 'list' });
      state.products = products || [];
      state.links = links || {};
      $('#panel-models').innerHTML = (panelModels || []).map((m) => `<option value="${esc(m)}">`).join('');
      renderProducts();
      renderStats();
    } catch (err) {
      $('#product-grid').innerHTML = `<p class="empty">No se pudieron cargar los productos: ${esc(err.message)}</p>`;
    }
  }
  $('#btn-reload').addEventListener('click', loadProducts);
  $('#product-search').addEventListener('input', (e) => { state.query = e.target.value.toLowerCase().trim(); renderProducts(); });
  $$('#product-filters .filter-pill').forEach((b) => b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    $$('#product-filters .filter-pill').forEach((x) => x.classList.toggle('active', x === b));
    renderProducts();
  }));

  function renderStats() {
    const ps = state.products;
    const count = (g) => ps.filter((p) => group(p) === g).length;
    const stats = [
      ['dark', ps.filter((p) => !p.hidden).length, 'En la tienda'],
      ['', count('mayoreo'), 'Lotes mayoreo'],
      ['', count('jerseys'), 'Jerseys'],
      ['', count('calzado'), 'Calzado'],
      ['', count('outlet'), 'Outlet'],
      ['', ps.filter((p) => p.soldOut).length, 'Agotados'],
      ['', ps.filter((p) => p.hidden).length, 'Ocultos'],
    ];
    $('#stats').innerHTML = stats.map(([cls, n, label]) => `<div class="stat ${cls}"><b>${n}</b><span>${label}</span></div>`).join('');
  }

  function renderProducts() {
    const list = state.products.filter((p) => {
      if (state.query && !p.name.toLowerCase().includes(state.query)) return false;
      if (state.filter === 'all') return true;
      if (state.filter === 'soldOut') return p.soldOut;
      if (state.filter === 'hidden') return p.hidden;
      return group(p) === state.filter;
    });
    if (!list.length) {
      $('#product-grid').innerHTML = '<p class="empty">No hay productos aquí.</p>';
      return;
    }
    $('#product-grid').innerHTML = list.map((p) => `
      <article class="p-card ${p.hidden ? 'is-hidden' : ''}" data-id="${esc(p.id)}">
        <div class="p-thumb" data-act="edit">
          <img src="${esc(imgUrl(p.image))}" alt="${esc(p.name)}" loading="lazy">
          <div class="p-badges">
            ${p.soldOut ? '<span class="tag red">AGOTADO</span>' : ''}
            ${p.hidden ? '<span class="tag gray">OCULTO</span>' : ''}
            ${!p.soldOut && p.badge ? `<span class="tag">${esc(p.badge)}</span>` : ''}
          </div>
        </div>
        <div class="p-body">
          <div class="p-name">${esc(p.name)}</div>
          <div class="p-price">${money(p.price)}</div>
          <div class="p-sizes">${p.sizes && p.sizes.length ? 'Tallas: ' + esc(p.sizes.join(', ')) : 'Sin tallas'}</div>
          <div class="p-actions">
            <button type="button" class="btn btn-primary btn-edit" data-act="edit">✎ EDITAR</button>
            <button type="button" class="btn btn-secondary" data-act="soldOut">${p.soldOut ? 'DISPONIBLE' : 'AGOTADO'}</button>
            <button type="button" class="btn btn-ghost" data-act="hidden">${p.hidden ? 'MOSTRAR' : 'OCULTAR'}</button>
          </div>
        </div>
      </article>`).join('');
  }

  $('#product-grid').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.p-card').dataset.id;
    const p = state.products.find((x) => x.id === id);
    if (!p) return;
    const act = btn.dataset.act;
    if (act === 'edit') return openEditor(p);
    const value = !p[act];
    busy(true, 'Actualizando…');
    try {
      await api('admin-products', { action: 'update', id, product: { [act]: value } });
      p[act] = value;
      renderProducts(); renderStats();
      toast(act === 'soldOut' ? (value ? 'Marcado como agotado' : 'Disponible otra vez') : (value ? 'Oculto de la tienda' : 'Visible en la tienda'));
    } catch (err) {
      toast(err.message, 'error');
    } finally { busy(false); }
  });

  // ---------------- editor ----------------
  function resetEditor() {
    state.editingId = null;
    state.gallery = [];
    state.sizes = [];
    $('#product-form').reset();
    $('#f-badge').value = 'NUEVO';
    $('#editor-tag').textContent = 'NUEVO';
    $('#editor-title').textContent = 'AGREGAR PRODUCTO';
    $('#btn-save').textContent = 'GUARDAR PRODUCTO';
    $('#btn-delete').classList.add('hidden');
    $('#btn-cancel-edit').classList.add('hidden');
    renderGallery(); renderSizes();
  }

  function openEditor(p) {
    state.editingId = p.id;
    const gal = Array.isArray(p.gallery) && p.gallery.length ? p.gallery : [p.image].filter(Boolean);
    state.gallery = gal.map((url) => ({ url }));
    state.sizes = [...(p.sizes || [])];
    $('#f-name').value = p.name || '';
    $('#f-price').value = p.price || '';
    $('#f-category').value = p.category === 'mayoreo' ? 'mayoreo' : 'sneakers';
    $('#f-description').value = p.description || '';
    const badge = p.badge || '';
    if (![...$('#f-badge').options].some((o) => o.value === badge)) $('#f-badge').add(new Option(badge, badge));
    $('#f-badge').value = badge;
    $('#f-soldout').checked = !!p.soldOut;
    $('#f-hidden').checked = !!p.hidden;
    $('#f-stockkey').value = (state.links || {})[p.id] || '';
    $('#editor-tag').textContent = 'EDITANDO';
    $('#editor-title').textContent = p.name;
    $('#btn-save').textContent = 'GUARDAR CAMBIOS';
    $('#btn-delete').classList.remove('hidden');
    $('#btn-cancel-edit').classList.remove('hidden');
    renderGallery(); renderSizes();
    state._openingEditor = true;
    go('new');
  }
  $('#btn-cancel-edit').addEventListener('click', () => { resetEditor(); go('products'); });

  // Fotos
  function renderGallery() {
    $('#photo-grid').innerHTML = state.gallery.map((g, i) => `
      <div class="photo ${i === 0 ? 'cover' : ''} ${g.pending ? 'uploading' : ''}">
        <img src="${esc(g.pending ? g.preview : imgUrl(g.url))}" alt="Foto ${i + 1}">
        ${i === 0 ? '<span class="tag cover-tag">PORTADA</span>' : ''}
        ${g.pending ? '' : `<div class="photo-tools">
          <button type="button" data-ph="left" data-i="${i}" ${i === 0 ? 'disabled' : ''} title="Mover a la izquierda">←</button>
          ${i === 0 ? '' : `<button type="button" data-ph="cover" data-i="${i}" title="Hacer portada">★</button>`}
          <button type="button" data-ph="right" data-i="${i}" ${i === state.gallery.length - 1 ? 'disabled' : ''} title="Mover a la derecha">→</button>
          <button type="button" class="del" data-ph="del" data-i="${i}" title="Quitar foto">✕</button>
        </div>`}
      </div>`).join('');
  }
  $('#photo-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ph]');
    if (!b) return;
    const i = Number(b.dataset.i);
    const g = state.gallery;
    if (b.dataset.ph === 'del') g.splice(i, 1);
    if (b.dataset.ph === 'left' && i > 0) [g[i - 1], g[i]] = [g[i], g[i - 1]];
    if (b.dataset.ph === 'right' && i < g.length - 1) [g[i + 1], g[i]] = [g[i], g[i + 1]];
    if (b.dataset.ph === 'cover') g.unshift(...g.splice(i, 1));
    renderGallery();
  });

  function compress(file, max = 1200, quality = 0.75) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }

  let uploading = 0;
  $('#photo-input').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    for (const file of files) {
      const key = Math.random().toString(36).slice(2);
      let data;
      try { data = await compress(file); } catch (err) { toast('No se pudo leer una foto', 'error'); continue; }
      state.gallery.push({ pending: true, preview: data, key });
      renderGallery();
      uploading++; updateSaveState();
      try {
        const { url } = await api('admin-upload', { imageBase64: data });
        const g = state.gallery.find((x) => x.key === key);
        if (g) { delete g.pending; delete g.preview; delete g.key; g.url = url; }
      } catch (err) {
        state.gallery = state.gallery.filter((x) => x.key !== key);
        toast(`No se pudo subir una foto: ${err.message}`, 'error');
      } finally {
        uploading--; updateSaveState(); renderGallery();
      }
    }
  });
  function updateSaveState() {
    $('#btn-save').disabled = uploading > 0;
    if (uploading > 0) $('#btn-save').textContent = `SUBIENDO FOTOS (${uploading})…`;
    else $('#btn-save').textContent = state.editingId ? 'GUARDAR CAMBIOS' : 'GUARDAR PRODUCTO';
  }

  // Tallas
  function renderSizes() {
    $('#size-chips').innerHTML = state.sizes.map((s, i) => `<span class="chip">${esc(s)}<button type="button" data-size-del="${i}" aria-label="Quitar ${esc(s)}">✕</button></span>`).join('');
  }
  function addSizes(raw) {
    String(raw).split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => { if (!state.sizes.includes(s)) state.sizes.push(s); });
    renderSizes();
  }
  $('#size-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-size-del]');
    if (b) { state.sizes.splice(Number(b.dataset.sizeDel), 1); renderSizes(); }
  });
  $('#btn-add-size').addEventListener('click', () => { addSizes($('#size-input').value); $('#size-input').value = ''; $('#size-input').focus(); });
  $('#size-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#btn-add-size').click(); } });
  $$('.quick-sizes button').forEach((b) => b.addEventListener('click', () => addSizes(b.dataset.sizes)));

  // Guardar / eliminar
  $('#product-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (uploading > 0) return;
    if ($('#size-input').value.trim()) { addSizes($('#size-input').value); $('#size-input').value = ''; }
    const product = {
      name: $('#f-name').value.trim(),
      price: Number($('#f-price').value),
      category: $('#f-category').value,
      sizes: state.sizes,
      description: $('#f-description').value.trim(),
      badge: $('#f-badge').value,
      soldOut: $('#f-soldout').checked,
      hidden: $('#f-hidden').checked,
      stockKey: $('#f-stockkey').value.trim().toUpperCase(),
      gallery: state.gallery.filter((g) => g.url).map((g) => g.url),
    };
    if (!product.gallery.length) return toast('Agrega al menos una foto', 'error');
    if (!product.name) return toast('Ponle nombre al producto', 'error');
    if (!(product.price > 0)) return toast('Escribe un precio válido', 'error');

    busy(true, state.editingId ? 'Guardando cambios…' : 'Agregando producto…');
    try {
      if (state.editingId) {
        await api('admin-products', { action: 'update', id: state.editingId, product });
        toast('¡Cambios guardados! Se verán en la tienda en 1–2 min.');
      } else {
        await api('admin-products', { action: 'create', product });
        toast('¡Producto agregado! Se verá en la tienda en 1–2 min.');
      }
      resetEditor();
      await loadProducts();
      go('products');
    } catch (err) {
      toast(err.message, 'error');
    } finally { busy(false); }
  });

  $('#btn-delete').addEventListener('click', async () => {
    const p = state.products.find((x) => x.id === state.editingId);
    if (!p || !confirm(`¿Eliminar "${p.name}" para siempre?\n\nSi solo no quieres que se vea, mejor usa "Oculto".`)) return;
    busy(true, 'Eliminando…');
    try {
      await api('admin-products', { action: 'delete', id: p.id });
      toast('Producto eliminado');
      resetEditor();
      await loadProducts();
      go('products');
    } catch (err) {
      toast(err.message, 'error');
    } finally { busy(false); }
  });


  // ---------------- pedidos (pago en línea) ----------------
  state.orders = [];
  state.ofilter = 'todo';
  const ORDER_STATUS = {
    pendiente_pago: ['ESPERANDO PAGO', 'gray'], pagado: ['PAGADO · SIN GUÍA', 'amber'], guia_lista: ['GUÍA LISTA', 'green'],
    enviado: ['ENVIADO', ''], rechazado: ['PAGO RECHAZADO', 'red'], cancelado: ['CANCELADO', 'gray'],
    revisar: ['REVISAR MONTO', 'red'], reembolsado: ['REEMBOLSADO', 'gray'], contracargo: ['CONTRACARGO', 'red'],
  };
  const fecha = (iso) => (iso ? new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

  async function loadOrders() {
    if (state.view === 'orders') $('#order-list').innerHTML = '<p class="empty">Cargando pedidos…</p>';
    try {
      const { orders, skydropx } = await api('admin-orders', { action: 'list' });
      state.orders = orders || [];
      state.skydropx = skydropx || null;
    } catch (err) {
      $('#order-list').innerHTML = `<p class="empty">No se pudieron cargar: ${esc(err.message)}</p>`;
      return;
    }
    renderOrders();
  }

  function orderCard(o) {
    const personal = Boolean(o.shipping && o.shipping.personal);
    const [label, color] = personal && o.status === 'pagado' ? ['PAGADO · ENTREGA PERSONAL', 'amber']
      : personal && o.status === 'enviado' ? ['ENTREGADO', ''] : (ORDER_STATUS[o.status] || [o.status, 'gray']);
    const a = o.address || {};
    const lb = o.label || {};
    const ship = o.shipping || {};
    const lines = (o.lines || []).map((l) => {
      const c = l.customization || {};
      return `<li>${l.quantity}× ${esc(l.name)} · <b>${esc(l.size)}</b>${c.name ? ` · Nombre: <b>${esc(c.name)}</b>` : ''}${c.patches ? ` · ${c.patches} parche(s)` : ''}${l.inStock ? '' : ' <span class="tag gray">SOBRE PEDIDO</span>'}</li>`;
    }).join('');
    const wa = `https://wa.me/52${encodeURIComponent(a.telefono || '')}?text=${encodeURIComponent(`Hola ${a.nombre || ''}! Te escribimos de Puerto Hype por tu pedido ${o.folio}.`)}`;
    let labelHtml = '';
    if (ship.personal) {
      labelHtml = `<div class="order-label ok">🤝 Entrega personal: no lleva guía. Quedan por WhatsApp en el punto y la hora.</div>`;
    } else if (lb.state === 'lista') {
      labelHtml = `<div class="order-label ok">📦 Guía ${esc(lb.carrier || ship.carrier || '')}: <b>${esc(lb.trackingNumber)}</b> ${lb.labelUrl ? `<a class="btn btn-primary btn-sm" href="${esc(lb.labelUrl)}" target="_blank" rel="noopener">DESCARGAR GUÍA (PDF)</a>` : ''}</div>`;
    } else if (lb.state === 'generando') {
      labelHtml = '<div class="order-label">⏳ Skydropx está generando la guía… <button type="button" class="btn btn-ghost btn-sm" data-oact="refresh">REVISAR</button></div>';
    } else if (lb.state === 'error' && sinSaldo(lb)) {
      const cost = Number(ship.costo || ship.total || 0);
      const have = state.skydropx ? state.skydropx.balance : null;
      labelHtml = `<div class="order-label bad">💳 No te alcanza el saldo de Skydropx${have != null ? ` (tienes ${money(have)}, esta guía cuesta ≈ ${money(cost)})` : ''}. <a href="${SKY_URL}" target="_blank" rel="noopener">Recarga aquí ↗</a> y luego dale <button type="button" class="btn btn-secondary btn-sm" data-oact="label">REINTENTAR</button></div>`;
    } else if (lb.state === 'error') {
      labelHtml = `<div class="order-label bad">⚠️ No se pudo hacer la guía: ${esc(lb.error)} <button type="button" class="btn btn-secondary btn-sm" data-oact="label">REINTENTAR</button></div>`;
    } else if (o.status === 'pagado') {
      const cost = Number(ship.costo || ship.total || 0);
      const falta = state.skydropx && state.skydropx.balance < cost ? ` <b>Ojo: tu saldo de Skydropx (${money(state.skydropx.balance)}) no alcanza para esta guía (≈ ${money(cost)}).</b> <a href="${SKY_URL}" target="_blank" rel="noopener">Recargar ↗</a>` : '';
      labelHtml = `<div class="order-label">${o.allInStock ? 'Sin guía todavía.' : 'Trae productos sobre pedido: genera la guía cuando ya tengas todo.'}${falta} <button type="button" class="btn btn-primary btn-sm" data-oact="label">GENERAR GUÍA</button></div>`;
    }
    // Avisos por WhatsApp con el mensaje ya escrito (se abre WhatsApp; tú decides si lo mandas)
    const nombre = String(a.nombre || '').trim().split(/\s+/)[0] || '';
    const waLink = (msg) => `https://wa.me/52${encodeURIComponent(a.telefono || '')}?text=${encodeURIComponent(msg)}`;
    const sobrePedido = (o.lines || []).filter((l) => !l.inStock);
    const pendientes = sobrePedido.map((l) => `${l.name} talla ${l.size}`).join(', ');
    const avisos = [];
    if (ship.personal && o.status === 'pagado') {
      avisos.push(`<a class="btn btn-secondary btn-sm" target="_blank" rel="noopener" href="${esc(waLink(`¡Hola ${nombre}! 👋 Soy de Puerto Hype. Ya recibimos tu pago del pedido ${o.folio}${sobrePedido.length ? ' y ya pedimos tu jersey (tarda de 15 a 20 días; te aviso en cuanto llegue)' : ''}. ¿En qué punto de Veracruz o Boca del Río y a qué hora te queda bien para la entrega?`))}">🤝 ACORDAR ENTREGA</a>`);
    }
    if (sobrePedido.length && o.status === 'pagado' && lb.state !== 'lista' && !ship.personal) {
      avisos.push(`<a class="btn btn-secondary btn-sm" target="_blank" rel="noopener" href="${esc(waLink(`¡Hola ${nombre}! 👋 Soy de Puerto Hype. Ya recibimos tu pago del pedido ${o.folio} y ya pedimos tu ${pendientes}. Tarda de 15 a 20 días en llegarnos; te aviso en cuanto lo tenga. ¡Gracias por tu compra!`))}">📦 AVISAR: YA LO PEDÍ</a>`);
      avisos.push(`<a class="btn btn-secondary btn-sm" target="_blank" rel="noopener" href="${esc(waLink(`¡Hola ${nombre}! 🙌 Ya llegó tu pedido ${o.folio}. Lo enviamos en las próximas horas y te paso tu número de guía para que lo rastrees.`))}">✅ AVISAR: YA LLEGÓ</a>`);
    }
    if (lb.state === 'lista' && lb.trackingNumber) {
      const rastreo = lb.trackingUrl ? ` Rastréalo aquí: ${lb.trackingUrl}` : '';
      avisos.push(`<a class="btn btn-secondary btn-sm" target="_blank" rel="noopener" href="${esc(waLink(`¡Hola ${nombre}! 🚚 Tu pedido ${o.folio} ya va en camino con ${lb.carrier || ship.carrier || 'la paquetería'}. Tu número de guía es ${lb.trackingNumber}.${rastreo} ¡Gracias por comprar en Puerto Hype!`))}">🚚 MANDAR GUÍA POR WHATSAPP</a>`);
    }
    const actions = [
      ...avisos,
      o.status === 'guia_lista' ? '<button type="button" class="btn btn-primary btn-sm" data-oact="shipped">MARCAR ENVIADO</button>' : '',
      ship.personal && o.status === 'pagado' ? '<button type="button" class="btn btn-primary btn-sm" data-oact="shipped">MARCAR ENTREGADO</button>' : '',
      o.status === 'pendiente_pago' ? '<button type="button" class="btn btn-ghost btn-sm" data-oact="refresh">REVISAR PAGO</button>' : '',
      ['pendiente_pago', 'rechazado'].includes(o.status) ? '<button type="button" class="btn btn-danger btn-sm" data-oact="cancel">CANCELAR</button>' : '',
    ].join('');
    const pago = o.payment ? ` · ${esc(o.payment.type || o.payment.method || '')}${o.payment.detail && o.payment.status !== 'approved' ? ` · <b style="color:#e5484d">${esc(o.payment.detail)}</b>` : ''}` : '';
    return `
      <article class="order card" data-folio="${esc(o.folio)}">
        <div class="order-head">
          <div><b class="order-folio">${esc(o.folio)}</b><span class="order-date">${fecha(o.paidAt || o.createdAt)}</span></div>
          <span class="tag ${color}">${label}</span>
        </div>
        <ul class="order-lines">${lines}</ul>
        <div class="order-money">Productos ${money(o.subtotal)} · Envío ${esc(ship.carrier || '')} ${money(ship.total)}${ship.costo && ship.costo !== ship.total ? ` (guía ≈ ${money(ship.costo)})` : ''} · <b>Total ${money(o.total)}</b>${pago}</div>
        <div class="order-client">
          <b>${esc(a.nombre)}</b> · <a href="${wa}" target="_blank" rel="noopener">WhatsApp ${esc(a.telefono)}</a> · ${esc(a.email)}<br>
          ${ship.personal ? '🤝 <b>Entrega personal</b> en Veracruz / Boca del Río' : `${esc(a.calle)}, Col. ${esc(a.colonia)}, ${esc(a.municipio)}, ${esc(a.estado)}, CP ${esc(a.cp)}${a.referencias ? `<br><small>Ref: ${esc(a.referencias)}</small>` : ''}`}
        </div>
        ${o.stockSync && o.stockSync.state === 'error' ? `<div class="order-label bad">⚠️ No se pasó al panel de stock: ${esc(o.stockSync.error)} <button type="button" class="btn btn-secondary btn-sm" data-oact="stocksync">REINTENTAR</button></div>` : ''}
        ${o.stockSync && o.stockSync.state === 'ok' ? '<div class="order-money">✓ Descontado del Panel de Jerseys</div>' : ''}
        ${labelHtml}
        ${actions ? `<div class="order-actions">${actions}</div>` : ''}
      </article>`;
  }

  // Saldo de Skydropx: las guías se pagan de ahí, así que avisamos cuánto falta antes de picarle
  const SKY_URL = 'https://pro.skydropx.com';
  function renderBalance() {
    const el = $('#sky-balance');
    if (!el) return;
    const s = state.skydropx;
    const needs = state.orders.filter((o) => o.status === 'pagado' && !(o.shipping && o.shipping.personal) && (!o.label || o.label.state === 'error'));
    const needed = needs.reduce((sum, o) => sum + Number((o.shipping && (o.shipping.costo || o.shipping.total)) || 0), 0);
    el.classList.remove('hidden');
    if (!s) {
      el.className = 'sky-balance';
      el.innerHTML = `No se pudo leer tu saldo de Skydropx. <a href="${SKY_URL}" target="_blank" rel="noopener">Abrir Skydropx ↗</a>`;
      return;
    }
    const short = needed > s.balance;
    el.className = `sky-balance ${short ? 'bad' : 'ok'}`;
    el.innerHTML = `💰 Saldo en Skydropx: <b>${money(s.balance)}</b>`
      + (needs.length ? ` · ${needs.length} guía${needs.length > 1 ? 's' : ''} por hacer ≈ <b>${money(needed)}</b>` : '')
      + (short ? ` · <b>Te faltan ≈ ${money(Math.ceil(needed - s.balance))}</b>` : '')
      + ` · <a href="${SKY_URL}" target="_blank" rel="noopener">Recargar ↗</a>`;
  }
  const sinSaldo = (lb) => /cr[eé]dito|fondos|saldo/i.test((lb && lb.error) || '');

  function renderOrders() {
    renderBalance();
    const todo = state.orders.filter((o) => ['pagado', 'guia_lista', 'revisar'].includes(o.status));
    ['#orders-badge', '#dash-orders'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.textContent = todo.length ? String(todo.length) : '';
      el.classList.toggle('hidden', !todo.length);
    });
    const f = state.ofilter;
    const list = f === 'all' ? state.orders : f === 'todo' ? todo : state.orders.filter((o) => o.status === f);
    $('#order-list').innerHTML = list.length
      ? list.map(orderCard).join('')
      : `<p class="empty">${f === 'todo' ? 'No hay pedidos por atender. 🎉' : 'No hay pedidos aquí.'}</p>`;
  }

  $('#btn-reload-orders').addEventListener('click', loadOrders);
  $('#order-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ofilter]');
    if (!b) return;
    state.ofilter = b.dataset.ofilter;
    $$('#order-filters [data-ofilter]').forEach((x) => x.classList.toggle('active', x === b));
    renderOrders();
  });
  $('#order-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-oact]');
    if (!b) return;
    const folio = b.closest('.order').dataset.folio;
    const act = b.dataset.oact;
    if (act === 'cancel' && !confirm(`¿Cancelar el pedido ${folio}? (Esto no reembolsa nada en Mercado Pago)`)) return;
    if (act === 'shipped' && !confirm(`¿Marcar ${folio} como ${state.orders.some((x) => x.folio === folio && x.shipping && x.shipping.personal) ? 'entregado' : 'enviado'}?`)) return;
    const o = state.orders.find((x) => x.folio === folio);
    busy(true, act === 'label' ? 'Generando guía con Skydropx…' : 'Actualizando…');
    try {
      const force = act === 'label' && Boolean(o && o.label && o.label.state === 'error');
      const { order, skydropx } = await api('admin-orders', { action: act, folio, force });
      if (order) state.orders = state.orders.map((x) => (x.folio === folio ? order : x));
      if (skydropx !== undefined) state.skydropx = skydropx;
      renderOrders();
      if (act === 'label') toast(order && order.label && order.label.state === 'lista' ? '¡Guía lista!' : 'Guía en proceso, revisa en un momento');
      else toast('Listo');
    } catch (err) {
      toast(err.message, 'error');
    } finally { busy(false); }
  });

  // ---------------- reseñas ----------------
  async function loadReviews() {
    $('#review-list').innerHTML = '<p class="empty">Cargando reseñas…</p>';
    try {
      const res = await fetch(`/api/get-reviews?t=${Date.now()}`, { cache: 'no-store' });
      state.reviews = res.ok ? await res.json() : [];
      renderReviews();
    } catch (err) {
      $('#review-list').innerHTML = '<p class="empty">No se pudieron cargar las reseñas.</p>';
    }
  }
  function renderReviews() {
    const list = [...state.reviews].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (!list.length) { $('#review-list').innerHTML = '<p class="empty">Todavía no hay reseñas.</p>'; return; }
    $('#review-list').innerHTML = list.map((r) => {
      const stars = Math.max(0, Math.min(5, Number(r.stars) || 0));
      return `
      <article class="review" data-id="${esc(r.id)}">
        <div class="review-head"><b>${esc(r.name)}</b><span class="review-stars">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</span></div>
        <span class="review-date">${esc(r.date)}</span>
        ${r.verified ? `<span class="tag green verified">✓ COMPRA VERIFICADA${r.product ? ' · ' + esc(r.product) : ''}</span>` : '<span class="tag gray verified">SIN SELLO</span>'}
        ${r.image ? `<img src="${esc(imgUrl(r.image))}" alt="Foto de ${esc(r.name)}" loading="lazy">` : ''}
        <p>${esc(r.text)}</p>
        <button type="button" class="btn btn-danger btn-sm" data-review-del>ELIMINAR</button>
      </article>`;
    }).join('');
  }
  $('#btn-reload-reviews').addEventListener('click', loadReviews);
  $('#review-list').addEventListener('click', async (e) => {
    if (!e.target.closest('[data-review-del]')) return;
    const id = e.target.closest('.review').dataset.id;
    const r = state.reviews.find((x) => String(x.id) === id);
    if (!confirm(`¿Eliminar la reseña de ${r ? r.name : 'este cliente'}?`)) return;
    busy(true, 'Eliminando reseña…');
    try {
      await api('admin-reviews', { action: 'delete', id });
      state.reviews = state.reviews.filter((x) => String(x.id) !== id);
      renderReviews();
      toast('Reseña eliminada');
    } catch (err) {
      toast(err.message, 'error');
    } finally { busy(false); }
  });

  // ---------------- reseñas por aprobar ----------------
  state.pending = [];
  async function loadPending() {
    if ($('#pending-list')) $('#pending-list').innerHTML = '<p class="empty">Cargando…</p>';
    try {
      const { reviews } = await api('admin-reviews', { action: 'pending' });
      state.pending = reviews || [];
    } catch (err) {
      state.pending = [];
      $('#pending-list').innerHTML = `<p class="empty">No se pudieron cargar: ${esc(err.message)}</p>`;
      return;
    }
    renderPending();
  }
  function renderPending() {
    const n = state.pending.length;
    ['#pending-count', '#dash-pending'].forEach((sel) => {
      $(sel).textContent = n ? `${n} NUEVA${n > 1 ? 'S' : ''}` : '';
      $(sel).classList.toggle('hidden', !n);
    });
    if (!n) { $('#pending-list').innerHTML = '<p class="empty">No hay reseñas nuevas por revisar. 👌</p>'; return; }
    $('#pending-list').innerHTML = state.pending.map((r) => {
      const stars = Math.max(0, Math.min(5, Number(r.stars) || 0));
      return `
      <article class="review" data-id="${esc(r.id)}">
        <div class="review-head"><b>${esc(r.name)}</b><span class="review-stars">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</span></div>
        <span class="review-date">${esc(r.date)}</span>
        ${r.product ? `<span class="review-product">Dice que compró: <b>${esc(r.product)}</b></span>` : ''}
        ${r.image ? `<img src="${esc(imgUrl(r.image))}" alt="Foto de ${esc(r.name)}" loading="lazy">` : ''}
        <p>${esc(r.text)}</p>
        <div class="review-actions">
          <button type="button" class="btn btn-ok btn-sm" data-pend="verified">✓ APROBAR · ES MI CLIENTE</button>
          <button type="button" class="btn btn-secondary btn-sm" data-pend="plain">APROBAR SIN SELLO</button>
          <button type="button" class="btn btn-danger btn-sm" data-pend="reject">RECHAZAR</button>
        </div>
      </article>`;
    }).join('');
  }
  $('#pending-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pend]');
    if (!b) return;
    const id = b.closest('.review').dataset.id;
    const r = state.pending.find((x) => String(x.id) === id);
    const act = b.dataset.pend;
    if (act === 'reject' && !confirm(`¿Rechazar la reseña de ${r ? r.name : 'este cliente'}? Se borra junto con su foto.`)) return;
    busy(true, act === 'reject' ? 'Rechazando…' : 'Publicando reseña…');
    try {
      if (act === 'reject') await api('admin-reviews', { action: 'reject', id });
      else await api('admin-reviews', { action: 'approve', id, verified: act === 'verified' });
      state.pending = state.pending.filter((x) => String(x.id) !== id);
      renderPending();
      if (act !== 'reject') loadReviews();
      toast(act === 'reject' ? 'Reseña rechazada' : act === 'verified' ? '¡Publicada con sello de compra verificada!' : 'Reseña publicada');
    } catch (err) { toast(err.message, 'error'); } finally { busy(false); }
  });
  $('#btn-reload-reviews').addEventListener('click', loadPending);

  // ---------------- usuarios (cuentas de clientes) ----------------
  async function loadUsers() {
    const list = $('#user-list');
    list.innerHTML = '<p class="empty">Cargando usuarios…</p>';
    try {
      const { usuarios, beneficio: b } = await api('auth', { action: 'admin-lista' });
      $('#b-activo').checked = b.activo === true;
      $('#b-pct').value = b.porcentaje || 5;
      $('#b-hasta').value = b.hasta || '';
      $('#users-count').textContent = usuarios.length;
      $('#users-count').classList.toggle('hidden', !usuarios.length);
      list.innerHTML = usuarios.map((u) => `
        <div class="card" style="margin-bottom: 12px;" data-user="${esc(u.id)}" data-name="${esc(u.username)}">
          <b>${esc(u.nombre)}</b> · @${esc(u.username)}
          <p class="muted small">${esc(u.email)} · desde el ${new Date(u.createdAt).toLocaleDateString('es-MX')} · ${u.compras} compra${u.compras === 1 ? '' : 's'} en línea · ${u.promos ? '📩 Sí quiere promociones' : 'No pidió promociones'}</p>
          <button type="button" class="btn btn-secondary btn-sm" data-uact="admin-clave">CONTRASEÑA NUEVA</button>
          <button type="button" class="btn btn-ghost btn-sm" data-uact="admin-borrar" style="margin-top: 6px;">BORRAR</button>
          <p class="user-out" role="status"></p>
        </div>`).join('') || '<p class="empty">Todavía no hay cuentas.</p>';
    } catch (err) { list.innerHTML = `<p class="empty">${esc(err.message)}</p>`; }
  }
  $('#btn-reload-users').addEventListener('click', loadUsers);
  $('#user-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-uact]');
    if (!btn) return;
    const card = btn.closest('[data-user]');
    const clave = btn.dataset.uact === 'admin-clave';
    if (!confirm(clave
      ? `¿Crear una contraseña nueva para @${card.dataset.name}? La que tiene dejará de servir. Hazlo solo si estás seguro de que quien te la pide es el dueño de la cuenta.`
      : `¿Borrar la cuenta de @${card.dataset.name}? No se puede deshacer. Sus pedidos no se borran.`)) return;
    busy(true, clave ? 'Creando contraseña…' : 'Borrando…');
    try {
      const r = await api('auth', { action: btn.dataset.uact, id: card.dataset.user });
      if (clave) card.querySelector('.user-out').innerHTML = `Contraseña nueva: <b>${esc(r.temporal)}</b>. Mándasela y pídele que la cambie en su cuenta. No se vuelve a mostrar.`;
      else { toast('Cuenta borrada'); loadUsers(); }
    } catch (err) { toast(err.message, 'error'); } finally { busy(false); }
  });
  $('#benefit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy(true, 'Guardando descuento…');
    try {
      const { beneficio: b } = await api('auth', { action: 'admin-beneficio', beneficio: { activo: $('#b-activo').checked, porcentaje: $('#b-pct').value, hasta: $('#b-hasta').value } });
      toast(b.activo ? `Listo: ${b.porcentaje}% para usuarios` : 'Descuento apagado');
    } catch (err) { toast(err.message, 'error'); } finally { busy(false); }
  });

  // ---------------- textos de la página ----------------
  let textsLoaded = false;
  async function loadTexts() {
    if (textsLoaded) return;
    try {
      const { config } = await api('admin-config', { action: 'get' });
      fillTexts(config || {});
      textsLoaded = true;
    } catch (err) {
      toast(`No se pudieron cargar los textos: ${err.message}`, 'error');
    }
  }
  function tickerRow(value = '') {
    const row = document.createElement('div');
    row.className = 'ticker-row';
    row.innerHTML = `<input type="text" maxlength="120" value="${esc(value)}" placeholder="Ej: ENVÍO GRATIS A TODO MÉXICO"><button type="button" title="Quitar">✕</button>`;
    row.querySelector('button').addEventListener('click', () => { row.remove(); });
    return row;
  }
  function fillTexts(c) {
    const list = $('#ticker-list');
    list.innerHTML = '';
    (c.ticker && c.ticker.length ? c.ticker : ['']).forEach((t) => list.appendChild(tickerRow(t)));
    $('#t-badge').value = c.heroBadge || '';
    $('#t-title').value = c.heroTitle || '';
    $('#t-subtitle').value = c.heroSubtitle || '';
    renderHeroPreview();
  }
  function renderHeroPreview() {
    $('#hero-preview').innerHTML = `
      <div class="preview-label">VISTA PREVIA</div>
      ${$('#t-badge').value ? `<span class="pv-badge">${esc($('#t-badge').value)}</span>` : ''}
      <div class="pv-title">${$('#t-title').value.split('\n').map(esc).join('<br>')}</div>
      <div class="pv-sub">${esc($('#t-subtitle').value)}</div>`;
  }
  ['#t-badge', '#t-title', '#t-subtitle'].forEach((s) => $(s).addEventListener('input', renderHeroPreview));
  $('#btn-add-ticker').addEventListener('click', () => {
    if ($$('#ticker-list .ticker-row').length >= 8) return toast('Máximo 8 anuncios', 'error');
    const row = tickerRow();
    $('#ticker-list').appendChild(row);
    row.querySelector('input').focus();
  });
  $('#texts-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const config = {
      ticker: $$('#ticker-list input').map((i) => i.value.trim()).filter(Boolean),
      heroBadge: $('#t-badge').value.trim(),
      heroTitle: $('#t-title').value.trim(),
      heroSubtitle: $('#t-subtitle').value.trim(),
    };
    if (!config.ticker.length) return toast('Escribe al menos un anuncio', 'error');
    if (!config.heroTitle) return toast('El título no puede ir vacío', 'error');
    busy(true, 'Guardando textos…');
    try {
      const { config: saved } = await api('admin-config', { config });
      fillTexts(saved);
      toast('¡Textos guardados! Se verán en la tienda en 1–2 min.');
    } catch (err) {
      toast(err.message, 'error');
    } finally { busy(false); }
  });

  // ---------------- entrenar a Hype ----------------
  let hypeLoaded = false;
  let hypeHistory = [];
  async function loadHype() {
    if (hypeLoaded) return;
    try {
      const { instructions } = await api('admin-hype', { action: 'get' });
      $('#hype-instructions').value = instructions || '';
      updateHypeCount();
      hypeLoaded = true;
      if (!$('#hype-chat').children.length) hypeSay('bot', '¡Qué onda! Pregúntame algo como si fueras cliente y te contesto con lo que tengas escrito a la izquierda. 🤖');
    } catch (err) { toast(`No se pudo cargar a Hype: ${err.message}`, 'error'); }
  }
  function updateHypeCount() { $('#hype-count').textContent = $('#hype-instructions').value.length.toLocaleString('es-MX'); }
  $('#hype-instructions').addEventListener('input', updateHypeCount);

  function hypeSay(role, text) {
    const div = document.createElement('div');
    div.className = `hype-msg ${role}`;
    // mismo formato que el chat de la tienda: **negritas** y [texto](https://link)
    div.innerHTML = esc(text)
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]*?)\]\((https:\/\/[^\s"'()<>]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    $('#hype-chat').appendChild(div);
    $('#hype-chat').scrollTop = $('#hype-chat').scrollHeight;
    return div;
  }
  async function askHype(q) {
    q = q.trim();
    if (!q) return;
    hypeSay('user', q);
    const typing = hypeSay('bot typing', 'Hype está escribiendo…');
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: q, history: hypeHistory, draft: $('#hype-instructions').value, token: state.token }),
      });
      const data = await res.json().catch(() => ({}));
      typing.remove();
      if (!res.ok) throw new Error(data.error || 'Hype no respondió');
      hypeSay('bot', data.reply);
      hypeHistory.push({ role: 'user', content: q }, { role: 'bot', content: data.reply });
    } catch (err) {
      typing.remove();
      hypeSay('bot', `⚠️ ${err.message}`);
    }
  }
  $('#hype-test-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#hype-q').value; $('#hype-q').value = ''; askHype(q); });
  $$('.hype-suggest button').forEach((b) => b.addEventListener('click', () => askHype(b.dataset.q)));
  $('#btn-hype-reset').addEventListener('click', () => { hypeHistory = []; $('#hype-chat').innerHTML = ''; hypeSay('bot', 'Conversación nueva. ¡Pregúntame algo! 🤖'); });

  $('#hype-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy(true, 'Guardando entrenamiento…');
    try {
      await api('admin-hype', { action: 'save', instructions: $('#hype-instructions').value });
      toast('¡Hype ya aprendió! Los clientes lo verán en 1–2 min.');
    } catch (err) { toast(err.message, 'error'); } finally { busy(false); }
  });

  // ---------------- inicio ----------------
  resetEditor();
  if (state.token) showApp();
})();
