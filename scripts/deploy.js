const fs = require('fs');
const path = require('path');
const hre = require('hardhat');

async function main() {
  const factory = await hre.ethers.getContractFactory('AgriTrace');
  const contract = await factory.deploy();
  await contract.waitForDeployment();
  const address = await contract.getAddress();
  const owner = await contract.owner();
  const dir = path.join(__dirname, '..', 'deployments');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'localhost.json'), JSON.stringify({
    address,
    owner,
    chainId: 31337,
    deployedAt: new Date().toISOString(),
  }, null, 2));
  console.log(`AgriTrace ${address}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
