// Clientes con cuenta: dejan su reseña desde la web, pero NO se publica sola:
// queda en data/reviews_pending.json hasta que el admin la apruebe (y confirme si es compra real).
import { requirePost, updateJson, uploadImage } from './_github.js';
import { userFrom } from './_usuarios.js';

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const MAX_PENDING = 100; // evita que alguien llene la lista con spam
const MAX_POR_CLIENTE = 3; // reseñas por aprobar de una misma cuenta

export default async function handler(req, res) {
  const body = requirePost(req, res);
  if (!body) return;

  try {
    // Campo trampa: los humanos no lo ven; los bots de spam suelen llenarlo
    if (body.website) return res.status(200).json({ success: true });

    const user = await userFrom(req);
    if (!user) return res.status(403).json({ error: 'Inicia sesión o crea tu cuenta para dejar tu reseña' });

    const name = text(body.name, 40);
    const opinion = String(body.text ?? '').trim().slice(0, 600);
    const product = text(body.product, 120);
    const stars = Math.round(Number(body.stars));
    if (name.length < 2 || opinion.length < 5) return res.status(400).json({ error: 'Escribe tu nombre y tu opinión' });
    if (!(stars >= 1 && stars <= 5)) return res.status(400).json({ error: 'Elige de 1 a 5 estrellas' });

    let image = '';
    if (body.imageBase64) image = await uploadImage(body.imageBase64, 'reviews');

    // uid es un código al azar: este archivo es público y no debe llevar correo ni usuario
    const review = { id: Date.now(), uid: user.id, name, stars, text: opinion, image, product, date: new Date().toISOString().slice(0, 10) };
    await updateJson('data/reviews_pending.json', (list) => {
      if (list.length >= MAX_PENDING) throw Object.assign(new Error('Hay muchas reseñas por revisar. Intenta más tarde.'), { status: 429 });
      if (list.filter((r) => r.uid === user.id).length >= MAX_POR_CLIENTE) throw Object.assign(new Error('Ya tienes reseñas por revisar. En cuanto las publiquemos puedes dejar otra.'), { status: 429 });
      return [review, ...list];
    }, 'Reseña nueva por aprobar');

    return res.status(200).json({ success: true, pending: true });
  } catch (error) {
    console.error(error);
    return res.status(error.status || 500).json({ error: error.message });
  }
}
