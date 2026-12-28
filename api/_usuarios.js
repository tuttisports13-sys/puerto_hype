// Cuentas de clientes. El repo es público: todo se guarda CIFRADO en data/users.enc.json con la misma
// llave de los pedidos (ORDERS_KEY) y las contraseñas además van con scrypt (nadie las puede leer).
import crypto from 'crypto';
import { promisify } from 'util';
import { readJson, updateJson } from './_github.js';
import { decrypt, encrypt, sign, verify } from './_orders.js';

const FILE = 'data/users.enc.json';
const BENEFICIO_FILE = 'data/beneficio_usuarios.json';
const COOKIE = 'ph_sesion';
const DIAS_SESION = 60;
const MAX_USUARIOS = 5000;
const scrypt = promisify(crypto.scrypt);

export const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export const cleanUsername = (v) => String(v ?? '').trim().replace(/^@/, '').slice(0, 40);
export const cleanEmail = (v) => String(v ?? '').trim().toLowerCase().slice(0, 80);

export function checkPassword(v) {
  const p = typeof v === 'string' ? v : '';
  if (p.length < 8) throw fail('La contraseña debe tener mínimo 8 caracteres');
  if (p.length > 100) throw fail('La contraseña es demasiado larga');
  return p;
}

// ---------- contraseñas ----------
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 32);
  return `${salt.toString('base64')}:${key.toString('base64')}`;
}
const SEÑUELO = `${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(32).toString('base64')}`;
async function samePassword(password, stored) {
  const [salt, key] = String(stored || SEÑUELO).split(':');
  const got = await scrypt(String(password ?? '').slice(0, 100), Buffer.from(salt, 'base64'), 32);
  return crypto.timingSafeEqual(got, Buffer.from(key, 'base64')) && Boolean(stored);
}

// ---------- usuarios ----------
export async function listUsers() {
  const { data } = await readJson(FILE, null);
  return decrypt(data);
}

async function change(mutate, message) {
  let out;
  await updateJson(FILE, async (box) => {
    const list = decrypt(box);
    out = await mutate(list);
    return encrypt(list);
  }, message, null);
  return out;
}

export const publicUser = (u) => ({ id: u.id, username: u.username, nombre: u.nombre, email: u.email, promos: u.promos === true, createdAt: u.createdAt });

export async function createUser(b) {
  const nombre = text(b.nombre, 60);
  const username = cleanUsername(b.username);
  const email = cleanEmail(b.email);
  if (nombre.length < 2) throw fail('Escribe tu nombre');
  if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(username)) throw fail('El usuario lleva de 3 a 20 letras, números, puntos o guiones, sin espacios');
  if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/.test(email)) throw fail('Escribe un correo válido');
  const pass = await hashPassword(checkPassword(b.password));
  return change((list) => {
    if (list.some((u) => u.username.toLowerCase() === username.toLowerCase())) throw fail(`@${username} ya está ocupado. Elige otro.`);
    if (list.some((u) => u.email === email)) throw fail('Ese correo ya tiene cuenta. Inicia sesión.');
    if (list.length >= MAX_USUARIOS) throw fail('Por ahora no podemos crear más cuentas. Escríbenos por WhatsApp.');
    const user = { id: `u_${crypto.randomBytes(8).toString('hex')}`, username, nombre, email, promos: b.promos === true, pass, v: 1, createdAt: new Date().toISOString() };
    list.unshift(user);
    return user;
  }, 'Cuenta de cliente nueva');
}

export async function login(identifier, password) {
  const id = String(identifier ?? '').trim().toLowerCase().replace(/^@/, '');
  const user = (await listUsers()).find((u) => u.email === id || u.username.toLowerCase() === id);
  // Mismo tiempo y mismo mensaje exista o no la cuenta
  if (!(await samePassword(password, user && user.pass))) throw fail('Usuario o contraseña incorrectos', 403);
  return user;
}

/** Cambia la contraseña y cierra las demás sesiones (sube la versión `v`). */
export async function setPassword(id, password, actual) {
  const pass = await hashPassword(checkPassword(password));
  return change(async (list) => {
    const u = list.find((x) => x.id === id);
    if (!u) throw fail('No encontramos esa cuenta', 404);
    if (actual !== undefined && !(await samePassword(actual, u.pass))) throw fail('Tu contraseña actual no es correcta', 403);
    u.pass = pass;
    u.v = (u.v || 1) + 1;
    return u;
  }, 'Cuenta de cliente: contraseña');
}

export const deleteUser = (id) => change((list) => {
  const i = list.findIndex((u) => u.id === id);
  if (i < 0) throw fail('No encontramos esa cuenta', 404);
  list.splice(i, 1);
}, 'Cuenta de cliente borrada');

// ---------- sesión: cookie que el JavaScript de la página no puede leer ----------
export function sessionCookie(user) {
  const token = user ? sign({ typ: 'cliente', id: user.id, v: user.v || 1, exp: Date.now() + DIAS_SESION * 864e5 }) : '';
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${user ? DIAS_SESION * 86400 : 0}`;
}

export async function userFrom(req) {
  const m = String((req.headers && req.headers.cookie) || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w.-]+)`));
  const s = m && verify(m[1]);
  if (!s || s.typ !== 'cliente' || !(s.exp > Date.now())) return null;
  return (await listUsers()).find((u) => u.id === s.id && (u.v || 1) === s.v) || null;
}

// ---------- descuento para usuarios (se prende y apaga desde el admin) ----------
export function vigente(b) {
  const pct = Math.floor(Number(b && b.porcentaje));
  if (!b || b.activo !== true || !(pct >= 1 && pct <= 30)) return null;
  if (b.hasta && Date.now() > new Date(`${b.hasta}T23:59:59-06:00`).getTime()) return null;
  return { porcentaje: pct, hasta: b.hasta || '' };
}
export async function readBeneficio() {
  return (await readJson(BENEFICIO_FILE, {})).data || {};
}
export async function saveBeneficio(b = {}) {
  const porcentaje = Math.floor(Number(b.porcentaje));
  if (!(porcentaje >= 1 && porcentaje <= 30)) throw fail('El descuento va de 1 a 30 por ciento');
  const hasta = String(b.hasta || '');
  if (hasta && (!/^\d{4}-\d{2}-\d{2}$/.test(hasta) || Number.isNaN(Date.parse(hasta)))) throw fail('Fecha no válida');
  const next = { activo: b.activo === true, porcentaje, hasta };
  await updateJson(BENEFICIO_FILE, () => next, 'Admin: descuento para usuarios', {});
  return next;
}

/** Baja el precio de cada pieza. El mayoreo no lleva descuento. Misma cuenta que en js/auth.js. */
export function aplicarDescuento(cart, porcentaje) {
  let ahorro = 0;
  const lines = cart.lines.map((l) => {
    if (l.mayoreo) return l;
    const unit = Math.round(l.unit * (100 - porcentaje) / 100);
    ahorro += (l.unit - unit) * l.quantity;
    return { ...l, unitNormal: l.unit, unit, total: unit * l.quantity };
  });
  return { ...cart, lines, subtotal: cart.subtotal - ahorro, descuento: ahorro ? { porcentaje, ahorro } : null };
}
