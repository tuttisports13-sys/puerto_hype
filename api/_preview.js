// Vista previa de los links de producto (/?p=ID) al compartirlos por WhatsApp, Facebook, Instagram, etc.
// vercel.json manda aquí SOLO a los robots que arman la vista previa (/api/img?og=ID); los clientes
// siguen entrando a la página normal. Vive dentro de api/img.js porque el plan permite 12 funciones.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Lee un campo de texto dentro del bloque de un producto en js/app.js */
function field(block, key) {
  const m = block.match(new RegExp(`"${key}":\\s*("(?:[^"\\\\]|\\\\.)*")`));
  return m ? JSON.parse(m[1]) : null;
}

async function findProduct(id, origin) {
  const stock = await fetch(`${origin}/data/stock_products.json`);
  if (stock.ok) {
    const p = (await stock.json()).find((x) => x.id === id);
    if (p) return p.hidden || p.testOnly ? null : p;
  }
  // "Por pedido": el catálogo vive dentro de js/app.js
  const res = await fetch(`${origin}/js/app.js`);
  if (!res.ok) return null;
  const src = await res.text();
  const at = src.indexOf(`"id": "${id}"`);
  if (at < 0) return null;
  const next = src.indexOf('"id":', at + 5);
  const block = src.slice(at, next < 0 ? at + 6000 : next);
  return { name: field(block, 'name'), image: field(block, 'image') };
}

export async function sendPreview(id, req, res) {
  const origin = `https://${req.headers.host}`;
  let product = null;
  try {
    if (/^[\w.-]{1,120}$/.test(id)) product = await findProduct(id, origin);
  } catch (e) { /* sin producto: vista previa general */ }
  const found = !!(product && product.name && product.image);

  const title = esc(found ? `${product.name.trim()} | Puerto Hype` : 'Puerto Hype | Streetwear & Sneakers Mayorista en México');
  const image = esc(new URL(found ? product.image : 'images/hero-bg.jpg', `${origin}/`).href);
  const link = found ? `/?p=${encodeURIComponent(id)}` : '/';
  const desc = 'Míralo en Puerto Hype. Envíos a todo México.';

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600');
  return res.status(200).send(`<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><title>${title}</title>
<meta name="robots" content="noindex">
<meta name="description" content="${desc}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Puerto Hype">
<meta property="og:locale" content="es_MX">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:image" content="${image}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${desc}">
<meta name="twitter:image" content="${image}">
<script>location.replace(${JSON.stringify(link)});</script>
</head><body><a href="${esc(link)}">${title}</a></body></html>`);
}
