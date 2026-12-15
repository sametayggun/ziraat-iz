const crypto = require('crypto');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const express = require('express');
const QRCode = require('qrcode');
const { PORT, ROOT, DEMO_USERS, SYSTEM_WALLETS, addressFor } = require('./config');
const { HttpError } = require('./errors');
const { allowedStages, ROLE_STAGES, STAGE_ORDER } = require('./policy');
const STAGE_LABEL = {
  registered: 'Kayıt',
  planted: 'Ekim',
  growing: 'Gelişim',
  harvested: 'Hasat',
  stored: 'Depolama',
  in_transit: 'Nakliye',
  at_market: 'Market',
  sold: 'Satış',
};

function stageHeading(stage) {
  const index = STAGE_ORDER.indexOf(stage);
  const label = STAGE_LABEL[stage] || 'Denetim';
  return index < 0 ? label : `${index + 1}. ${label}`;
}

function noteForStage(stage, details) {
  const heading = stageHeading(stage);
  const known = new Set(STAGE_ORDER.map((item) => stageHeading(item)));
  const breakAt = details.indexOf('\n');
  const body = breakAt > 0 && known.has(details.slice(0, breakAt))
    ? details.slice(breakAt + 1)
    : details;
  return `${heading}\n${body}`;
}
const { cleanText, cleanNote, cleanEmail, cleanPassword, cleanRole, parseProductId } = require('./validate');
const db = require('./db');
const auth = require('./auth');
const chain = require('./chain');
const { renderProductPdf } = require('./product-pdf');
const { renderPresentation, renderMissing } = require('./present-page');
const { seedDemoLot } = require('./demo');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);

function security(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "script-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '));
  next();
}

async function attachUser(req, res, next) {
  try {
    req.user = await auth.userFromSession(auth.readSid(req));
    next();
  } catch (error) {
    next(error);
  }
}

function assertWrite(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  try {
    const origin = req.headers.origin;
    if (origin) {
      let originHost = '';
      try { originHost = new URL(origin).host; } catch { throw new HttpError(403, 'Kaynak doğrulanamadı'); }
      if (originHost !== req.headers.host) throw new HttpError(403, 'Kaynak doğrulanamadı');
    }
    const type = String(req.headers['content-type'] || '');
    if (!type.includes('application/json')) throw new HttpError(415, 'JSON gerekli');
    next();
  } catch (error) {
    next(error);
  }
}

function requireUser(req) {
  if (!req.user) throw new HttpError(401, 'Oturum gerekli');
  return req.user;
}

function requireActive(req) {
  const user = requireUser(req);
  if (user.status !== 'active') throw new HttpError(403, 'Hesap onaylı değil');
  return user;
}

function requireRole(req, roles) {
  const user = requireActive(req);
  if (!roles.includes(user.role)) throw new HttpError(403, 'Bu işlem için yetkiniz yok');
  return user;
}

function bodyOf(req) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw new HttpError(400, 'Geçersiz istek');
  }
  return req.body;
}

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'local';
}

function lanHost() {
  const candidates = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const net of list || []) {
      const v4 = net.family === 'IPv4' || net.family === 4;
      if (!v4 || net.internal || String(net.address).startsWith('169.254.')) continue;
      candidates.push({ name, address: net.address });
    }
  }
  const wifi = candidates.find((item) => /wi-?fi|wlan|wireless/i.test(item.name));
  return (wifi || candidates[0] || { address: '127.0.0.1' }).address;
}

function publicOrigin() {
  const configured = String(process.env.PHONE_ORIGIN || '').trim().replace(/\/$/, '');
  if (configured) return configured;
  return `http://${lanHost()}:${PORT}`;
}

async function makeQr(req, id) {
  const url = `${publicOrigin()}/urun/${id}`;
  const dataUrl = await QRCode.toDataURL(url, {
    margin: 2,
    width: 480,
    errorCorrectionLevel: 'H',
    color: { dark: '#000000', light: '#ffffff' },
  });
  return { dataUrl, url };
}

async function saleQr(req, product) {
  if (product.currentStage !== 'sold') return null;
  return makeQr(req, product.id);
}

async function present(req, id) {
  const detail = await chain.getProductDetail(id);
  return {
    ...detail,
    platform: await db.findPublicByWallet(detail.product.farmer),
    qr: await saleQr(req, detail.product),
  };
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.use(security);
app.use(express.json({ limit: '32kb' }));
app.use(attachUser);
app.use(assertWrite);

app.get('/api/health', wrap(async (req, res) => {
  try {
    const status = await chain.status();
    res.json({ ok: true, database: 'postgres', chain: status });
  } catch (error) {
    console.error(error);
    res.json({ ok: false, database: 'postgres', chain: null, error: 'Zincire ulaşılamadı' });
  }
}));

app.get('/api/demo-accounts', (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    res.json({ accounts: [] });
    return;
  }
  res.json({
    accounts: DEMO_USERS.map(({ name, email, password, role, organization }) => ({
      name, email, password, role, organization,
    })),
  });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.user ? req.user.public : null });
});

app.post('/api/auth/register', wrap(async (req, res) => {
  const body = bodyOf(req);
  const result = await auth.register({
    name: cleanText(body.name, { label: 'Ad', max: 80 }),
    email: cleanEmail(body.email),
    password: cleanPassword(body.password),
    role: cleanRole(body.role),
    organization: cleanText(body.organization, { label: 'İşletme', max: 120, min: 0 }),
  }, clientIp(req));
  auth.setSessionCookie(res, result.sessionId);
  res.status(201).json({ user: result.user });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const body = bodyOf(req);
  const email = cleanEmail(body.email);
  const password = String(body.password || '');
  if (!password || password.length > 72) throw new HttpError(401, 'E-posta veya şifre hatalı');
  const result = await auth.login(email, password, `${clientIp(req)}:${email}`);
  auth.setSessionCookie(res, result.sessionId);
  res.json({ user: result.user });
}));

app.post('/api/auth/logout', wrap(async (req, res) => {
  await auth.logout(auth.readSid(req));
  auth.setSessionCookie(res, '');
  res.json({ ok: true });
}));

app.get('/api/admin/users', wrap(async (req, res) => {
  requireRole(req, ['admin']);
  res.json({ users: (await db.listUsers()).map(db.toAdmin) });
}));

app.post('/api/admin/users/:id/approve', wrap(async (req, res) => {
  requireRole(req, ['admin']);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Geçersiz kullanıcı');
  const previous = await db.findById(id);
  if (!previous) throw new HttpError(404, 'Kullanıcı bulunamadı');
  const user = await db.approve(id);
  try {
    await chain.ensureActor(user);
  } catch (error) {
    if (previous.status !== 'active') await db.setStatus(id, previous.status);
    throw error;
  }
  res.json({ user: db.toAdmin(await db.findById(id)) });
}));

app.post('/api/admin/inspectors', wrap(async (req, res) => {
  requireRole(req, ['admin']);
  const body = bodyOf(req);
  const inspectorName = cleanText(body.inspectorName, { label: 'Denetimci adı', max: 80 });
  const email = cleanEmail(body.email);
  const password = cleanPassword(body.password);
  const productName = cleanText(body.productName, { label: 'Ürün adı', max: 80 });
  const variety = cleanText(body.variety, { label: 'Çeşit', max: 80 });
  const origin = cleanText(body.origin, { label: 'Köken', max: 80 });
  const location = cleanText(body.location, { label: 'Konum', max: 160 });
  const quantity = cleanText(body.quantity, { label: 'Miktar', max: 60, min: 0 });
  const note = cleanNote(body.details, { label: 'Ekim notu', max: 500 });
  if (await db.findByEmail(email)) throw new HttpError(409, 'Bu e-posta zaten kayıtlı');
  const walletIndex = await db.nextWalletIndex();
  const user = await db.createUser({
    name: inspectorName,
    email,
    passwordHash: bcrypt.hashSync(password, 10),
    role: 'inspector',
    organization: productName,
    status: 'active',
    walletIndex,
    walletAddress: addressFor(walletIndex),
  });
  try {
    await chain.ensureActor(user);
    const sku = `ZI-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const created = await chain.registerProduct(SYSTEM_WALLETS.farmer, {
      name: productName,
      sku,
      origin,
      variety,
      location,
      quantity: '',
      details: `${variety} çeşidi, köken ${origin}. Lot zincire açıldı.`,
    });
    await chain.recordStage(SYSTEM_WALLETS.farmer, created.id, 'planted', location, quantity, note);
    await chain.assignInspector(created.id, walletIndex);
    const payload = await present(req, created.id);
    res.status(201).json({ user: db.toAdmin(await db.findById(user.id)), product: payload.product });
  } catch (error) {
    await db.deleteUser(user.id);
    throw error;
  }
}));

app.post('/api/admin/products', wrap(async (req, res) => {
  requireRole(req, ['admin']);
  const body = bodyOf(req);
  const inspectorId = Number(body.inspectorId);
  if (!Number.isInteger(inspectorId) || inspectorId < 1) throw new HttpError(400, 'Denetimci seçin');
  const inspector = await db.findById(inspectorId);
  if (!inspector || inspector.role !== 'inspector' || inspector.status !== 'active') {
    throw new HttpError(400, 'Seçilen denetimci aktif değil');
  }
  if (inspector.wallet_index == null) throw new HttpError(409, 'Denetimci cüzdanı tanımlı değil');
  const name = cleanText(body.name, { label: 'Ürün adı', max: 80 });
  const variety = cleanText(body.variety, { label: 'Çeşit', max: 80 });
  const origin = cleanText(body.origin, { label: 'Köken', max: 80 });
  const location = cleanText(body.location, { label: 'Konum', max: 160 });
  const quantity = cleanText(body.quantity, { label: 'Miktar', max: 60, min: 0 });
  const note = cleanNote(body.details, { label: 'Ekim notu', max: 500 });
  await chain.ensureActor(inspector);
  const sku = `ZI-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const created = await chain.registerProduct(SYSTEM_WALLETS.farmer, {
    name,
    sku,
    origin,
    variety,
    location,
    quantity: '',
    details: `${variety} çeşidi, köken ${origin}. Lot zincire açıldı.`,
  });
  await chain.recordStage(SYSTEM_WALLETS.farmer, created.id, 'planted', location, quantity, note);
  await chain.assignInspector(created.id, inspector.wallet_index);
  res.status(201).json(await present(req, created.id));
}));

app.post('/api/admin/users/:id/reject', wrap(async (req, res) => {
  requireRole(req, ['admin']);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Geçersiz kullanıcı');
  res.json({ user: db.toAdmin(await db.reject(id)) });
}));

app.get('/api/products', wrap(async (req, res) => {
  let products = await chain.listProducts();
  if (req.user?.role === 'inspector' && req.user.wallet_address) {
    const mine = req.user.wallet_address.toLowerCase();
    products = products.filter((item) => (item.inspector || '').toLowerCase() === mine);
  }
  const query = String(req.query.q || '').trim().toLocaleLowerCase('tr-TR');
  if (query) {
    products = products.filter((item) =>
      `${item.name} ${item.sku} ${item.origin} ${item.variety}`.toLocaleLowerCase('tr-TR').includes(query)
    );
  }
  products = await Promise.all(products.map(async (product) => {
    const qr = await saleQr(req, product);
    return qr ? { ...product, qr } : product;
  }));
  res.json({ products });
}));

app.get('/api/products/:id/qr', wrap(async (req, res) => {
  const id = parseProductId(req.params.id);
  const detail = await chain.getProductDetail(id);
  const qr = await saleQr(req, detail.product);
  if (!qr) throw new HttpError(409, 'QR kodu ürün satış aşamasına geçince oluşur');
  res.json(qr);
}));

app.get('/api/products/:id', wrap(async (req, res) => {
  res.json(await present(req, parseProductId(req.params.id)));
}));

app.post('/api/products/:id/inspections', wrap(async (req, res) => {
  const user = requireActive(req);
  if (user.role !== 'inspector') throw new HttpError(403, 'Denetim kaydı denetimci hesabına açıktır');
  if (user.wallet_index == null) throw new HttpError(409, 'Denetimci cüzdanı tanımlı değil');
  const id = parseProductId(req.params.id);
  const body = bodyOf(req);
  const detail = await chain.getProductDetail(id);
  const stageName = STAGE_LABEL[detail.product.currentStage] || 'Denetim';
  const location = cleanText(body.location, { label: 'Konum', max: 160 });
  const quantity = cleanText(body.quantity, { label: 'Miktar', max: 60, min: 0 });
  const details = cleanNote(body.details, { label: `${stageName} notu`, max: 500 });
  const result = await chain.recordInspection(
    user.wallet_index,
    id,
    location,
    quantity,
    noteForStage(detail.product.currentStage, details),
  );
  const payload = await present(req, id);
  res.status(201).json({ ...payload, txHash: result.txHash });
}));

app.post('/api/products', wrap(async (req, res) => {
  const user = requireActive(req);
  if (user.role !== 'farmer') throw new HttpError(403, 'Ürün kaydı çiftçi hesabına açıktır');
  if (user.wallet_index == null) throw new HttpError(409, 'Çiftçi cüzdanı tanımlı değil');
  const body = bodyOf(req);
  const name = cleanText(body.name, { label: 'Ürün adı', max: 80 });
  const variety = cleanText(body.variety, { label: 'Çeşit', max: 80 });
  const origin = cleanText(body.origin, { label: 'Köken', max: 80 });
  const location = cleanText(body.location, { label: 'Konum', max: 160 });
  const quantity = cleanText(body.quantity, { label: 'Miktar', max: 60, min: 0 });
  const details = cleanNote(body.details, { label: 'Ekim notu', max: 500 });
  const sku = `ZI-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const created = await chain.registerProduct(user.wallet_index, {
    name,
    sku,
    origin,
    variety,
    location,
    quantity: '',
    details: `${variety} çeşidi, köken ${origin}. Lot zincire açıldı.`,
  });
  try {
    await chain.recordStage(user.wallet_index, created.id, 'planted', location, quantity, details);
  } catch (error) {
    const message = error instanceof HttpError ? error.message : 'Zincir işlemi tamamlanamadı';
    throw new HttpError(error.status || 502, `Lot #${created.id} açıldı, ekim kaydı yazılamadı. ${message}`);
  }
  res.status(201).json(await present(req, created.id));
}));

app.post('/api/products/:id/stages', wrap(async (req, res) => {
  const user = requireActive(req);
  const id = parseProductId(req.params.id);
  const body = bodyOf(req);
  const stage = String(body.stage || '');
  if (!STAGE_ORDER.includes(stage) || stage === 'registered') throw new HttpError(400, 'Geçersiz aşama');
  if (!(ROLE_STAGES[user.role] || []).includes(stage)) throw new HttpError(403, 'Bu panel bu aşamayı yazamaz');
  if (user.wallet_index == null) throw new HttpError(409, 'Hesaba cüzdan bağlı değil');
  if (!allowedStages(user.role, (await chain.getProductDetail(id)).product.currentStage).includes(stage)) {
    throw new HttpError(400, 'Bu aşama mevcut durum ve rol için uygun değil');
  }
  const location = cleanText(body.location, { label: 'Konum', max: 160 });
  const quantity = cleanText(body.quantity, { label: 'Miktar', max: 60, min: 0 });
  const details = cleanNote(body.details, { label: 'Açıklama', max: 500 });
  const result = await chain.recordStage(user.wallet_index, id, stage, location, quantity, details);
  const payload = await present(req, id);
  res.json({ ...payload, txHash: result.txHash });
}));

app.get('/urun/:id', wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id || '')) throw new HttpError(404, 'Sayfa bulunamadı');
  const id = parseProductId(req.params.id);
  let detail;
  try {
    detail = await chain.getProductDetail(id);
  } catch (error) {
    if (error.status === 404) {
      res.status(404).type('html').send(renderMissing());
      return;
    }
    throw error;
  }
  res.type('html').send(renderPresentation(detail));
}));

app.get('/ozellikler/:file', wrap(async (req, res) => {
  const match = /^(\d+)\.pdf$/.exec(req.params.file || '');
  if (!match) throw new HttpError(404, 'Sayfa bulunamadı');
  const id = parseProductId(match[1]);
  const detail = await chain.getProductDetail(id);
  const pdf = await renderProductPdf(detail);
  const sku = String(detail.product.sku || `lot-${id}`).replace(/[^\w.-]+/g, '');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${sku}.pdf"`);
  res.send(pdf);
}));

app.get('/track/:id', (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  res.sendFile(path.join(ROOT, 'public', 'index.html'));
});

app.use(express.static(path.join(ROOT, 'public'), { index: 'index.html', etag: false, maxAge: 0 }));

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: 'Kaynak bulunamadı' });
    return;
  }
  res.status(404).type('text/plain; charset=utf-8').send('Sayfa bulunamadı');
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.status === 413 || err.type === 'entity.too.large') {
    res.status(413).json({ error: 'İstek çok büyük' });
    return;
  }
  if (err.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Geçersiz JSON' });
    return;
  }
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Beklenmeyen bir hata oluştu' : err.message });
});

async function bootstrap() {
  await db.init();
  await chain.init();
  for (const user of await db.listChainUsers()) await chain.ensureActor(user);
  await seedDemoLot();
  await new Promise((resolve, reject) => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`ZİRAAT-İZ hazır: http://127.0.0.1:${PORT}`);
      console.log(`Telefon: ${publicOrigin()}`);
      resolve();
    });
    server.on('error', reject);
  });
}

bootstrap().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
