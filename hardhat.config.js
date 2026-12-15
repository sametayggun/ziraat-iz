require('@nomicfoundation/hardhat-ethers');

module.exports = {
  solidity: {
    version: '0.8.24',
    settings: {
      viaIR: true,
      optimizer: { enabled: true, runs: 200 },
    },
  },
  paths: {
    sources: './contracts',
    artifacts: './artifacts',
    cache: './cache',
  },
  networks: {
    hardhat: {
      accounts: {
        mnemonic: 'test test test test test test test test test test test junk',
        count: 40,
      },
    },
    localhost: {
      url: process.env.RPC_URL || 'http://127.0.0.1:8545',
    },
  },
};
