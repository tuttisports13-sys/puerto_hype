// Vista previa de los links de producto (/?p=ID) al compartirlos por WhatsApp, Facebook, Instagram, etc.
// Solo actúa cuando quien pide la página es el robot que arma la vista previa: le entrega la misma
// página con la foto y el nombre del producto. Los clientes siguen recibiendo la página normal.
export const config = { matcher: '/' };

const BOTS = /facebookexternalhit|facebot|meta-externalagent|whatsapp|twitterbot|telegrambot|linkedinbot|slackbot|discordbot|pinterest/i;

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

export default async function middleware(request) {
  try {
    if (!BOTS.test(request.headers.get('user-agent') || '')) return;
    const url = new URL(request.url);
    const id = url.searchParams.get('p');
    if (!id || !/^[\w.-]{1,120}$/.test(id)) return;

    const [product, page] = await Promise.all([findProduct(id, url.origin), fetch(`${url.origin}/index.html`)]);
    if (!product || !product.name || !product.image || !page.ok) return;

    const title = esc(`${product.name.trim()} | Puerto Hype`);
    const values = {
      'og:title': title,
      'twitter:title': title,
      'og:description': 'Míralo en Puerto Hype. Envíos a todo México.',
      'twitter:description': 'Míralo en Puerto Hype. Envíos a todo México.',
      'og:url': esc(`${url.origin}/?p=${encodeURIComponent(id)}`),
      'og:image': esc(new URL(product.image, `${url.origin}/`).href),
    };
    values['twitter:image'] = values['og:image'];

    const html = (await page.text())
      .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
      .replace(/(<meta (?:property|name)="((?:og|twitter):[a-z]+)" content=")[^"]*(")/g,
        (all, a, key, b) => (values[key] ? a + values[key] + b : all));
    return new Response(html, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    });
  } catch (e) {
    return; // ante cualquier falla, la página normal
  }
}
