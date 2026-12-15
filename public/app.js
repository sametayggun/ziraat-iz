const STAGE_ORDER = ['registered', 'planted', 'growing', 'harvested', 'stored', 'in_transit', 'at_market', 'sold'];
const ROLE_STAGES = {
  farmer: ['planted', 'growing', 'harvested'],
  supplier: ['stored', 'in_transit'],
  market: ['at_market', 'sold'],
  admin: ['planted', 'growing', 'harvested', 'stored', 'in_transit', 'at_market', 'sold'],
};
const STAGE_LABEL = {
  registered: 'Kayıt',
  planted: 'Ekim',
  growing: 'Gelişim',
  harvested: 'Hasat',
  stored: 'Depolama',
  in_transit: 'Nakliye',
  at_market: 'Market',
  sold: 'Satış',
  inspected: 'Denetim',
};
const STAGE_ACTION = {
  planted: 'Ekim kaydı',
  growing: 'Gelişim ekle',
  harvested: 'Hasadı işle',
  stored: 'Depoya al',
  in_transit: 'Nakliyeye ver',
  at_market: 'Markete kabul et',
  sold: 'Satıldı olarak kapat',
};
const STAGE_FIELDS = {
  planted: ['Parsel', 'Dikim miktarı', 'Ekim notu'],
  growing: ['Konum', 'Gözlenen miktar', 'Gelişim notu'],
  harvested: ['Hasat yeri', 'Hasat miktarı', 'Hasat notu'],
  stored: ['Depo', 'Depolanan miktar', 'Depo koşulu'],
  in_transit: ['Güzergah', 'Yük', 'Sevkiyat notu'],
  at_market: ['Market / reyon', 'Kabul miktarı', 'Kabul notu'],
  sold: ['Satış noktası', 'Satılan miktar', 'Satış notu'],
};
const ROLE_LABEL = {
  admin: 'Yönetici',
  inspector: 'Denetimci',
};
const ROLE_INTRO = {
  admin: 'On dört lotun tamamı ve her denetimcinin zincire yazdığı işlemler burada görünür.',
  inspector: 'Yalnızca size atanan ürünün denetimini zincire yazabilirsiniz.',
};
const STATUS_LABEL = { active: 'Aktif', pending: 'Onay bekliyor', rejected: 'Reddedildi' };

const ui = { user: null, health: null, adminTab: 'lots', busy: false, stream: null, frame: 0 };
let drawing = false;
let again = false;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function allowedStages(role, current) {
  const currentIndex = STAGE_ORDER.indexOf(current);
  if (currentIndex < 0) return [];
  return (ROLE_STAGES[role] || []).filter((stage) => {
    const index = STAGE_ORDER.indexOf(stage);
    if (index < currentIndex) return false;
    if (index === currentIndex) return stage === 'growing' || stage === 'stored' || stage === 'in_transit';
    if (stage === 'harvested' && (current === 'planted' || current === 'growing')) return true;
    return index === currentIndex + 1;
  });
}

function formatTime(unix) {
  if (!unix) return '';
  return new Date(unix * 1000).toLocaleString('tr-TR');
}

function shortHash(value) {
  const text = String(value || '');
  if (text.length < 18) return text;
  return `${text.slice(0, 10)}…${text.slice(-6)}`;
}

function lotNo(id) {
  return `#${String(id).padStart(4, '0')}`;
}

function lotIdFrom(value) {
  const text = String(value || '').trim();
  const path = text.match(/\/(?:track|urun|ozellikler)\/(\d+)/);
  if (path) return path[1];
  if (/^\d+$/.test(text)) return text;
  return '';
}

function safeImage(url) {
  return typeof url === 'string' && url.startsWith('data:image/png;base64,') ? url : '';
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'İstek tamamlanamadı');
  return data;
}

function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 4200);
}

function stopCamera() {
  if (ui.frame) cancelAnimationFrame(ui.frame);
  ui.frame = 0;
  ui.stream?.getTracks().forEach((track) => track.stop());
  ui.stream = null;
}

function routeFromLocation() {
  const match = location.pathname.match(/^\/track\/(\d+)$/);
  if (match) return { name: 'track', id: match[1] };
  const [name, id] = (location.hash || '').replace(/^#\/?/, '').split('/');
  if (name === 'takip' && /^\d+$/.test(id || '')) return { name: 'track', id };
  if (name === 'giris') return { name: 'login' };
  if (name === 'panel') return { name: 'panel' };
  return { name: 'home' };
}

function setHash(hash) {
  if (location.pathname === '/' && location.hash === hash) return;
  history.replaceState(null, '', `/${hash}`);
}

function go(hash) {
  if (location.pathname !== '/') {
    location.assign(`/${hash}`);
    return;
  }
  if (location.hash === hash) render();
  else location.hash = hash;
}

function correct(route) {
  if (route.name === 'track') return route;
  if (ui.user && (route.name === 'home' || route.name === 'login' || route.name === 'register')) {
    setHash('#/panel');
    return { name: 'panel' };
  }
  if (!ui.user && (route.name === 'home' || route.name === 'panel')) {
    setHash('#/giris');
    return { name: 'login' };
  }
  return route;
}

function renderLoading() {
  return '<main class="center-message"><div class="mark">Zİ</div><p>Zincir okunuyor</p></main>';
}

function renderProblem(error) {
  return `<main class="center-message"><div class="mark">Zİ</div><h1>Sayfa açılmadı</h1><p>${esc(error.message)}</p><p><a class="button" href="/#/giris">Girişe dön</a></p></main>`;
}

function story() {
  return `
    <section class="gate-story">
      <a class="brand" href="/#/giris"><div class="mark">Zİ</div><div><strong>ZİRAAT-İZ</strong><span>lot sertifikası</span></div></a>
      <div>
        <p class="eyebrow">Ekimden rafa</p>
        <h1>Denetim zinciri.</h1>
        <ol class="story-list">
          <li><span>1</span><div>Her ürünün tek bir denetimcisi vardır.</div></li>
          <li><span>2</span><div>Denetimci yalnızca kendi ürününe kayıt yazar.</div></li>
          <li><span>3</span><div>Yönetici panelinde bütün ürünler ve denetim zinciri görünür.</div></li>
        </ol>
      </div>
      <p>Kayıtlar yerel Ethereum ağındaki AgriTrace kontratında durur. Eski bir aşama silinemez.</p>
    </section>`;
}

function renderGate(route, model) {
  const demos = model.demos || [];
  const form = `
    <form id="login-form" class="form-grid">
      <label class="span-2">E-posta<input name="email" type="email" autocomplete="username" required></label>
      <label class="span-2">Şifre<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="form-error span-2" role="alert"></p>
      <button class="button span-2" type="submit">Giriş yap</button>
    </form>
    <div class="demos">${demos.map((account) => `
      <button type="button" data-email="${esc(account.email)}" data-password="${esc(account.password)}">
        <strong>${account.role === 'admin' ? 'Ana panel' : `Denetimci · ${esc(account.organization)}`}</strong>
        <span>${esc(account.name)}</span>
      </button>`).join('')}</div>`;
  return `<div class="gate">${story()}<section class="gate-panel"><div class="panel-card"><p class="eyebrow on-light">Giriş</p><h2>Panele girin</h2>${form}</div></section></div>`;
}

function side(route) {
  const home = ui.user ? '/#/panel' : '/#/giris';
  const links = ui.user
    ? `<a class="nav ${route.name === 'panel' ? 'active' : ''}" href="/#/panel">${ui.user.role === 'admin' ? 'Ana panel' : 'Denetim'}</a>`
    : '<a class="nav" href="/#/giris">Giriş</a>';
  return `<aside class="side"><a class="brand" href="${home}"><div class="mark">Zİ</div><div><strong>ZİRAAT-İZ</strong><span>${esc(ui.user ? ROLE_LABEL[ui.user.role] : 'denetim')}</span></div></a><nav>${links}</nav><p class="side-foot">Denetim kayıtları silinemez. Her işlem yeni bir bloktur.</p></aside>`;
}

function topbar() {
  const chain = ui.health?.chain;
  const pill = ui.health?.ok
    ? `<button type="button" class="pill ok" data-copy="${esc(chain.contract)}" title="${esc(chain.contract)}">Blok ${chain.blockNumber}</button>`
    : '<span class="pill">Zincir yok</span>';
  const who = ui.user
    ? `<div class="who"><strong>${esc(ui.user.name)}</strong><span>${esc(ROLE_LABEL[ui.user.role] || '')}</span></div><button type="button" class="button secondary" id="logout">Çıkış</button>`
    : '<a class="button" href="/#/giris">Giriş</a>';
  return `<header class="top">${pill}<div class="top-user">${who}</div></header>`;
}

function shell(route, content) {
  return `<div class="shell">${side(route)}<section class="main">${topbar()}${content}</section></div>`;
}

function statusBanner() {
  if (!ui.user || ui.user.status === 'active') return '';
  if (ui.user.status === 'pending') return '<p class="banner">Başvurunuz yönetici onayında. Onaylanınca cüzdanınız zincire yazılır.</p>';
  return '<p class="banner bad">Başvurunuz reddedildi. Yeni bir hesapla yeniden başvurabilirsiniz.</p>';
}

function rail(current) {
  const currentIndex = STAGE_ORDER.indexOf(current);
  return `<div class="rail-wrap"><ol class="rail">${STAGE_ORDER.map((stage, index) => {
    const state = index < currentIndex ? 'done' : index === currentIndex ? 'now' : '';
    return `<li class="${state}"><span>${index + 1}</span>${esc(STAGE_LABEL[stage])}</li>`;
  }).join('')}</ol></div>`;
}

function stageHeading(stage) {
  const index = STAGE_ORDER.indexOf(stage);
  const label = STAGE_LABEL[stage] || stage || 'Denetim';
  return index < 0 ? label : `${index + 1}. ${label}`;
}

function splitReport(details) {
  const text = String(details || '');
  const breakAt = text.indexOf('\n');
  if (breakAt < 1) return { title: '', body: text };
  const title = text.slice(0, breakAt);
  if (!/^\d+\. /.test(title)) return { title: '', body: text };
  return { title, body: text.slice(breakAt + 1) };
}

function renderInspectionChain(events) {
  if (!events?.length) return '<p class="hint">Bu üründe henüz denetim kaydı yok.</p>';
  return `<ol class="timeline">${events.map((event, index) => {
    const report = splitReport(event.details);
    const title = report.title || `${index + 1}. ${event.actorName || 'Denetimci'}`;
    return `<li class="event inspection">
    <header><h3>${esc(title)}</h3><time>${esc(formatTime(event.timestamp))}</time></header>
    <p>${esc(report.body)}</p>
    <div class="meta">
      <span>${esc(event.actorName || 'Denetimci')}</span>
      <span>${esc(event.location)}${event.quantity ? ` · ${esc(event.quantity)}` : ''}</span>
      <span>Blok ${event.blockNumber ?? '—'} · ${esc(shortHash(event.txHash || event.contentHash || ''))}</span>
    </div>
  </li>`;
  }).join('')}</ol>`;
}

function renderCard(product, role) {
  const canWrite = ui.user && ui.user.status === 'active' && role;
  const actions = canWrite ? allowedStages(role, product.currentStage) : [];
  const stageButtons = actions.map((stage) => `<button type="button" class="button" data-stage="${stage}">${esc(STAGE_ACTION[stage])}</button>`).join('');
  const tools = `<a class="button secondary" href="/track/${product.id}">Sertifika</a><button type="button" class="button secondary" data-qr="${product.id}">QR</button>`;
  const controls = role === 'admin'
    ? `<div class="actions">${tools}</div>${stageButtons ? `<details><summary>Aşama yaz</summary><div class="actions">${stageButtons}</div></details>` : ''}`
    : `<div class="actions">${stageButtons}${tools}</div>`;
  const search = `${product.name} ${product.sku} ${product.origin} ${product.variety}`.toLocaleLowerCase('tr-TR');
  return `<article class="lot" data-search="${esc(search)}">
    <div class="lot-head">
      <div>
        <p class="eyebrow on-light">${esc(product.sku)} · ${esc(lotNo(product.id))}</p>
        <h3>${esc(product.name)}</h3>
        <p class="hint">${esc(product.variety)} · ${esc(product.origin)}</p>
        <p class="hint">Denetimci: ${esc(product.inspectorName || 'atanmadı')}</p>
      </div>
      <span class="badge">${esc(STAGE_LABEL[product.currentStage] || product.currentStage)}</span>
    </div>
    ${rail(product.currentStage)}
    ${controls}
  </article>`;
}

function renderCreate() {
  if (ui.user.role !== 'farmer' || ui.user.status !== 'active') return '';
  return `<form id="create-form" class="card form-grid">
    <div class="span-2"><p class="eyebrow on-light">Yeni lot</p><h3>Ürünü zincire aç</h3></div>
    <label>Ürün adı<input name="name" required maxlength="80" placeholder="Çeri domates"></label>
    <label>Çeşit<input name="variety" required maxlength="80" placeholder="Sweetelle"></label>
    <label>Köken<input name="origin" required maxlength="80" placeholder="Antalya / Serik"></label>
    <label>Parsel / sera<input name="location" required maxlength="160" placeholder="Sera 4, parsel 12"></label>
    <label>Miktar<input name="quantity" maxlength="60" placeholder="2.4 dönüm"></label>
    <label class="span-2">Ekim notu<textarea name="details" required maxlength="500" placeholder="Fide dikildi, damla sulama bağlandı."></textarea></label>
    <p class="form-error span-2" role="alert"></p>
    <button class="button span-2" type="submit">Lotu ve ekimi yaz</button>
  </form>`;
}

function renderLotSections(products, role) {
  if (!products.length) return '<div class="card"><h3>Henüz lot yok</h3><p class="hint">İlk kayıt bu panelden zincire yazılır.</p></div>';
  if (role === 'admin' || role === 'consumer' || !role) {
    return `<div class="lots">${products.map((product) => renderCard(product, role)).join('')}</div>`;
  }
  const pending = products.filter((product) => allowedStages(role, product.currentStage).length);
  const rest = products.filter((product) => !pending.includes(product));
  return `
    <section class="lots"><h3>İşlem bekleyen</h3>${pending.length ? pending.map((product) => renderCard(product, role)).join('') : '<p class="hint">Bu rol için sırası gelmiş lot yok.</p>'}</section>
    ${rest.length ? `<section class="lots"><h3>Zincirdeki lotlar</h3>${rest.map((product) => renderCard(product, role)).join('')}</section>` : ''}`;
}

function renderOperator(model) {
  const wallet = ui.user.walletAddress ? `<p class="hint">İmza adresi <span class="mono">${esc(ui.user.walletAddress)}</span></p>` : '';
  return `${statusBanner()}<div><p class="eyebrow on-light">${esc(ROLE_LABEL[ui.user.role])}</p><h2>${esc(ui.user.name)}</h2><p class="lede">${esc(ROLE_INTRO[ui.user.role] || '')}</p>${wallet}</div>${renderCreate()}${renderLotSections(model.products, ui.user.role)}`;
}

function renderSaleQr(product) {
  if (product.currentStage !== 'sold') return '';
  const image = safeImage(product.qr?.dataUrl || '');
  if (!image) return '';
  return `<button type="button" class="sale-qr" data-qr="${product.id}" data-name="${esc(product.name)}" data-sku="${esc(product.sku)}">
      <img src="${image}" alt="${esc(product.name)} satış QR kodu" width="132" height="132">
    </button>`;
}

function renderAdminCreate() {
  return `<form id="new-inspector-form" class="card form-grid">
    <div class="span-2"><p class="eyebrow on-light">Yeni hesap</p><h3>Denetimci ve ürünü</h3></div>
    <label>Denetimci adı<input name="inspectorName" required maxlength="80" placeholder="Denetimci adı"></label>
    <label>E-posta<input name="email" type="email" required maxlength="120" placeholder="ad@ziraat.local"></label>
    <label class="span-2">Şifre<input name="password" type="text" required minlength="8" maxlength="72" placeholder="En az 8 karakter, harf ve rakam"></label>
    <label>Ürün adı<input name="productName" required maxlength="80" placeholder="Ürün adı"></label>
    <label>Çeşit<input name="variety" required maxlength="80" placeholder="Çeşit"></label>
    <label>Köken<input name="origin" required maxlength="80" placeholder="İl / ilçe"></label>
    <label>Konum<input name="location" required maxlength="160" placeholder="Parsel veya sera"></label>
    <label class="span-2">Miktar<input name="quantity" maxlength="60" placeholder="İsteğe bağlı"></label>
    <label class="span-2">Ekim notu<textarea name="details" required maxlength="500" placeholder="Ürünün açılış notu"></textarea></label>
    <p class="hint span-2">Ürün kodu otomatik verilir.</p>
    <p class="form-error span-2" role="alert"></p>
    <button class="button span-2" type="submit">Denetimciyi ve ürünü oluştur</button>
  </form>`;
}

function adminSearchText(product) {
  return [product.name, product.sku, lotNo(product.id), product.farmerName, product.inspectorName]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('tr-TR');
}

function renderAdmin(model) {
  const products = model.products || [];
  const cards = products.map((product) => `<article class="lot" data-search="${esc(adminSearchText(product))}">
    <div class="lot-head">
      <div>
        <p class="eyebrow on-light">${esc(product.sku)} · ${esc(lotNo(product.id))}</p>
        <h3>${esc(product.name)}</h3>
        <p class="hint">${esc(product.variety)} · ${esc(product.origin)}</p>
        <p class="hint">Tarımcı: ${esc(product.farmerName || '—')}</p>
        <p class="hint">Denetimci: ${esc(product.inspectorName || 'atanmadı')}</p>
      </div>
      <div class="lot-side">
        <span class="badge">${esc(STAGE_LABEL[product.currentStage] || product.currentStage)}</span>
        <div class="sale-pair">
          <a class="badge" href="/track/${product.id}">Sertifika</a>
          ${renderSaleQr(product)}
        </div>
      </div>
    </div>
    ${rail(product.currentStage)}
    <h3 class="chain-title">Denetim zinciri</h3>
    ${renderInspectionChain(product.inspections)}
  </article>`).join('');
  return `<div><p class="eyebrow on-light">Ana panel</p><h2>Yeni denetimci</h2><p class="lede">Denetimci açılırken ürünü de yazılır. Ürün kodu kendiliğinden verilir.</p></div>${renderAdminCreate()}
    <section class="existing-lots">
      <div><p class="eyebrow on-light">Var olan ürünler</p><h2>Arama</h2><p class="lede" id="admin-count">${products.length} lot. İsim, kod, tarımcı veya denetimciyle bulun.</p></div>
      <form id="admin-search" class="admin-search"><label>Ara<input name="q" type="search" placeholder="Ürün adı, kod, tarımcı veya denetimci" autocomplete="off"></label></form>
      <p id="admin-empty" class="hint" hidden>Eşleşen ürün yok.</p>
      <div class="lots" id="admin-lots">${cards || '<div class="card"><p>Henüz ürün yok.</p></div>'}</div>
    </section>`;
}

function renderInspector(model) {
  const product = (model.products || [])[0];
  if (!product) return '<div class="card"><h3>Size atanmış ürün yok</h3></div>';
  const stageName = STAGE_LABEL[product.currentStage] || 'Denetim';
  const fields = STAGE_FIELDS[product.currentStage] || ['Konum', 'Miktar', 'Denetim notu'];
  return `<div><p class="eyebrow on-light">Denetimci paneli</p><h2>${esc(ui.user.name)}</h2><p class="lede">Ürün ${esc(stageName)} aşamasında. Rapor bu aşamaya göre yazılır.</p></div>
    <article class="lot">
      <div class="lot-head">
        <div>
          <p class="eyebrow on-light">${esc(product.sku)} · ${esc(lotNo(product.id))}</p>
          <h3>${esc(product.name)}</h3>
          <p class="hint">${esc(product.variety)} · ${esc(product.origin)}</p>
        </div>
        <span class="badge">${esc(stageName)}</span>
      </div>
      ${rail(product.currentStage)}
      <form id="inspect-form" class="stage-form" data-product="${product.id}" data-heading="${esc(stageHeading(product.currentStage))}">
        <h3 class="badge">${esc(stageHeading(product.currentStage))}</h3>
        <div class="form-grid">
          <label>${esc(fields[0])}<input name="location" required maxlength="160" value="${esc(product.origin)}"></label>
          <label>${esc(fields[1])}<input name="quantity" maxlength="60"></label>
          <label class="span-2">${esc(fields[2])}<textarea name="details" required maxlength="500" placeholder="${esc(stageName)} adımı için gözlem ve sonuç"></textarea></label>
          <p class="form-error span-2" role="alert"></p>
          <button class="button span-2" type="submit">${esc(stageName)} raporunu zincire yaz</button>
        </div>
      </form>
      <h3 class="chain-title">Bu üründeki denetim zinciri</h3>
      ${renderInspectionChain(product.inspections)}
    </article>`;
}

function renderTrack(detail) {
  const product = detail.product;
  const image = safeImage(detail.qr?.dataUrl || '');
  const seal = detail.integrity
    ? '<div class="seal"><strong>Doğrulandı</strong><span>blok zinciri</span></div>'
    : '<div class="seal bad"><strong>Kontrol</strong><span>uyuşmadı</span></div>';
  const org = detail.platform?.organization ? `<div><dt>İşletme (platform)</dt><dd>${esc(detail.platform.organization)}</dd></div>` : '';
  const events = detail.history.map((event, index) => `<li class="event">
    <header><h3>${index + 1}. ${esc(STAGE_LABEL[event.stage] || event.stage)}</h3><time>${esc(formatTime(event.timestamp))}</time></header>
    <p>${esc(event.details)}</p>
    <div class="meta">
      <span>${esc(event.actorName)} · <span class="mono">${esc(event.actor)}</span></span>
      <span>${esc(event.location)}${event.quantity ? ` · ${esc(event.quantity)}` : ''}</span>
      <span>Blok ${event.blockNumber ?? '—'} · <button type="button" class="button secondary" data-copy="${esc(event.txHash || '')}">${esc(shortHash(event.txHash || 'işlem yok'))}</button></span>
      <span class="${event.integrity ? 'ok' : 'bad'}">İçerik özeti ${event.integrity ? 'zincirle uyumlu' : 'uyuşmuyor'} · <button type="button" class="button secondary" data-copy="${esc(event.contentHash)}">${esc(shortHash(event.contentHash))}</button></span>
    </div>
  </li>`).join('');
  return `<main class="track-page"><nav class="track-nav no-print"><a class="brand" href="/"><div class="mark">Zİ</div><div><strong>ZİRAAT-İZ</strong><span>sertifika</span></div></a><a class="button secondary" href="/#/panel">Panele dön</a></nav>
    <article class="certificate">
      <div class="cert-head">
        <div>
          <p class="eyebrow on-light">${esc(product.sku)} · ${esc(lotNo(product.id))}</p>
          <h1>${esc(product.name)}</h1>
          <p class="lede">${esc(product.variety)} · ${esc(product.origin)}</p>
        </div>
        <div class="cert-side">${seal}${image ? `<div class="qr-frame"><img src="${image}" alt="${esc(product.name)} QR kodu"></div>` : ''}</div>
      </div>
      ${rail(product.currentStage)}
      <dl class="facts">
        <div><dt>Denetimci</dt><dd>${esc(product.inspectorName || 'atanmadı')}</dd></div>
        <div><dt>Çiftçi adresi</dt><dd class="mono">${esc(product.farmer)}</dd></div>
        ${org}
        <div><dt>Açılış</dt><dd>${esc(formatTime(product.createdAt))}</dd></div>
        <div><dt>Güncel aşama</dt><dd>${esc(STAGE_LABEL[product.currentStage] || product.currentStage)}</dd></div>
        <div><dt>Kayıt sayısı</dt><dd>${detail.history.length}</dd></div>
      </dl>
      <h2 class="chain-title">Blockchain zinciri</h2>
      <ol class="timeline">${events}</ol>
      <p class="hint">Bu sayfa veritabanından değil, AgriTrace kontratından okunur. ${esc(detail.chain.network)} · zincir ${detail.chain.chainId} · blok ${detail.chain.blockNumber}.</p>
      <p class="mono">${esc(detail.chain.contract)}</p>
    </article>
  </main>`;
}

function renderRoute(route, model) {
  if (route.name === 'track') return renderTrack(model.detail);
  if (route.name === 'login') return renderGate(route, model);
  if (ui.user?.role === 'inspector') return shell(route, renderInspector(model));
  return shell(route, renderAdmin(model));
}

async function loadModel(route) {
  if (route.name === 'track') return { detail: await api(`/api/products/${route.id}`) };
  if (route.name === 'login') return { demos: (await api('/api/demo-accounts')).accounts };
  if (route.name === 'panel') {
    const products = await api('/api/products');
    return { products: products.products };
  }
  return {};
}

async function paint() {
  stopCamera();
  const app = document.getElementById('app');
  if (!app.dataset.ready) app.innerHTML = renderLoading();
  const session = await api('/api/auth/me');
  ui.user = session.user;
  ui.health = await api('/api/health');
  const route = correct(routeFromLocation());
  const model = await loadModel(route);
  app.innerHTML = renderRoute(route, model);
  app.dataset.ready = '1';
  bind(app);
}

async function render() {
  if (drawing) { again = true; return; }
  drawing = true;
  try {
    do {
      again = false;
      await paint();
    } while (again);
  } catch (error) {
    document.getElementById('app').innerHTML = renderProblem(error);
  } finally {
    drawing = false;
  }
}

function formBody(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function withBusy(button, label, task) {
  if (ui.busy) return;
  ui.busy = true;
  const previous = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try { await task(); } finally {
    ui.busy = false;
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = previous;
    }
  }
}

function showFormError(form, error) {
  const slot = form.querySelector('.form-error');
  if (slot) slot.textContent = error.message;
  else toast(error.message);
}

function bind(root) {
  root.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!button.dataset.copy) return;
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        toast('Kopyalandı');
      } catch { toast(button.dataset.copy); }
    });
  });
  root.querySelector('#logout')?.addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST', body: {} });
    ui.user = null;
    go('#/giris');
  });
  root.querySelector('#login-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = formBody(form);
    await withBusy(form.querySelector('[type="submit"]'), 'Giriliyor…', async () => {
      try {
        await api('/api/auth/login', { method: 'POST', body: { email: body.email, password: body.password } });
        go('#/panel');
      } catch (error) { showFormError(form, error); }
    });
  });
  root.querySelectorAll('.demos button').forEach((button) => {
    button.addEventListener('click', () => {
      const form = root.querySelector('#login-form');
      form.elements.email.value = button.dataset.email;
      form.elements.password.value = button.dataset.password;
      form.requestSubmit();
    });
  });
  root.querySelector('#register-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    await withBusy(form.querySelector('[type="submit"]'), 'Gönderiliyor…', async () => {
      try {
        await api('/api/auth/register', { method: 'POST', body: formBody(form) });
        toast('Hesap açıldı');
        go('#/panel');
      } catch (error) { showFormError(form, error); }
    });
  });
  root.querySelector('#new-inspector-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    await withBusy(form.querySelector('[type="submit"]'), 'Oluşturuluyor…', async () => {
      try {
        const created = await api('/api/admin/inspectors', { method: 'POST', body: formBody(form) });
        toast(`${created.user.name} açıldı. ${created.product.name} kodu ${created.product.sku}`);
        render();
      } catch (error) { showFormError(form, error); }
    });
  });
  root.querySelector('#inspect-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    await withBusy(form.querySelector('[type="submit"]'), 'Zincire yazılıyor…', async () => {
      try {
        const body = formBody(form);
        const heading = form.dataset.heading || '';
        if (heading) body.details = `${heading}\n${body.details}`;
        await api(`/api/products/${form.dataset.product}/inspections`, { method: 'POST', body });
        toast('Denetim zincire yazıldı');
        render();
      } catch (error) { showFormError(form, error); }
    });
  });
  root.querySelector('#create-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    await withBusy(form.querySelector('[type="submit"]'), 'Zincire yazılıyor…', async () => {
      try {
        await api('/api/products', { method: 'POST', body: formBody(form) });
        toast('Lot ve ekim zincire yazıldı');
        render();
      } catch (error) { showFormError(form, error); }
    });
  });
  root.querySelectorAll('.stage-form:not(#inspect-form)').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      await withBusy(form.querySelector('[type="submit"]'), 'Zincire yazılıyor…', async () => {
        try {
          await api(`/api/products/${form.dataset.product}/stages`, { method: 'POST', body: formBody(form) });
          toast('Aşama zincire yazıldı');
          render();
        } catch (error) { showFormError(form, error); }
      });
    });
    form.querySelector('[data-cancel]')?.addEventListener('click', () => { form.hidden = true; });
  });
  root.querySelectorAll('[data-stage]').forEach((button) => {
    button.addEventListener('click', () => {
      const form = button.closest('.lot').querySelector('.stage-form');
      const stage = button.dataset.stage;
      const labels = STAGE_FIELDS[stage];
      form.hidden = false;
      form.elements.stage.value = stage;
      form.querySelector('[data-stage-title]').textContent = STAGE_ACTION[stage];
      form.querySelector('[data-label="location"]').textContent = labels[0];
      form.querySelector('[data-label="quantity"]').textContent = labels[1];
      form.querySelector('[data-label="details"]').textContent = labels[2];
      form.elements.location.focus();
    });
  });
  root.querySelectorAll('[data-qr]').forEach((button) => {
    button.addEventListener('click', () => openQr(button.dataset.qr, {
      name: button.dataset.name || '',
      sku: button.dataset.sku || '',
    }));
  });
  root.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => { ui.adminTab = button.dataset.tab; render(); });
  });
  root.querySelectorAll('[data-approve]').forEach((button) => {
    button.addEventListener('click', () => withBusy(button, 'Zincire yazılıyor…', async () => {
      await api(`/api/admin/users/${button.dataset.approve}/approve`, { method: 'POST', body: {} });
      toast('Hesap onaylandı');
      render();
    }).catch((error) => toast(error.message)));
  });
  root.querySelectorAll('[data-reject]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!window.confirm('Bu başvuruyu reddetmek istediğinize emin misiniz?')) return;
      try {
        await api(`/api/admin/users/${button.dataset.reject}/reject`, { method: 'POST', body: {} });
        toast('Başvuru reddedildi');
        render();
      } catch (error) { toast(error.message); }
    });
  });
  root.querySelector('#admin-search')?.addEventListener('submit', (event) => event.preventDefault());
  root.querySelector('#admin-search input')?.addEventListener('input', (event) => {
    const query = event.currentTarget.value.trim().toLocaleLowerCase('tr-TR');
    const cards = [...root.querySelectorAll('#admin-lots [data-search]')];
    let shown = 0;
    cards.forEach((card) => {
      const match = !query || card.dataset.search.includes(query);
      card.hidden = !match;
      if (match) shown += 1;
    });
    const empty = root.querySelector('#admin-empty');
    if (empty) empty.hidden = !query || shown > 0;
    const count = root.querySelector('#admin-count');
    if (count) {
      count.textContent = query
        ? `${shown} ürün bulundu`
        : `${cards.length} lot. İsim, kod, tarımcı veya denetimciyle bulun.`;
    }
  });
  root.querySelector('#search-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = event.currentTarget.elements.q.value.trim();
    const id = lotIdFrom(raw);
    if (id && raw.includes('/urun/')) location.assign(`/urun/${id}`);
    else if (id && (raw === id || raw.includes('/track/') || raw.includes('/ozellikler/'))) location.assign(`/track/${id}`);
    else toast('Lot numarası veya sertifika bağlantısı yazın');
  });
  root.querySelector('#search-form input')?.addEventListener('input', (event) => {
    const query = event.currentTarget.value.trim().toLocaleLowerCase('tr-TR');
    root.querySelectorAll('[data-search]').forEach((card) => {
      card.hidden = Boolean(query) && !card.dataset.search.includes(query);
    });
  });
  root.querySelector('#open-camera')?.addEventListener('click', startCamera);
  root.querySelector('#qr-file')?.addEventListener('change', async (event) => {
    const file = event.currentTarget.files?.[0];
    if (!file || !('BarcodeDetector' in window)) return;
    try {
      const bitmap = await createImageBitmap(file);
      const codes = await new BarcodeDetector({ formats: ['qr_code'] }).detect(bitmap);
      const id = lotIdFrom(codes[0]?.rawValue || '');
      if (id) location.assign(`/urun/${id}`);
      else toast('Görselde lot QR kodu bulunamadı');
    } catch { toast('Görsel okunamadı'); }
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('QR görseli okunamadı'));
    image.src = src;
  });
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text || '').split(/\s+/);
  let line = '';
  let top = y;
  words.forEach((word) => {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, top);
      line = word;
      top += lineHeight;
    } else line = next;
  });
  if (line) ctx.fillText(line, x, top);
}

function buildImagePdf(jpeg, pixelWidth, pixelHeight) {
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [0];
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    parts.push(bytes);
    length += bytes.length;
  };
  const obj = (body) => {
    offsets.push(length);
    push(body);
  };
  const pageW = 595.28;
  const pageH = 841.89;
  const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q\n`;
  push('%PDF-1.4\n');
  obj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  obj('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  obj(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>\nendobj\n`);
  obj(`4 0 obj\n<< /Length ${encoder.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`);
  offsets.push(length);
  push(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push('\nendstream\nendobj\n');
  const xrefAt = length;
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (let index = 1; index <= 5; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  push(xref);
  const out = new Uint8Array(length);
  let cursor = 0;
  parts.forEach((part) => {
    out.set(part, cursor);
    cursor += part.length;
  });
  return out;
}

async function downloadQrPdf(meta) {
  const qr = await loadImage(meta.dataUrl);
  const width = 1240;
  const height = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fffdf8';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#1e3d34';
  ctx.font = '600 64px Fraunces, Georgia, serif';
  ctx.fillText('ZİRAAT-İZ', 90, 150);
  ctx.font = '500 42px Outfit, sans-serif';
  ctx.fillText(meta.name || 'Satış QR', 90, 230);
  ctx.fillStyle = '#6b6256';
  ctx.font = '400 30px Outfit, sans-serif';
  if (meta.sku) ctx.fillText(meta.sku, 90, 280);
  const qrSize = 820;
  const x = (width - qrSize) / 2;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x - 28, 360, qrSize + 56, qrSize + 56);
  ctx.strokeStyle = '#e6dcc8';
  ctx.lineWidth = 3;
  ctx.strokeRect(x - 28, 360, qrSize + 56, qrSize + 56);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qr, x, 388, qrSize, qrSize);
  ctx.fillStyle = '#1e3d34';
  ctx.font = '500 32px Outfit, sans-serif';
  ctx.fillText('Telefonla okutunca ürün hikayesi açılır', 90, 1320);
  ctx.fillStyle = '#6b6256';
  ctx.font = '400 26px Outfit, sans-serif';
  wrapCanvasText(ctx, meta.url || '', 90, 1380, width - 180, 38);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error('PDF görseli oluşmadı');
  const pdf = buildImagePdf(new Uint8Array(await blob.arrayBuffer()), width, height);
  const file = new Blob([pdf], { type: 'application/pdf' });
  const code = String(meta.sku || '').trim().replace(/[\\/:*?"<>|]/g, '');
  const fileName = `${code || 'urun'}.pdf`;
  const link = document.createElement('a');
  const href = URL.createObjectURL(file);
  link.href = href;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
  return fileName;
}

async function openQr(id, meta = {}) {
  const data = await api(`/api/products/${id}/qr`);
  const image = safeImage(data.dataUrl);
  if (!image) { toast('QR üretilemedi'); return; }
  const dialog = document.getElementById('qr-dialog');
  dialog.dataset.name = meta.name || '';
  dialog.dataset.sku = meta.sku || `lot-${id}`;
  dialog.dataset.url = data.url || '';
  document.getElementById('qr-title').textContent = meta.name ? `${meta.name} QR` : 'Lot QR kodu';
  document.getElementById('qr-image').src = image;
  document.getElementById('qr-caption').textContent = data.url;
  if (!dialog.open) dialog.showModal();
}

async function startCamera() {
  const slot = document.getElementById('camera-slot');
  if (!slot) return;
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    slot.hidden = false;
    slot.innerHTML = '<p class="hint">Bu tarayıcı kamera çözümleyici sunmuyor. Lot numarasını yazın.</p>';
    return;
  }
  try {
    ui.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    slot.hidden = false;
    slot.innerHTML = '<p class="hint">Kameraya erişilemedi. Lot numarasını yazabilirsiniz.</p>';
    return;
  }
  slot.hidden = false;
  slot.innerHTML = '<video autoplay playsinline muted></video>';
  const video = slot.querySelector('video');
  video.srcObject = ui.stream;
  await video.play();
  const detector = new BarcodeDetector({ formats: ['qr_code'] });
  const loop = async () => {
    if (!ui.stream) return;
    try {
      const codes = await detector.detect(video);
      const id = lotIdFrom(codes[0]?.rawValue || '');
      if (id) { stopCamera(); location.assign(`/urun/${id}`); return; }
    } catch { /* bir sonraki kare */ }
    if (ui.stream) ui.frame = requestAnimationFrame(loop);
  };
  ui.frame = requestAnimationFrame(loop);
}

document.getElementById('qr-dialog').addEventListener('click', (event) => {
  if (event.target.id === 'qr-dialog') event.currentTarget.close();
});
document.getElementById('qr-pdf').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const dialog = document.getElementById('qr-dialog');
  const previous = button.textContent;
  button.disabled = true;
  button.textContent = 'Hazırlanıyor…';
  try {
    const fileName = await downloadQrPdf({
      name: dialog.dataset.name,
      sku: dialog.dataset.sku,
      url: dialog.dataset.url,
      dataUrl: document.getElementById('qr-image').src,
    });
    toast(`PDF indirildi: ${fileName}`);
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
    button.textContent = previous;
  }
});
window.addEventListener('hashchange', () => { render(); });
window.addEventListener('popstate', () => { render(); });
render();
