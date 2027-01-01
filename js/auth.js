// Puerto Hype - User Authentication & Orders Manager
// Manejo de cuentas de usuario, sesiones y registro de compras

const UserManager = (function() {
  const USERS_KEY = 'puerto_hype_users_db';
  const ACTIVE_USER_KEY = 'puerto_hype_active_user';
  const ORDERS_KEY = 'puerto_hype_orders_db';

  // Las cuentas viejas vivían solo en este navegador, con la contraseña a la vista: se borran.
  try { localStorage.removeItem(USERS_KEY); } catch (e) { /* sin almacenamiento */ }

  let beneficio = null;   // { porcentaje, hasta } si hay descuento para usuarios activo
  let pedidosWeb = [];    // pedidos pagados en línea, vienen del servidor

  async function api(payload) {
    let res;
    try {
      res = await fetch('/api/auth', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    } catch (e) {
      return { success: false, error: 'No hay conexión. Intenta de nuevo.' };
    }
    const data = await res.json().catch(() => ({}));
    return res.ok && data.success ? data : { success: false, status: res.status, error: data.error || 'No pudimos conectar. Intenta de nuevo.' };
  }

  // La sesión va en una cookie segura; aquí solo se guarda el nombre para pintarlo al instante
  function _setUser(user) {
    try {
      if (user) localStorage.setItem(ACTIVE_USER_KEY, JSON.stringify(user));
      else localStorage.removeItem(ACTIVE_USER_KEY);
    } catch (e) { /* sin almacenamiento */ }
    if (!user) pedidosWeb = [];
  }
  function _pintar() {
    updateUserUI();
    if (typeof window.updateCartUI === 'function') window.updateCartUI();
  }

  function _loadOrders() {
    try {
      return JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]');
    } catch (e) {
      return [];
    }
  }

  function _saveOrders(orders) {
    try {
      localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
    } catch (e) {
      console.error('Error saving orders:', e);
    }
  }

  function getCurrentUser() {
    try {
      const data = localStorage.getItem(ACTIVE_USER_KEY);
      return data ? JSON.parse(data) : null;
    } catch (e) {
      return null;
    }
  }

  async function registerUser(datos) {
    const r = await api({ action: 'registro', ...datos });
    if (!r.success) return r;
    _setUser(r.user);
    beneficio = r.beneficio || null;
    // Los pedidos por WhatsApp que hizo aquí como invitado pasan a su cuenta
    const orders = _loadOrders();
    orders.forEach(o => {
      if (!o.userId || o.userId.startsWith('guest_')) {
        o.userId = r.user.id;
        o.username = r.user.username;
        o.email = r.user.email;
      }
    });
    _saveOrders(orders);
    _pintar();
    return r;
  }

  async function loginUser(identifier, password) {
    const r = await api({ action: 'entrar', identifier, password });
    if (!r.success) return r;
    _setUser(r.user);
    beneficio = r.beneficio || null;
    _pintar();
    return r;
  }

  async function logoutUser() {
    const r = await api({ action: 'salir' });
    if (!r.success) return r;
    _setUser(null);
    _pintar();
    return r;
  }

  const changePassword = (actual, nueva) => api({ action: 'clave', actual, nueva });

  /** Pregunta al servidor quién está conectado y si hay descuento para usuarios. */
  async function refresh() {
    const r = await api({ action: 'yo' });
    if (!r.success) return; // sin conexión: se queda como estaba, sin descuento
    _setUser(r.user);
    beneficio = r.beneficio || null;
    _pintar();
  }

  async function loadWebOrders() {
    const r = await api({ action: 'pedidos' });
    if (!r.success) return false;
    pedidosWeb = r.pedidos || [];
    return true;
  }

  // Misma cuenta que aplicarDescuento() en api/_usuarios.js; el que cobra siempre es el servidor
  const getBeneficio = () => beneficio;
  const porcentaje = () => (getCurrentUser() && beneficio ? beneficio.porcentaje : 0);
  const precioUsuario = (unit) => Math.round(unit * (100 - porcentaje()) / 100);

  function saveOrder(orderData) {
    const user = getCurrentUser();
    const folio = '#PH-' + Math.floor(10000 + Math.random() * 90000);

    const newOrder = {
      id: 'ord_' + Date.now(),
      folio: folio,
      userId: user ? user.id : 'guest_' + Date.now(),
      username: user ? user.username : 'Invitado',
      email: user ? user.email : '',
      date: new Date().toISOString(),
      items: (orderData.items || []).map(item => ({
        name: item.name || 'Producto',
        size: item.size || (item.sizes && item.sizes[0]) || 'Única',
        quantity: item.quantity || 1,
        price: item.finalPrice || item.price || 0,
        isCustom: !!item.customization,
        customization: item.customization || null,
        image: item.image || ''
      })),
      totalPieces: orderData.totalPieces || (orderData.items || []).reduce((s, i) => s + (i.quantity || 1), 0),
      subtotal: orderData.subtotal || 0,
      total: orderData.total || 0,
      hasPreorderItems: !!orderData.hasPreorderItems,
      status: 'Registrado (Envío WhatsApp)',
      statusBadge: 'badge-registered'
    };

    const orders = _loadOrders();
    orders.unshift(newOrder);
    _saveOrders(orders);

    updateUserUI();
    return newOrder;
  }

  function getUserOrders(targetUserId) {
    const user = getCurrentUser();
    const uid = targetUserId || (user ? user.id : null);
    const orders = _loadOrders();

    if (!uid) {
      // Para invitados, retornar los pedidos más recientes sin usuario fijo
      return orders.filter(o => !o.userId || o.userId.startsWith('guest_'));
    }

    return orders.filter(o => o.userId === uid);
  }

  return {
    getCurrentUser,
    registerUser,
    loginUser,
    logoutUser,
    changePassword,
    refresh,
    loadWebOrders,
    getWebOrders: () => pedidosWeb,
    getBeneficio,
    porcentaje,
    precioUsuario,
    saveOrder,
    getUserOrders
  };
})();

window.UserManager = UserManager;

// UI Handlers & Interactivity
function handleAccountButtonClick(tab = 'login') {
  const user = UserManager.getCurrentUser();
  if (user) {
    openAccountDrawer();
  } else {
    openAuthModal(tab);
  }
}

function openAuthModal(initialTab = 'login') {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  switchAuthTab(initialTab);
  clearAuthAlert();
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeAuthModal() {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  modal.classList.remove('open');
  document.body.style.overflow = '';
}

// Cerró la ventana sin entrar: ya no quería dejar su reseña
function cancelAuthModal() {
  const veniaDeResena = window.phResenaPendiente;
  window.phResenaPendiente = false;
  closeAuthModal();
  if (veniaDeResena) openReviewModal({ product: resenaProducto }); // lo que escribió sigue ahí
}

// La reseña ya está escrita: solo faltan correo y contraseña. Nombre y usuario se llenan solos.
function pedirCuentaParaResena(tab, error) {
  const nombre = document.getElementById('review-name').value.trim();
  const base = nombre.normalize('NFD').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8) || 'cliente';
  document.getElementById('register-name').value = nombre;
  document.getElementById('register-username').value = `${base}_${Math.floor(1000 + Math.random() * 9000)}`;
  closeReviewModal();
  window.phResenaPendiente = true;
  openAuthModal(tab);
  if (error) showAuthAlert(error, 'error');
}

function switchAuthTab(tab) {
  const tabLogin = document.getElementById('tab-login');
  const tabRegister = document.getElementById('tab-register');
  const formLogin = document.getElementById('form-login');
  const formRegister = document.getElementById('form-register');
  const title = document.getElementById('auth-modal-title');
  const subtitle = document.querySelector('.auth-modal-subtitle');

  clearAuthAlert();
  const resena = Boolean(window.phResenaPendiente);
  document.getElementById('auth-modal').classList.toggle('para-resena', resena);
  document.querySelector('#form-register [type="submit"]').textContent = resena ? 'ENVIAR MI RESEÑA' : 'CREAR MI CUENTA';
  document.querySelector('#form-login [type="submit"]').textContent = resena ? 'ENTRAR Y ENVIAR MI RESEÑA' : 'ENTRAR A MI CUENTA';

  if (tab === 'register') {
    if (tabLogin) tabLogin.classList.remove('active');
    if (tabRegister) tabRegister.classList.add('active');
    if (formLogin) formLogin.style.display = 'none';
    if (formRegister) formRegister.style.display = 'flex';
    if (title) title.textContent = 'CREAR TU CUENTA';
    if (subtitle) subtitle.textContent = 'Guarda tus pedidos y recibe descuentos solo para usuarios.';
  } else {
    if (tabRegister) tabRegister.classList.remove('active');
    if (tabLogin) tabLogin.classList.add('active');
    if (formRegister) formRegister.style.display = 'none';
    if (formLogin) formLogin.style.display = 'flex';
    if (title) title.textContent = 'INICIAR SESIÓN';
    if (subtitle) subtitle.textContent = 'Mira tus pedidos y usa tus descuentos de usuario.';
  }
  if (resena) {
    if (title) title.textContent = 'ÚLTIMO PASO';
    if (subtitle) subtitle.textContent = tab === 'register' ? 'Pon tu correo y una contraseña, y tu reseña se envía sola.' : 'Entra y tu reseña se envía sola.';
  }
}

function showAuthAlert(message, type = 'error') {
  const alertEl = document.getElementById('auth-alert');
  if (!alertEl) return;
  alertEl.textContent = message;
  alertEl.className = 'auth-alert ' + (type === 'success' ? 'success' : 'error');
  alertEl.style.display = 'block';
}

function clearAuthAlert() {
  const alertEl = document.getElementById('auth-alert');
  if (!alertEl) return;
  alertEl.style.display = 'none';
  alertEl.textContent = '';
}

async function enviarAuth(form, trabajo) {
  const btn = form.querySelector('[type="submit"]');
  if (btn.disabled) return;
  const texto = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'UN MOMENTO…';
  clearAuthAlert();
  try { await trabajo(); } finally { btn.disabled = false; btn.textContent = texto; }
}

function handleLoginSubmit(event) {
  event.preventDefault();
  const idInput = document.getElementById('login-identifier');
  const passInput = document.getElementById('login-password');
  return enviarAuth(event.target, async () => {
    const res = await UserManager.loginUser(idInput.value, passInput.value);
    if (!res.success) return showAuthAlert(res.error, 'error');
    passInput.value = '';
    closeAuthModal();
    despuesDeEntrar();
    if (typeof showToast === 'function') showToast(`¡Bienvenido de vuelta, @${res.user.username}!`);
  });
}

function handleRegisterSubmit(event) {
  event.preventDefault();
  const v = (id) => document.getElementById(id).value;
  return enviarAuth(event.target, async () => {
    const res = await UserManager.registerUser({
      nombre: v('register-name'), username: v('register-username'), email: v('register-email'), password: v('register-password'),
      promos: document.getElementById('register-promos').checked,
    });
    if (!res.success) return showAuthAlert(res.error, 'error');
    document.getElementById('register-password').value = '';
    closeAuthModal();
    despuesDeEntrar();
    if (typeof showToast === 'function') showToast(`¡Cuenta creada! Bienvenido, @${res.user.username}`);
  });
}

async function handleChangePassword(event) {
  event.preventDefault();
  const form = event.target;
  const msg = document.getElementById('clave-msg');
  const btn = form.querySelector('[type="submit"]');
  btn.disabled = true;
  const res = await UserManager.changePassword(form.actual.value, form.nueva.value);
  btn.disabled = false;
  msg.textContent = res.success ? 'Listo, tu contraseña cambió.' : res.error;
  msg.className = 'clave-msg ' + (res.success ? 'ok' : 'mal');
  if (res.success) form.reset();
}

// Si ya había escrito su reseña, se manda sola; si no, su cuenta
function despuesDeEntrar() {
  if (window.phResenaPendiente && typeof openReviewModal === 'function') {
    window.phResenaPendiente = false;
    openReviewModal({ product: resenaProducto }); // si algo falla, aquí ve el motivo
    submitReview();
  } else openAccountDrawer();
}

function openAccountDrawer() {
  const drawer = document.getElementById('account-drawer');
  const overlay = document.getElementById('account-overlay');
  if (!drawer || !overlay) return;

  renderAccountOrders();
  UserManager.loadWebOrders().then((ok) => { if (ok) renderAccountOrders(); });
  drawer.classList.add('open');
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeAccountDrawer() {
  const drawer = document.getElementById('account-drawer');
  const overlay = document.getElementById('account-overlay');
  if (drawer) drawer.classList.remove('open');
  if (overlay) overlay.classList.remove('open');
  document.body.style.overflow = '';
}

async function handleLogout() {
  if (!confirm('¿Deseas cerrar tu sesión?')) return;
  const res = await UserManager.logoutUser();
  if (res.success) closeAccountDrawer();
  if (typeof showToast === 'function') showToast(res.success ? 'Has cerrado sesión correctamente' : res.error);
}

// Aviso del descuento para usuarios: en el registro, en la cuenta y en el carrito
function pintarBeneficio(user) {
  const b = UserManager.getBeneficio();
  const vence = b && b.hasta ? ` Hasta el ${new Date(`${b.hasta}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}.` : '';
  const pon = (id, texto) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = texto;
    el.hidden = !texto;
  };
  pon('auth-beneficio', b ? `🎁 ${b.porcentaje}% de descuento por tener cuenta.${vence} No aplica en mayoreo.` : '');
  pon('account-beneficio', b && user ? `🎁 Tienes ${b.porcentaje}% de descuento.${vence} Se aplica solo en tu carrito. No aplica en mayoreo.` : '');
  pon('cart-beneficio', b && !user ? `🎁 Crea tu cuenta y llévate ${b.porcentaje}% de descuento` : '');
}

function updateUserUI() {
  const user = UserManager.getCurrentUser();
  const headerBtn = document.getElementById('btn-user-account');
  const headerLabel = document.getElementById('user-header-label');
  const avatar = document.getElementById('account-avatar');
  const usernameEl = document.getElementById('account-username');
  const emailEl = document.getElementById('account-email');

  if (user) {
    if (headerBtn) {
      headerBtn.classList.add('logged-in');
      headerBtn.title = `Mi Cuenta (@${user.username})`;
    }
    if (headerLabel) {
      headerLabel.textContent = `@${user.username}`;
      headerLabel.style.display = 'inline-block';
    }
    if (avatar) {
      avatar.textContent = user.username.substring(0, 2).toUpperCase();
    }
    if (usernameEl) {
      usernameEl.textContent = `@${user.username}`;
    }
    if (emailEl) {
      emailEl.textContent = user.email;
    }
  } else {
    if (headerBtn) {
      headerBtn.classList.remove('logged-in');
      headerBtn.title = 'Iniciar Sesión / Registro';
    }
    if (headerLabel) {
      headerLabel.textContent = '';
      headerLabel.style.display = 'none';
    }
    if (avatar) {
      avatar.textContent = 'PH';
    }
    if (usernameEl) {
      usernameEl.textContent = '@invitado';
    }
    if (emailEl) {
      emailEl.textContent = 'Inicia sesión para ver tu perfil';
    }
  }

  const nombreEl = document.getElementById('account-nombre');
  if (nombreEl) nombreEl.textContent = user && user.nombre ? user.nombre : '';
  pintarBeneficio(user);
  renderAccountOrders();
}

const ESTADO_WEB = {
  pagado: '✅ Pagado', guia_lista: '📦 Guía lista', enviado: '🚚 Enviado', pendiente_pago: '⏳ Esperando pago', rechazado: '⚠️ Pago rechazado',
};
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

// Pedido pagado en línea con la misma forma que los de WhatsApp, para pintarlos juntos
function pedidoWebATarjeta(o) {
  const catalogo = typeof STOCK_PRODUCTS !== 'undefined' ? STOCK_PRODUCTS.concat(SPORTS_PRODUCTS) : [];
  return {
    folio: o.folio, date: o.createdAt, status: ESTADO_WEB[o.status] || 'En revisión', enLinea: true,
    pagado: ['pagado', 'guia_lista', 'enviado'].includes(o.status),
    items: o.lines.map((l) => ({
      name: l.name, size: l.size, quantity: l.quantity, price: l.total / l.quantity, isCustom: Boolean(l.customization),
      image: (catalogo.find((p) => p.id === l.id) || {}).image || '',
    })),
    totalPieces: o.lines.reduce((s, l) => s + l.quantity, 0), total: o.total, tracking: o.tracking,
  };
}

function renderAccountOrders() {
  const user = UserManager.getCurrentUser();
  const orders = UserManager.getWebOrders().map(pedidoWebATarjeta)
    .concat(UserManager.getUserOrders(user ? user.id : null))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  const container = document.getElementById('account-orders-list');
  const totalOrdersEl = document.getElementById('account-total-orders');
  const totalPiecesEl = document.getElementById('account-total-pieces');
  const countPill = document.getElementById('account-orders-count-pill');

  // Los pagos en línea solo cuentan como compra si ya se pagaron
  const compras = orders.filter((o) => !o.enLinea || o.pagado);
  const totalPieces = compras.reduce((sum, o) => sum + (o.totalPieces || 0), 0);

  if (totalOrdersEl) totalOrdersEl.textContent = compras.length;
  if (totalPiecesEl) totalPiecesEl.textContent = totalPieces;
  if (countPill) countPill.textContent = `${orders.length} pedido${orders.length === 1 ? '' : 's'}`;

  if (!container) return;

  if (orders.length === 0) {
    container.innerHTML = `
      <div class="orders-empty-state">
        <div class="empty-icon-box">
          <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect>
            <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path>
          </svg>
        </div>
        <h4>No tienes compras registradas aún</h4>
        <p>Compra con tu sesión iniciada y aquí verás tus pedidos y tu número de guía.</p>
        <button class="btn btn-primary" onclick="closeAccountDrawer(); window.resetView();" style="margin-top: 14px; font-size: 0.8rem; padding: 10px 18px;">
          EXPLORAR CATÁLOGO
        </button>
      </div>
    `;
    return;
  }

  container.innerHTML = orders.map(order => {
    const formattedDate = new Date(order.date).toLocaleDateString('es-MX', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    const itemsHtml = (order.items || []).map(item => `
      <div class="order-item-row">
        <img src="${escHtml(item.image) || 'images/stock/IMG_2245.jpg'}" alt="${escHtml(item.name)}" class="order-item-thumb" onerror="this.src='https://images.unsplash.com/photo-1552346154-21d32810aba3?w=100'">
        <div class="order-item-details">
          <div class="order-item-title">${escHtml(item.name)}</div>
          <div class="order-item-meta">
            <span>Talla: <strong>${escHtml(item.size)}</strong></span>
            <span>Cant: <strong>${item.quantity}</strong></span>
            ${item.isCustom ? '<span style="color:var(--neon-lime)">• Personalizado</span>' : ''}
          </div>
        </div>
        <div class="order-item-price">
          ${item.price > 0 ? '$' + (item.price * item.quantity).toLocaleString() + ' MXN' : '<span style="color:var(--neon-lime)">Cotizado</span>'}
        </div>
      </div>
    `).join('');

    const totalDisplay = order.total > 0 
      ? `$${order.total.toLocaleString()} MXN` 
      : (order.hasPreorderItems ? 'Por Cotizar' : '$0 MXN');

    const whatsappMessage = encodeURIComponent(
      `Hola Puerto Hype! Quiero consultar el estatus de mi pedido *${order.folio}* realizado el ${formattedDate}. Usuario: @${(user && user.username) || order.username || 'Cliente'}.`
    );

    return `
      <div class="order-card">
        <div class="order-card-header">
          <div class="order-folio-wrap">
            <span class="order-folio">${order.folio}</span>
            <span class="order-date">${formattedDate}</span>
          </div>
          <span class="order-status-badge ${order.statusBadge || 'badge-registered'}">
            ${escHtml(order.enLinea ? order.status : '🟢 Registrado')}
          </span>
        </div>

        <div class="order-card-body">
          ${itemsHtml}
        </div>

        ${order.tracking ? `<div class="order-guia">Guía: <strong>${escHtml(order.tracking.number)}</strong>${/^https:\/\//.test(order.tracking.url) ? ` · <a href="${escHtml(order.tracking.url)}" target="_blank" rel="noopener">Rastrear ↗</a>` : ''}</div>` : ''}
        <div class="order-card-footer">
          <div class="order-total-info">
            <span class="order-total-label">Total (${order.totalPieces || 1} pzas):</span>
            <span class="order-total-val">${totalDisplay}</span>
          </div>
          <a href="https://wa.me/522291018739?text=${whatsappMessage}" target="_blank" rel="noopener" class="btn-order-wa">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>
            Consultar Estatus
          </a>
        </div>
        ${!order.enLinea || order.pagado ? `<button type="button" class="rv-link" data-producto="${escHtml(((order.items || [])[0] || {}).name)}" onclick="closeAccountDrawer(); openReviewModal({ product: this.dataset.producto })">★ Dejar reseña de esta compra</button>` : ''}
      </div>
    `;
  }).join('');
}

// Inicializar al cargar
document.addEventListener('DOMContentLoaded', () => {
  updateUserUI();
  // Enlaces de historias y anuncios: ?cuenta=1 abre el registro y ?resena=1 la reseña
  const q = new URLSearchParams(location.search);
  UserManager.refresh().then(() => {
    if (q.has('resena') && typeof openReviewModal === 'function') openReviewModal();
    else if (q.has('cuenta')) handleAccountButtonClick('register');
  });
});
