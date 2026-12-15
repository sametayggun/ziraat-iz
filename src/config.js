const path = require('path');
const ethers = require('ethers');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const RPC_URL = process.env.RPC_URL || 'http://127.0.0.1:8545';
const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://ziraat:ziraat@127.0.0.1:5432/ziraat_iz';

// Hardhat varsayılan anımsatıcısı. Yalnızca chainId 31337 içindir.
const MNEMONIC = 'test test test test test test test test test test test junk';
const KEYS = Array.from({ length: 40 }, (_, index) => (
  ethers.HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${index}`).privateKey
));

const ROLES = { none: 0, farmer: 1, supplier: 2, market: 3, admin: 4, inspector: 5 };
const STAGES = ['registered', 'planted', 'growing', 'harvested', 'stored', 'in_transit', 'at_market', 'sold', 'inspected'];
const SYSTEM_WALLETS = { farmer: 15, supplier: 16, market: 17 };

const LOTS = [
  { name: 'Çeri Domates', variety: 'Sweetelle', origin: 'Antalya / Serik', place: 'Sera 4', qty: '860 kg', inspector: 'Ayşe Demir', steps: 7, finding: 'Kalıntı analizi temiz. Ambalaj ve etiket uygun.' },
  { name: 'Organik Salatalık', variety: 'Hıyar', origin: 'Muğla / Ortaca', place: 'Örtü altı 2', qty: '540 kg', inspector: 'Mehmet Kaya', steps: 4, finding: 'Sulama kaydı ve hasat tutanağı birbiriyle uyumlu.' },
  { name: 'Sivri Biber', variety: 'Urfa', origin: 'Hatay / Kırıkhan', place: 'Tarla 12', qty: '410 kg', inspector: 'Selin Aksoy', steps: 5, finding: 'Depo sıcaklığı 6°C ölçüldü. Nem kaydı tam.' },
  { name: 'Patlıcan', variety: 'Kemer', origin: 'Bursa / Karacabey', place: 'Sera 1', qty: '620 kg', inspector: 'Kerem Usta', steps: 3, finding: 'Hasat olgunluğu yerinde. Çürük oranı düşük.' },
  { name: 'Kıvırcık Marul', variety: 'Kıvırcık', origin: 'İzmir / Torbalı', place: 'Parsel 8', qty: '280 kg', inspector: 'Deniz Kaya', steps: 2, finding: 'Ekim alanı ve fide partisi doğrulandı.' },
  { name: 'Çilek', variety: 'Albion', origin: 'Aydın / Sultanhisar', place: 'Tünel 6', qty: '190 kg', inspector: 'Elif Arslan', steps: 6, finding: 'Sevkiyat mühürü sağlam. Soğuk zincir kesilmemiş.' },
  { name: 'Sultaniye Üzüm', variety: 'Sultaniye', origin: 'Manisa / Alaşehir', place: 'Bağ 3', qty: '1200 kg', inspector: 'Hakan Yıldız', steps: 7, finding: 'Şeker oranı ve kasa etiketi tutanakla eşleşiyor.' },
  { name: 'Starking Elma', variety: 'Starking', origin: 'Isparta / Eğirdir', place: 'Bahçe 9', qty: '980 kg', inspector: 'Zeynep Acar', steps: 4, finding: 'Soğuk oda kabul fişi ve lot numarası aynı.' },
  { name: 'Memecik Zeytin', variety: 'Memecik', origin: 'Balıkesir / Ayvalık', place: 'Zeytinlik 5', qty: '760 kg', inspector: 'Burak Şen', steps: 3, finding: 'Hasat günü ve bahçe sınırları yerinde görüldü.' },
  { name: 'Çam Balı', variety: 'Çam', origin: 'Muğla / Marmaris', place: 'Arılık 2', qty: '180 kg', inspector: 'Cemre Aydın', steps: 5, finding: 'Kovan kaydı ve süzme partisi izlenebiliyor.' },
  { name: 'Ekmeklik Buğday', variety: 'Ekmeklik', origin: 'Konya / Çumra', place: 'Tarla 21', qty: '18 ton', inspector: 'Onur Demirtaş', steps: 1, finding: 'Ekim beyanı ve tohum sertifikası kontrol edildi.' },
  { name: 'Koçbaşı Nohut', variety: 'Koçbaşı', origin: 'Kütahya / Altıntaş', place: 'Tarla 4', qty: '2.4 ton', inspector: 'İpek Yalçın', steps: 6, finding: 'Nakliye irsaliyesi ile depo çıkışı aynı miktarı gösteriyor.' },
  { name: 'Tombul Fındık', variety: 'Tombul', origin: 'Giresun / Bulancak', place: 'Bahçe 11', qty: '640 kg', inspector: 'Mert Koç', steps: 4, finding: 'Kurutma alanı ve nem ölçümü uygun.' },
  { name: 'Sarılop İncir', variety: 'Sarılop', origin: 'Aydın / Germencik', place: 'Bahçe 7', qty: '430 kg', inspector: 'Nazlı Er', steps: 7, finding: 'Son satış kapanışı ve kalan stok tutanağı doğrulandı.' },
];

const DEMO_USERS = [
  { name: 'Ziraat Yönetim', email: 'admin@ziraat.local', password: 'Yonetici123!', role: 'admin', organization: 'ZİRAAT-İZ', walletIndex: 0 },
  ...LOTS.map((lot, index) => ({
    name: lot.inspector,
    email: `denetim${String(index + 1).padStart(2, '0')}@ziraat.local`,
    password: 'Denetim123!',
    role: 'inspector',
    organization: lot.name,
    walletIndex: index + 1,
  })),
];

function addressFor(index) {
  return ethers.getAddress(ethers.computeAddress(KEYS[index]));
}

module.exports = {
  ROOT,
  PORT,
  RPC_URL,
  DATABASE_URL,
  KEYS,
  ROLES,
  STAGES,
  DEMO_USERS,
  LOTS,
  SYSTEM_WALLETS,
  addressFor,
};
