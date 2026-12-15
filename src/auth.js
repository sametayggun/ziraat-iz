const bcrypt = require('bcryptjs');
const db = require('./db');
const { HttpError } = require('./errors');

const DUMMY_HASH = bcrypt.hashSync('ziraat-iz-placeholder', 10);
const failures = new Map();
const registrations = new Map();
const SESSION_SECONDS = 12 * 60 * 60;

function recent(map, key, windowMs) {
  const now = Date.now();
  const items = (map.get(key) || []).filter((time) => now - time < windowMs);
  map.set(key, items);
  return items;
}

function assertLoginRate(key) {
  const items = recent(failures, key, 10 * 60 * 1000);
  if (items.length >= 8) throw new HttpError(429, 'Çok fazla deneme. On dakika sonra yeniden deneyin.');
}

function noteLoginFailure(key) {
  const items = recent(failures, key, 10 * 60 * 1000);
  items.push(Date.now());
  failures.set(key, items);
}

function assertRegisterRate(ip) {
  const items = recent(registrations, ip, 60 * 60 * 1000);
  if (items.length >= 10) throw new HttpError(429, 'Çok fazla başvuru. Daha sonra deneyin.');
  items.push(Date.now());
  registrations.set(ip, items);
}

async function register(input, ip) {
  assertRegisterRate(ip);
  if (await db.findByEmail(input.email)) throw new HttpError(409, 'Bu e-posta ile kayıt var');
  const passwordHash = await bcrypt.hash(input.password, 10);
  const status = input.role === 'consumer' ? 'active' : 'pending';
  const user = await db.createUser({
    name: input.name,
    email: input.email,
    passwordHash,
    role: input.role,
    organization: input.organization,
    status,
    walletIndex: null,
    walletAddress: null,
  });
  return { user: db.toPublic(user), sessionId: await db.createSession(user.id) };
}

async function login(email, password, rateKey) {
  assertLoginRate(rateKey);
  const user = await db.findByEmail(email);
  const match = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
  if (!user || !match) {
    noteLoginFailure(rateKey);
    throw new HttpError(401, 'E-posta veya şifre hatalı');
  }
  failures.delete(rateKey);
  return { user: db.toPublic(user), sessionId: await db.createSession(user.id) };
}

function logout(sessionId) {
  return db.deleteSession(sessionId);
}

async function userFromSession(sessionId) {
  const row = await db.userFromSession(sessionId);
  return row ? { ...row, public: db.toPublic(row) } : null;
}

function readSid(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== 'sid') continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

function setSessionCookie(res, sessionId) {
  const parts = ['HttpOnly', 'SameSite=Lax', 'Path=/'];
  if (sessionId) {
    parts.unshift(`sid=${encodeURIComponent(sessionId)}`);
    parts.push(`Max-Age=${SESSION_SECONDS}`);
  } else {
    parts.unshift('sid=');
    parts.push('Max-Age=0');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

module.exports = { register, login, logout, userFromSession, readSid, setSessionCookie };
