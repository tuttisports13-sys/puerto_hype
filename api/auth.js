// Entradas a la tienda:
//   sin action                → panel de admin (correo y contraseña de Vercel)
//   registro|entrar|salir|yo|pedidos|clave → cuentas de clientes
//   admin-*                   → sección USUARIOS del panel (pide la sesión del admin)
import crypto from 'crypto';
import { createSession, isValidSession } from './_session.js';
import { listOrders, publicView } from './_orders.js';
import {
  createUser, deleteUser, fail, listUsers, login, publicUser, readBeneficio, saveBeneficio,
  sessionCookie, setPassword, userFrom, vigente,
} from './_usuarios.js';

function adminLogin(req, res) {
  const { email, password } = req.body || {};

  // Sin contraseñas por defecto: se configuran en Vercel (ADMIN_EMAIL y ADMIN_PASSWORD).
  const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    return res.status(500).json({ error: 'Admin no configurado' });
  }

  const userEmail = email ? String(email).toLowerCase().trim() : '';
  const userPassword = password ? String(password).trim() : '';

  if (userEmail === ADMIN_EMAIL && userPassword === ADMIN_PASSWORD) {
    return res.status(200).json({ success: true, token: createSession(userEmail) });
  }
  return res.status(401).json({ error: 'Credenciales invalidas' });
}

// Freno a quien pruebe contraseñas o cree cuentas en serie (por servidor, en memoria)
const intentos = new Map();
function freno(clave, max, minutos) {
  const ahora = Date.now();
  if (intentos.size > 5000) intentos.clear();
  const lista = (intentos.get(clave) || []).filter((t) => ahora - t < minutos * 60000);
  if (lista.length >= max) throw fail(`Demasiados intentos. Espera ${minutos} minutos.`, 429);
  lista.push(ahora);
  intentos.set(clave, lista);
}
const ipDe = (req) => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim();

async function cliente(req, res, body) {
  const { action } = body;
  if (action === 'registro') {
    freno(`reg:${ipDe(req)}`, 5, 60);
    const user = await createUser(body);
    res.setHeader('Set-Cookie', sessionCookie(user));
    return { user: publicUser(user), beneficio: vigente(await readBeneficio()) };
  }
  if (action === 'entrar') {
    freno(`ip:${ipDe(req)}`, 20, 15);
    freno(`id:${String(body.identifier ?? '').trim().toLowerCase().slice(0, 80)}`, 8, 15);
    const user = await login(body.identifier, body.password);
    res.setHeader('Set-Cookie', sessionCookie(user));
    return { user: publicUser(user), beneficio: vigente(await readBeneficio()) };
  }
  if (action === 'salir') {
    res.setHeader('Set-Cookie', sessionCookie(null));
    return {};
  }
  const user = await userFrom(req);
  if (action === 'yo') return { user: user ? publicUser(user) : null, beneficio: vigente(await readBeneficio()) };
  if (!user) throw fail('Inicia sesión para continuar', 403);
  if (action === 'pedidos') {
    const orders = (await listOrders()).filter((o) => o.userId === user.id && o.status !== 'cancelado');
    return { pedidos: orders.slice(0, 50).map(publicView) };
  }
  if (action === 'clave') {
    freno(`clave:${user.id}`, 8, 15);
    const u = await setPassword(user.id, body.nueva, String(body.actual ?? ''));
    res.setHeader('Set-Cookie', sessionCookie(u));
    return {};
  }
  throw fail('Acción no válida');
}

async function admin(body) {
  if (body.action === 'admin-lista') {
    const [users, orders, beneficio] = await Promise.all([listUsers(), listOrders(), readBeneficio()]);
    const pagados = new Set(['pagado', 'guia_lista', 'enviado']);
    return {
      beneficio,
      usuarios: users.map((u) => ({ ...publicUser(u), compras: orders.filter((o) => o.userId === u.id && pagados.has(o.status)).length })),
    };
  }
  if (body.action === 'admin-beneficio') return { beneficio: await saveBeneficio(body.beneficio) };
  if (body.action === 'admin-clave') {
    const temporal = crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x') + crypto.randomInt(10, 99);
    await setPassword(String(body.id || ''), temporal);
    return { temporal };
  }
  if (body.action === 'admin-borrar') { await deleteUser(String(body.id || '')); return {}; }
  throw fail('Acción no válida');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  const body = req.body || {};
  if (!body.action) return adminLogin(req, res);
  res.setHeader('Cache-Control', 'no-store');
  try {
    let out;
    if (String(body.action).startsWith('admin-')) {
      if (!isValidSession(body.token)) return res.status(401).json({ error: 'Tu sesión expiró. Vuelve a entrar.' });
      out = await admin(body);
    } else out = await cliente(req, res, body);
    return res.status(200).json({ success: true, ...out });
  } catch (err) {
    const status = err.status && err.status < 500 && err.status !== 401 ? err.status : 500;
    if (status === 500) console.error('auth', body.action, err);
    return res.status(status).json({ success: false, error: status === 500 ? 'Tuvimos un problema. Intenta de nuevo en un momento.' : err.message });
  }
}
