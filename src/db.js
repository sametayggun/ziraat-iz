const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const crypto = require('crypto');
const { DEMO_USERS, addressFor, KEYS, SYSTEM_WALLETS, DATABASE_URL } = require('./config');
const { HttpError } = require('./errors');

const pool = new Pool({ connectionString: DATABASE_URL });

async function query(text, params = []) {
  return pool.query(text, params);
}

async function one(text, params) {
  const result = await query(text, params);
  return result.rows[0] || null;
}

async function many(text, params) {
  const result = await query(text, params);
  return result.rows;
}

async function init() {
  let lastError;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await query('SELECT 1');
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  if (lastError) throw new HttpError(503, 'PostgreSQL bağlantısı kurulamadı');
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('farmer', 'supplier', 'market', 'consumer', 'admin', 'inspector')),
      organization TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'rejected')),
      wallet_index INTEGER UNIQUE,
      wallet_address TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      expires_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);
  await seed();
  console.log('PostgreSQL hazır');
}

async function seed() {
  for (const demo of DEMO_USERS) {
    if (await findByEmail(demo.email)) continue;
    await createUser({
      name: demo.name,
      email: demo.email,
      passwordHash: bcrypt.hashSync(demo.password, 10),
      role: demo.role,
      organization: demo.organization,
      status: 'active',
      walletIndex: demo.walletIndex,
      walletAddress: demo.walletIndex == null ? null : addressFor(demo.walletIndex),
    });
  }
}

async function createUser(input) {
  const row = await one(`
    INSERT INTO users
      (name, email, password_hash, role, organization, status, wallet_index, wallet_address, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    RETURNING id
  `, [
    input.name,
    input.email,
    input.passwordHash,
    input.role,
    input.organization || '',
    input.status,
    input.walletIndex ?? null,
    input.walletAddress ?? null,
    new Date().toISOString(),
  ]);
  return findById(Number(row.id));
}

function findById(id) {
  return one('SELECT * FROM users WHERE id = $1', [id]);
}

function findByEmail(email) {
  return one('SELECT * FROM users WHERE email = $1', [email]);
}

function listUsers() {
  return many(`
    SELECT * FROM users
    ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC
  `);
}

function listChainUsers() {
  return many(`
    SELECT * FROM users
    WHERE status = 'active' AND role != 'consumer' AND wallet_address IS NOT NULL
  `);
}

async function findPublicByWallet(address) {
  if (!address) return null;
  const row = await one(`
    SELECT name, organization, role FROM users
    WHERE lower(wallet_address) = lower($1)
  `, [address]);
  if (!row) return null;
  return { name: row.name, organization: row.organization, role: row.role };
}

async function nextWalletIndex() {
  const reserved = new Set([0, ...Object.values(SYSTEM_WALLETS)]);
  const rows = await many('SELECT wallet_index FROM users WHERE wallet_index IS NOT NULL');
  const used = new Set(rows.map((row) => Number(row.wallet_index)));
  for (let index = 1; index < KEYS.length; index += 1) {
    if (!reserved.has(index) && !used.has(index)) return index;
  }
  throw new HttpError(503, 'Yeni denetimci için yerel cüzdan kalmadı');
}

async function deleteUser(id) {
  await query('DELETE FROM sessions WHERE user_id = $1', [id]);
  await query('DELETE FROM users WHERE id = $1', [id]);
}

async function approve(id) {
  const user = await findById(id);
  if (!user) throw new HttpError(404, 'Kullanıcı bulunamadı');
  if (user.role === 'admin') throw new HttpError(400, 'Yönetici hesabı bu listeden değiştirilemez');
  if (user.status === 'active') return user;
  let walletIndex = user.wallet_index;
  let walletAddress = user.wallet_address;
  if (user.role !== 'consumer' && walletIndex == null) {
    walletIndex = await nextWalletIndex();
    walletAddress = addressFor(walletIndex);
  }
  await query(`
    UPDATE users SET status = 'active', wallet_index = $1, wallet_address = $2 WHERE id = $3
  `, [walletIndex, walletAddress, id]);
  return findById(id);
}

async function reject(id) {
  const user = await findById(id);
  if (!user) throw new HttpError(404, 'Kullanıcı bulunamadı');
  if (user.role === 'admin') throw new HttpError(400, 'Yönetici hesabı bu listeden kapatılamaz');
  if (user.status !== 'pending') throw new HttpError(409, 'Yalnızca bekleyen başvuru reddedilebilir');
  await query(`UPDATE users SET status = 'rejected' WHERE id = $1`, [id]);
  return findById(id);
}

async function setStatus(id, status) {
  await query('UPDATE users SET status = $1 WHERE id = $2', [status, id]);
  return findById(id);
}

async function createSession(userId) {
  const id = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  await query('DELETE FROM sessions WHERE user_id = $1 OR expires_at <= $2', [userId, Date.now()]);
  await query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [id, userId, expiresAt]);
  return id;
}

async function deleteSession(id) {
  if (!id) return;
  await query('DELETE FROM sessions WHERE id = $1', [id]);
}

async function userFromSession(id) {
  if (!id) return null;
  await query('DELETE FROM sessions WHERE expires_at <= $1', [Date.now()]);
  return one(`
    SELECT users.* FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = $1 AND sessions.expires_at > $2
  `, [id, Date.now()]);
}

function toPublic(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    organization: row.organization || '',
    status: row.status,
    walletAddress: row.wallet_address || null,
  };
}

function toAdmin(row) {
  return { ...toPublic(row), createdAt: row.created_at };
}

module.exports = {
  init,
  createUser,
  findById,
  findByEmail,
  listUsers,
  listChainUsers,
  findPublicByWallet,
  approve,
  reject,
  deleteUser,
  nextWalletIndex,
  setStatus,
  createSession,
  deleteSession,
  userFromSession,
  toPublic,
  toAdmin,
};
