const fs = require('fs');
const PDFDocument = require('pdfkit');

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

function firstExisting(paths) {
  return paths.find((item) => item && fs.existsSync(item)) || '';
}

function fontFile() {
  return firstExisting([
    process.env.PDF_FONT,
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
    'C:\\Windows\\Fonts\\segoeui.ttf',
  ]);
}

function boldFontFile() {
  return firstExisting([
    process.env.PDF_FONT_BOLD,
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    'C:\\Windows\\Fonts\\arialbd.ttf',
    'C:\\Windows\\Fonts\\segoeuib.ttf',
  ]) || fontFile();
}

function stageName(stage) {
  return STAGE_LABEL[stage] || stage || 'Aşama';
}

function formatTime(unix) {
  if (!unix) return '—';
  return new Date(unix * 1000).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });
}

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function renderProductPdf(detail) {
  const regular = fontFile();
  const bold = boldFontFile();
  if (!regular) throw new Error('PDF yazı tipi bulunamadı');
  const product = detail.product;
  const history = detail.history || [];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: `${product.name} özellikleri`,
        Author: 'ZİRAAT-İZ',
        Subject: product.sku,
      },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    doc.rect(0, 0, doc.page.width, 92).fill('#1e3d34');
    doc.fillColor('#f4e7cb').font(bold).fontSize(12).text('ZİRAAT-İZ', 48, 28);
    doc.fillColor('#ffffff').font(bold).fontSize(22).text('Ürün özellikleri', 48, 48, { width });

    doc.fillColor('#1c1915').font(bold).fontSize(20).text(product.name, 48, 116, { width });
    doc.moveDown(0.2);
    doc.fillColor('#6d6458').font(regular).fontSize(11)
      .text(`${product.sku}  ·  #${String(product.id).padStart(4, '0')}`, { width });
    doc.moveDown(0.8);

    const facts = [
      ['Çeşit', product.variety],
      ['Köken', product.origin],
      ['Tarımcı', product.farmerName],
      ['Denetimci', product.inspectorName || 'atanmadı'],
      ['Güncel aşama', stageName(product.currentStage)],
      ['Açılış', formatTime(product.createdAt)],
      ['Kayıt sayısı', String(history.length)],
      ['Doğrulama', detail.integrity ? 'Blok zinciri ile uyumlu' : 'Kontrol gerekli'],
    ];
    for (const [label, value] of facts) {
      doc.fillColor('#6d6458').font(bold).fontSize(9).text(label, { width });
      doc.fillColor('#1c1915').font(regular).fontSize(12).text(clean(value) || '—', { width });
      doc.moveDown(0.35);
    }

    doc.moveDown(0.4);
    doc.fillColor('#1e3d34').font(bold).fontSize(14).text('Blockchain zinciri', { width });
    doc.moveDown(0.4);
    if (!history.length) {
      doc.fillColor('#1c1915').font(regular).fontSize(11).text('Bu ürüne ait zincir kaydı yok.', { width });
    }
    history.forEach((event, index) => {
      if (doc.y > doc.page.height - 140) doc.addPage();
      const place = [clean(event.location), clean(event.quantity)].filter(Boolean).join(' · ');
      doc.fillColor('#1e3d34').font(bold).fontSize(12)
        .text(`${index + 1}. ${stageName(event.stage)}`, { width });
      doc.fillColor('#6d6458').font(regular).fontSize(9)
        .text(formatTime(event.timestamp), { width });
      doc.moveDown(0.15);
      doc.fillColor('#1c1915').font(regular).fontSize(11)
        .text(clean(event.details) || '—', { width });
      if (place) {
        doc.moveDown(0.1);
        doc.fillColor('#1c1915').font(regular).fontSize(11).text(place, { width });
      }
      doc.moveDown(0.1);
      doc.fillColor('#6d6458').font(regular).fontSize(9)
        .text(clean(event.actorName) || '—', { width });
      doc.moveDown(0.55);
    });

    doc.moveDown(0.2);
    const chain = detail.chain || {};
    doc.fillColor('#6d6458').font(regular).fontSize(8).text(
      `${chain.network || 'Zincir'} · zincir ${chain.chainId ?? '—'} · blok ${chain.blockNumber ?? '—'}`,
      { width },
    );
    if (chain.contract) doc.text(chain.contract, { width });
    doc.end();
  });
}

module.exports = { renderProductPdf };
