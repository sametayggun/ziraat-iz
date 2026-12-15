const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const children = [];

function command(line, { pipe = false } = {}) {
  const child = spawn(line, {
    cwd: root,
    shell: true,
    env: process.env,
    stdio: pipe ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  children.push(child);
  return child;
}

function waitExit(child) {
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Komut ${code} koduyla bitti`));
    });
  });
}

function killAll() {
  for (const child of children) {
    if (!child.pid) continue;
    spawn(`taskkill /pid ${child.pid} /t /f`, { shell: true, stdio: 'ignore' });
  }
}

process.on('SIGINT', () => {
  killAll();
  process.exit(0);
});

async function waitForChain(node) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Yerel zincir 45 saniyede açılmadı')), 45000);
    let ready = false;
    const finish = () => {
      if (ready) return;
      ready = true;
      clearTimeout(timer);
      resolve();
    };
    const onData = (chunk) => {
      const text = chunk.toString();
      process.stdout.write(text);
      if (text.includes('Started HTTP') || text.includes('EADDRINUSE')) finish();
    };
    node.stdout.on('data', onData);
    node.stderr.on('data', onData);
    node.on('exit', (code) => {
      if (!ready) {
        clearTimeout(timer);
        reject(new Error(`Yerel zincir kapandı (${code})`));
      }
    });
  });
}

async function main() {
  console.log('Kontrat derleniyor...');
  await waitExit(command('npx hardhat compile'));
  console.log('Yerel zincir başlıyor...');
  const node = command('npx hardhat node', { pipe: true });
  await waitForChain(node);
  console.log('Kontrat dağıtılıyor...');
  await waitExit(command('npx hardhat run scripts/deploy.js --network localhost'));
  console.log('Uygulama başlıyor...');
  const server = command('node --disable-warning=ExperimentalWarning src/server.js');
  server.on('exit', (code) => {
    killAll();
    process.exit(code || 0);
  });
}

main().catch((error) => {
  console.error(error.message || error);
  killAll();
  process.exit(1);
});
