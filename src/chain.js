
const fs = require('fs');
const path = require('path');
const ethers = require('ethers');
const { ROOT, RPC_URL, KEYS, ROLES, STAGES, addressFor } = require('./config');
const { allowedStages } = require('./policy');
const { HttpError } = require('./errors');

const CHAIN_ERRORS = {
  FARMER_ONLY: 'Ürün kaydını yalnızca çiftçi cüzdanı yazabilir',
  ROLE_STAGE: 'Bu cüzdanın rolü bu aşamayı yazamaz',
  STAGE_ORDER: 'Aşama sırası zincir kuralına uymuyor',
  UNKNOWN_PRODUCT: 'Ürün zincirde bulunamadı',
  NOT_INSPECTOR: 'Bu ürünün denetimcisi değilsiniz',
  NOT_ACTOR: 'Bu cüzdan zincirde bir role bağlı değil',
  INACTIVE: 'Aktör zincirde pasif',
  DETAILS: 'Açıklama zincir sınırının dışında',
  LOCATION: 'Konum zincir sınırının dışında',
  QUANTITY: 'Miktar zincir sınırının dışında',
  NAME: 'Ad zincir sınırının dışında',
  SKU: 'SKU zincir sınırının dışında',
  ORIGIN: 'Köken zincir sınırının dışında',
  VARIETY: 'Çeşit zincir sınırının dışında',
  BAD_INDEX: 'Kayıt indeksi geçersiz',
  OWNER: 'Yalnızca yönetici cüzdanı aktör kaydedebilir',
};

let provider;
let address;
let abi;
const tails = new Map();
const signers = new Map();

function chainError(error) {
  const text = `${error.shortMessage || ''} ${error.reason || ''} ${error.message || ''}`;
  for (const [code, message] of Object.entries(CHAIN_ERRORS)) {
    if (text.includes(code)) return new HttpError(code === 'UNKNOWN_PRODUCT' ? 404 : 400, message);
  }
  console.error(error);
  return new HttpError(502, 'Zincir işlemi tamamlanamadı');
}

function enqueue(key, task) {
  const prev = tails.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(task);
  tails.set(key, run);
  return run;
}

function reader() {
  if (!provider || !address) throw new HttpError(503, 'Zincir bağlantısı hazır değil');
  return new ethers.Contract(address, abi, provider);
}

function signerFor(index) {
  if (!KEYS[index]) throw new HttpError(409, 'Cüzdan bulunamadı');
  let signer = signers.get(index);
  if (!signer) {
    signer = new ethers.NonceManager(new ethers.Wallet(KEYS[index], provider));
    signers.set(index, signer);
  }
  return signer;
}

function writer(index) {
  return new ethers.Contract(address, abi, signerFor(index));
}

function resetNonce(index) {
  signers.get(index)?.reset();
}

async function init() {
  const file = path.join(ROOT, 'deployments', 'localhost.json');
  if (!fs.existsSync(file)) {
    throw new Error('Kontrat dağıtımı yok. Yerel ağı başlatıp deploy çalıştırın.');
  }
  const deployment = JSON.parse(fs.readFileSync(file, 'utf8'));
  const artifact = require(path.join(ROOT, 'artifacts', 'contracts', 'AgriTrace.sol', 'AgriTrace.json'));
  signers.clear();
  provider = new ethers.JsonRpcProvider(RPC_URL, 31337, { staticNetwork: true, cacheTimeout: -1 });
  const network = await provider.getNetwork();
  if (network.chainId !== 31337n) {
    throw new Error('Bu sunucu yalnızca yerel Hardhat ağına (chainId 31337) yazar.');
  }
  address = ethers.getAddress(deployment.address);
  abi = artifact.abi;
  const code = await provider.getCode(address);
  if (!code || code === '0x') {
    throw new Error('Kontrat bu adreste yok. Yerel ağı başlatıp kontratı yeniden dağıtın.');
  }
  const owner = await reader().owner();
  if (ethers.getAddress(owner) !== addressFor(0)) {
    throw new Error('Kontrat sahibi yerel yönetici hesabı değil.');
  }
  const accounts = (await provider.send('eth_accounts', [])).map((item) => item.toLowerCase());
  for (let index = 0; index < KEYS.length; index += 1) {
    if (!accounts.includes(addressFor(index).toLowerCase())) {
      throw new Error(`Yerel hesap ${index} ağda yok veya anahtar eşleşmiyor.`);
    }
  }
}

async function ensureActor(user) {
  if (!user || user.role === 'consumer' || user.role === 'admin') return null;
  if (user.wallet_index == null || !user.wallet_address) {
    throw new HttpError(409, 'Hesaba cüzdan bağlı değil');
  }
  const current = await reader().actors(user.wallet_address);
  if (Number(current.role) !== 0) return null;
  return enqueue(0, async () => {
    try {
      const tx = await writer(0).registerActor(user.wallet_address, ROLES[user.role], user.name);
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new HttpError(502, 'Aktör kaydı tamamlanamadı');
      console.log(`Aktör kaydı ${user.role} ${user.wallet_address} ${receipt.hash}`);
      return receipt.hash;
    } catch (error) {
      resetNonce(0);
      if (error instanceof HttpError) throw error;
      throw chainError(error);
    }
  });
}

async function registerProduct(walletIndex, input) {
  return enqueue(walletIndex, async () => {
    try {
      const contract = writer(walletIndex);
      const tx = await contract.registerProduct(
        input.name,
        input.sku,
        input.origin,
        input.variety,
        input.location,
        input.quantity || '',
        input.details
      );
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new HttpError(502, 'Lot kaydı tamamlanamadı');
      const parsed = receipt.logs.map((log) => {
        try { return contract.interface.parseLog(log); } catch { return null; }
      }).find((item) => item && item.name === 'ProductRegistered');
      if (!parsed) throw new HttpError(502, 'Ürün numarası zincirden okunamadı');
      console.log(`Lot #${parsed.args.productId} ${receipt.hash}`);
      return { id: Number(parsed.args.productId), txHash: receipt.hash };
    } catch (error) {
      resetNonce(walletIndex);
      if (error instanceof HttpError) throw error;
      throw chainError(error);
    }
  });
}

async function recordStage(walletIndex, productId, stageName, location, quantity, details) {
  const stageId = STAGES.indexOf(stageName);
  if (stageId < 1) throw new HttpError(400, 'Geçersiz aşama');
  const signer = addressFor(walletIndex);
  const actor = await reader().actors(signer);
  const roleName = Object.keys(ROLES).find((key) => ROLES[key] === Number(actor.role));
  const product = await readProduct(productId);
  if (!allowedStages(roleName, product.currentStage).includes(stageName)) {
    throw new HttpError(400, 'Bu aşama mevcut durum ve rol için uygun değil');
  }
  return enqueue(walletIndex, async () => {
    try {
      const tx = await writer(walletIndex).recordStage(productId, stageId, location, quantity || '', details);
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new HttpError(502, 'Aşama kaydı tamamlanamadı');
      console.log(`Lot #${productId} ${stageName} ${receipt.hash}`);
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch (error) {
      resetNonce(walletIndex);
      if (error instanceof HttpError) throw error;
      throw chainError(error);
    }
  });
}

async function inspectorInfo(productId, names) {
  const assigned = await reader().inspectorOf(productId);
  if (!assigned || assigned === ethers.ZeroAddress) return { address: null, name: '' };
  return { address: assigned, name: await actorName(assigned, names) };
}

async function readProduct(productId) {
  try {
    const product = await reader().getProduct(productId);
    const names = new Map();
    const farmerName = await actorName(product.farmer, names);
    const eventCount = Number(await reader().historyLength(productId));
    const inspector = await inspectorInfo(productId, names);
    return toSummary(product, farmerName, eventCount, inspector);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw chainError(error);
  }
}

async function actorName(account, cache) {
  const key = account.toLowerCase();
  if (cache.has(key)) return cache.get(key);
  const actor = await reader().actors(account);
  const name = String(actor.name || '').trim() || account;
  cache.set(key, name);
  return name;
}

function toSummary(product, farmerName, eventCount, inspector = {}) {
  return {
    id: Number(product.id),
    name: product.name,
    sku: product.sku,
    origin: product.origin,
    variety: product.variety,
    farmer: product.farmer,
    farmerName,
    inspector: inspector.address || null,
    inspectorName: inspector.name || '',
    inspections: inspector.inspections || [],
    currentStage: STAGES[Number(product.currentStage)] || 'unknown',
    createdAt: Number(product.createdAt),
    eventCount,
  };
}

function eventView(event, log) {
  return {
    stage: STAGES[Number(event.stage)] || 'unknown',
    actor: event.actor,
    actorName: event.actorName,
    location: event.location,
    quantity: event.quantity,
    details: event.details,
    contentHash: event.contentHash,
    timestamp: Number(event.timestamp),
    txHash: log?.transactionHash || null,
    blockNumber: log ? Number(log.blockNumber) : null,
  };
}

async function assignInspector(productId, walletIndex) {
  return enqueue(0, async () => {
    try {
      const tx = await writer(0).assignInspector(productId, addressFor(walletIndex));
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new HttpError(502, 'Denetimci atanamadı');
      return receipt.hash;
    } catch (error) {
      resetNonce(0);
      if (error instanceof HttpError) throw error;
      throw chainError(error);
    }
  });
}

async function recordInspection(walletIndex, productId, location, quantity, details) {
  const signer = addressFor(walletIndex);
  const assigned = await reader().inspectorOf(productId);
  if (assigned.toLowerCase() !== signer.toLowerCase()) {
    throw new HttpError(403, 'Bu ürün başka bir denetimciye ait');
  }
  return enqueue(walletIndex, async () => {
    try {
      const tx = await writer(walletIndex).recordInspection(productId, location, quantity || '', details);
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) throw new HttpError(502, 'Denetim kaydı tamamlanamadı');
      console.log(`Lot #${productId} denetim ${receipt.hash}`);
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch (error) {
      resetNonce(walletIndex);
      if (error instanceof HttpError) throw error;
      throw chainError(error);
    }
  });
}

async function listProducts() {
  const contract = reader();
  const count = Number(await contract.nextProductId());
  const names = new Map();
  const logsByProduct = new Map();
  const logs = await contract.queryFilter(contract.filters.StageRecorded(), 0);
  for (const log of logs) {
    const id = Number(log.args.productId);
    const bucket = logsByProduct.get(id) || [];
    bucket.push(log);
    logsByProduct.set(id, bucket);
  }
  const products = [];
  for (let id = 1; id <= count; id += 1) {
    const product = await contract.getProduct(id);
    const farmerName = await actorName(product.farmer, names);
    const inspector = await inspectorInfo(id, names);
    const events = [...await contract.getHistory(id)];
    const productLogs = logsByProduct.get(id) || [];
    const inspections = events
      .map((event, index) => eventView(event, productLogs[index]))
      .filter((event) => event.stage === 'inspected');
    products.push(toSummary(product, farmerName, events.length, { ...inspector, inspections }));
  }
  return products;
}

async function getProductDetail(productId) {
  const summary = await readProduct(productId);
  const contract = reader();
  let events = [];
  let logs = [];
  try {
    events = [...await contract.getHistory(productId)];
    try {
      logs = await contract.queryFilter(contract.filters.StageRecorded(BigInt(productId)), 0);
    } catch (filterError) {
      const all = await contract.queryFilter(contract.filters.StageRecorded(), 0);
      logs = all.filter((log) => Number(log.args.productId) === Number(productId));
    }
  } catch (error) {
    throw chainError(error);
  }
  if (logs.length !== events.length) {
    console.warn(`Lot #${productId} olay sayısı ayrıştı`, logs.length, events.length);
  }
  const flags = await Promise.all(events.map((_, index) => contract.verifyEvent(productId, index)));
  const history = events.map((event, index) => ({
    ...eventView(event, logs[index]),
    integrity: Boolean(flags[index]),
  }));
  const network = await provider.getNetwork();
  const blockNumber = await provider.getBlockNumber();
  return {
    product: {
      ...summary,
      eventCount: history.length,
      inspections: history.filter((event) => event.stage === 'inspected'),
    },
    history,
    integrity: history.length > 0 && history.every((item) => item.integrity),
    chain: {
      network: 'Hardhat yerel ağı',
      chainId: Number(network.chainId),
      contract: address,
      blockNumber: Number(blockNumber),
    },
  };
}

async function status() {
  const network = await provider.getNetwork();
  const [blockNumber, productCount] = await Promise.all([
    provider.getBlockNumber(),
    reader().nextProductId(),
  ]);
  return {
    network: 'Hardhat yerel ağı',
    chainId: Number(network.chainId),
    contract: address,
    blockNumber: Number(blockNumber),
    productCount: Number(productCount),
  };
}

async function productCount() {
  return Number(await reader().nextProductId());
}

module.exports = {
  init,
  ensureActor,
  registerProduct,
  recordStage,
  assignInspector,
  recordInspection,
  listProducts,
  getProductDetail,
  status,
  productCount,
};
