const { HttpError } = require('./errors');

const REGISTER_ROLES = ['farmer', 'supplier', 'market', 'consumer'];

function cleanText(value, { label, max, min = 1 }) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (/[\u0000-\u001F]/.test(text)) throw new HttpError(400, `${label} geçersiz karakter içeriyor`);
  if (text.length < min) throw new HttpError(400, `${label} gerekli`);
  if (text.length > max) throw new HttpError(400, `${label} en fazla ${max} karakter olabilir`);
  return text;
}

function cleanNote(value, { label, max, min = 1 }) {
  const text = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) {
    throw new HttpError(400, `${label} geçersiz karakter içeriyor`);
  }
  if (text.length < min) throw new HttpError(400, `${label} gerekli`);
  if (text.length > max) throw new HttpError(400, `${label} en fazla ${max} karakter olabilir`);
  return text;
}

function cleanEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
    throw new HttpError(400, 'Geçerli bir e-posta yazın');
  }
  return email;
}

function cleanPassword(value) {
  const password = String(value || '');
  if (password.length < 8 || password.length > 72) throw new HttpError(400, 'Şifre 8-72 karakter olmalı');
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new HttpError(400, 'Şifre harf ve rakam içermeli');
  }
  return password;
}

function cleanRole(value) {
  const role = String(value || '');
  if (!REGISTER_ROLES.includes(role)) throw new HttpError(400, 'Geçerli bir rol seçin');
  return role;
}

function parseProductId(value) {
  if (!/^\d+$/.test(String(value || ''))) throw new HttpError(400, 'Geçersiz lot numarası');
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Geçersiz lot numarası');
  return id;
}

module.exports = { cleanText, cleanNote, cleanEmail, cleanPassword, cleanRole, parseProductId };
