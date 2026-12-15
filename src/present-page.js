const { STAGE_ORDER } = require('./policy');

const STAGE_LABEL = {
  registered: 'Kayıt',
  planted: 'Ekim',
  growing: 'Gelişim',
  harvested: 'Hasat',
  stored: 'Depo',
  in_transit: 'Nakliye',
  at_market: 'Market',
  sold: 'Satış',
  inspected: 'Denetim',
};

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function personName(value) {
  const text = clean(value);
  if (/^0x[a-fA-F0-9]{40}$/.test(text)) return '';
  return text;
}

function stageName(stage) {
  return STAGE_LABEL[stage] || 'Kayıt';
}

function formatWhen(unix) {
  if (!unix) return '';
  return new Date(unix * 1000).toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function latestQuantity(history) {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const quantity = clean(history[index].quantity);
    if (quantity) return quantity;
  }
  return '';
}

function pageShell(title, body) {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#1e3d34">
  <title>${esc(title)}</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%231e3d34'/%3E%3Ctext x='32' y='42' text-anchor='middle' font-size='28' fill='%23e8b15a' font-family='Georgia'%3EZ%3C/text%3E%3C/svg%3E">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,520;9..144,640&family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/present.css?v=1">
</head>
<body>
  <main class="sheet">${body}</main>
</body>
</html>`;
}

function renderMissing() {
  return pageShell('Ürün bulunamadı', `
    <header class="hero">
      <p class="brand-name">ZİRAAT-İZ</p>
      <h1>Bu lot bulunamadı</h1>
      <p class="lede">QR kodu eski bir kayda ait olabilir. Güncel kodu yeniden okutun.</p>
    </header>`);
}

function renderPresentation(detail) {
  const product = detail.product;
  const history = detail.history || [];
  const currentIndex = STAGE_ORDER.indexOf(product.currentStage);
  const inspections = history.filter((event) => event.stage === 'inspected');
  const finding = inspections[inspections.length - 1];
  const quantity = latestQuantity(history);
  const farmer = personName(product.farmerName);
  const inspector = personName(product.inspectorName) || personName(finding?.actorName);
  const verified = Boolean(detail.integrity);
  const lot = `#${String(product.id).padStart(4, '0')}`;
  const path = STAGE_ORDER.map((stage, index) => {
    const state = currentIndex < 0 ? '' : index < currentIndex ? 'done' : index === currentIndex ? 'now' : '';
    return `<li class="${state}"><span>${esc(stageName(stage))}</span></li>`;
  }).join('');
  const events = history.map((event, index) => {
    const audit = event.stage === 'inspected';
    const place = [clean(event.location), clean(event.quantity)].filter(Boolean).join(' · ');
    const who = personName(event.actorName);
    return `<li class="beat${audit ? ' audit' : ''}">
      <div class="beat-index">${index + 1}</div>
      <div>
        <header>
          <h3>${esc(stageName(event.stage))}</h3>
          <time>${esc(formatWhen(event.timestamp))}</time>
        </header>
        <p>${esc(clean(event.details) || 'Kayıt zincire yazıldı.')}</p>
        ${place ? `<p class="where">${esc(place)}</p>` : ''}
        ${who ? `<p class="who">${esc(who)}</p>` : ''}
      </div>
    </li>`;
  }).join('');
  const findingBlock = finding ? `<blockquote class="finding">
      <p>${esc(clean(finding.details) || 'Denetim kaydı zincire işlendi.')}</p>
      <footer>${esc([inspector, formatWhen(finding.timestamp)].filter(Boolean).join(' · '))}</footer>
    </blockquote>` : '';
  const facts = [
    ['Köken', product.origin],
    ['Miktar', quantity],
    ['Tarımcı', farmer],
    ['Denetimci', inspector],
  ].filter(([, value]) => clean(value));
  const factHtml = facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(clean(value))}</dd></div>`).join('');
  const seal = verified
    ? '<p class="seal">Doğrulandı</p>'
    : '<p class="seal warn">Kontrol gerekli</p>';
  return pageShell(`${product.name} · ZİRAAT-İZ`, `
    <header class="hero">
      <p class="brand-name">ZİRAAT-İZ</p>
      <p class="eyebrow">${esc(product.sku)} · ${esc(lot)}</p>
      <h1>${esc(product.name)}</h1>
      <p class="lede">${esc([product.variety, product.origin].filter(Boolean).join(' · '))}</p>
      <div class="status">
        ${seal}
        <p class="stage">Şimdi ${esc(stageName(product.currentStage).toLocaleLowerCase('tr-TR'))}</p>
      </div>
    </header>
    ${findingBlock}
    <section class="path" aria-label="Ürünün yolu">
      <ol>${path}</ol>
    </section>
    ${factHtml ? `<dl class="facts">${factHtml}</dl>` : ''}
    <section class="story">
      <h2>Tarladan sofraya</h2>
      <ol class="beats">${events || '<li class="beat"><div><p>Bu ürüne ait zincir kaydı yok.</p></div></li>'}</ol>
    </section>
    <footer class="close">
      <a class="pdf" href="/ozellikler/${esc(product.id)}.pdf">Sertifika PDF</a>
      <p>${verified ? 'Kayıtlar blok zinciriyle uyumlu.' : 'Kayıtlardan biri zincirle uyuşmuyor.'}</p>
    </footer>`);
}

module.exports = { renderPresentation, renderMissing };
