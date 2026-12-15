const { LOTS, SYSTEM_WALLETS, addressFor } = require('./config');
const chain = require('./chain');

const STAGE_ORDER = ['planted', 'growing', 'harvested', 'stored', 'in_transit', 'at_market', 'sold'];

function walletFor(stage) {
  if (stage === 'stored' || stage === 'in_transit') return SYSTEM_WALLETS.supplier;
  if (stage === 'at_market' || stage === 'sold') return SYSTEM_WALLETS.market;
  return SYSTEM_WALLETS.farmer;
}

function stageNote(lot, stage) {
  const notes = {
    planted: `${lot.name} ekimi ${lot.place} alanında tamamlandı.`,
    growing: 'Gelişim kontrolü yapıldı. Sulama düzenli.',
    harvested: 'Hasat tamamlandı, kasalar etiketlendi.',
    stored: 'Depoya kabul edildi. Sıcaklık kaydı alındı.',
    in_transit: 'Frigorifik araçla sevkiyata çıktı.',
    at_market: 'Kabul kontrolü yapıldı.',
    sold: 'Lot satışı kapatıldı.',
  };
  const place = stage === 'stored' || stage === 'in_transit' || stage === 'at_market' || stage === 'sold'
    ? `${lot.origin} hattı`
    : lot.place;
  return [place, lot.qty, notes[stage]];
}

async function seedDemoLot() {
  const existing = await chain.productCount();
  if (existing >= LOTS.length) return;
  if (existing > 0) throw new Error('Örnek lotlar yarım kaldı. Zinciri yeniden başlatın.');

  const year = new Date().getFullYear();
  for (const [role, index] of Object.entries(SYSTEM_WALLETS)) {
    await chain.ensureActor({
      role,
      name: role === 'farmer' ? 'Üretim Kaydı' : role === 'supplier' ? 'Depo Kaydı' : 'Sevkiyat Kaydı',
      wallet_index: index,
      wallet_address: addressFor(index),
    });
  }

  for (let index = 0; index < LOTS.length; index += 1) {
    const lot = LOTS[index];
    const inspectorWallet = index + 1;
    const created = await chain.registerProduct(SYSTEM_WALLETS.farmer, {
      name: lot.name,
      sku: `ZI-${year}-${String(index + 1).padStart(2, '0')}`,
      origin: lot.origin,
      variety: lot.variety,
      location: lot.place,
      quantity: '',
      details: `${lot.variety} çeşidi, köken ${lot.origin}. Lot zincire açıldı.`,
    });
    for (const stage of STAGE_ORDER.slice(0, lot.steps)) {
      const [location, quantity, details] = stageNote(lot, stage);
      await chain.recordStage(walletFor(stage), created.id, stage, location, quantity, details);
    }
    await chain.assignInspector(created.id, inspectorWallet);
    await chain.recordInspection(
      inspectorWallet,
      created.id,
      lot.place,
      lot.qty,
      lot.finding
    );
    console.log(`Örnek lot #${created.id} ${lot.name}`);
  }

  const detail = await chain.getProductDetail(1);
  const count = await chain.productCount();
  if (count !== LOTS.length || !detail.integrity || detail.product.inspections.length < 1) {
    throw new Error('Örnek lotlar zincir doğrulamasından geçmedi');
  }
  console.log(`${count} örnek lot hazır`);
}

module.exports = { seedDemoLot };
