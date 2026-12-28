// Pixel de Meta "Puerto Hype Web". Mide: visitas, jerseys vistos, carrito, pago y pedidos por WhatsApp.
// Nunca manda nombre, teléfono, correo, dirección ni el link privado del pedido.
(function () {
  var PIXEL_ID = '1950506932447054';
  var EN_VIVO = location.hostname === 'puerto-hype.vercel.app';
  // Para no contar tus propias visitas: abre una vez la tienda con ?medir=0 (y ?medir=1 para volver a contar)
  var apagado = false;
  try {
    var m = new URLSearchParams(location.search).get('medir');
    if (m === '0') localStorage.setItem('ph_no_medir', '1');
    if (m === '1') localStorage.removeItem('ph_no_medir');
    apagado = localStorage.getItem('ph_no_medir') === '1' || localStorage.getItem('ph_probar_pago') === '1';
  } catch (e) { /* sin almacenamiento */ }

  var listo = false;
  var cola = [];
  var ultimo = '';

  function mandar(evento, datos, id) {
    if (!EN_VIVO) { (window.__phEventos = window.__phEventos || []).push([evento, datos || {}, id || '']); return; }
    try { window.fbq('track', evento, datos || {}, id ? { eventID: id } : undefined); } catch (e) { /* medir nunca debe estorbar la compra */ }
  }

  window.phPixel = function (evento, datos, id) {
    if (apagado) return;
    // La ficha se vuelve a pintar sola cuando cambia el stock: no es otra vista
    if (evento === 'ViewContent') {
      var firma = JSON.stringify(datos || {});
      if (firma === ultimo) return;
      ultimo = firma;
    }
    if (listo) mandar(evento, datos, id); else cola.push([evento, datos, id]);
  };

  // Datos de productos para Meta. Lo que está "por cotizar" no lleva precio.
  window.phPixelItems = function (items, total) {
    var d = {
      content_type: 'product',
      content_ids: items.map(function (i) { return String(i.id); }),
      contents: items.map(function (i) { return { id: String(i.id), quantity: i.quantity || 1 }; }),
      num_items: items.reduce(function (s, i) { return s + (i.quantity || 1); }, 0),
      currency: 'MXN',
      value: Number(total) || 0,
    };
    if (items.length === 1) d.content_name = items[0].name;
    return d;
  };

  function iniciar() {
    if (apagado) return;
    // checkout.js ya limpió de la dirección el folio y la llave del pedido; si siguieran ahí, no se mide
    if (/[?&](pedido|t|payment_id|collection_id)=/.test(location.search)) return;
    if (EN_VIVO) {
      !function (f, b, e, v, n, t, s) {
        if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
        if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0;
        t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
      }(window, document, 'script', 'https://connect.facebook.net/es_LA/fbevents.js');
      window.fbq.disablePushState = true;                // abrir una ficha no cuenta como otra visita
      window.fbq('set', 'autoConfig', false, PIXEL_ID);  // sin captura automática de botones ni formularios
      window.fbq('init', PIXEL_ID);
    }
    listo = true;
    mandar('PageView');
    cola.splice(0).forEach(function (c) { mandar(c[0], c[1], c[2]); });
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href*="wa.me/"]');
    if (a) window.phPixel('Contact', { content_name: 'WhatsApp' });
  });

  // Espera a que checkout.js limpie la dirección (lo hace en DOMContentLoaded)
  function luego() {
    setTimeout(iniciar, 0);
    if (/[?&]medir=0/.test(location.search) && typeof showToast === 'function') showToast('Listo: tus visitas ya no se miden en este navegador');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', luego); else luego();
})();
