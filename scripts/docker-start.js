const fs = require('fs');
const { spawn } = require('child_process');

const rpcUrl = process.env.RPC_URL || 'http://127.0.0.1:8545';

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForChain() {
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    try {
      const response = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      });
      if (response.ok) return;
    } catch {
      // Zincir konteyneri henüz dinlemiyor.
    }
    await wait(1000);
  }
  throw new Error('Yerel zincir açılmadı');
}

function deploy() {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['hardhat', 'run', 'scripts/deploy.js', '--network', 'localhost'], {
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error('Kontrat dağıtılamadı'));
    });
  });
}

function startPhoneTunnel() {
  if (String(process.env.PHONE_ORIGIN || '').trim()) return Promise.resolve();
  const binary = '/usr/local/bin/cloudflared';
  if (!fs.existsSync(binary)) return Promise.resolve();
  const port = process.env.PORT || 3000;
  return new Promise((resolve) => {
    const child = spawn(binary, [
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--url',
      `http://127.0.0.1:${port}`,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let settled = false;
    let pending = '';
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(() => {
      console.warn('Telefon tüneli zaman aşımına uğradı');
      finish();
    }, 60000);
    const onData = (buf) => {
      pending += String(buf);
      const match = pending.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (!match || process.env.PHONE_ORIGIN) return;
      process.env.PHONE_ORIGIN = match[0];
      console.log(`Telefon QR adresi: ${match[0]}`);
      clearTimeout(timer);
      finish();
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (error) => {
      console.warn(`Telefon tüneli açılmadı: ${error.message}`);
      clearTimeout(timer);
      finish();
    });
    child.on('exit', (code) => {
      if (!process.env.PHONE_ORIGIN) console.warn(`Telefon tüneli kapandı (${code})`);
    });
  });
}

async function main() {
  console.log('Zincir bekleniyor...');
  await waitForChain();
  console.log('Kontrat dağıtılıyor...');
  await deploy();
  console.log('Telefon adresi hazırlanıyor...');
  await startPhoneTunnel();
  require('../src/server.js');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
