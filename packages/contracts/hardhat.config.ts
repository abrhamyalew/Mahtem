import * as path from 'node:path';
import * as dotenv from 'dotenv';
import { HardhatUserConfig } from 'hardhat/config';
import '@nomicfoundation/hardhat-toolbox';
import 'solidity-coverage';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const sepoliaAccounts = process.env.ISSUER_PRIVATE_KEY ? [process.env.ISSUER_PRIVATE_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: '0.8.24',
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    localhost: {
      url: process.env.RPC_URL || 'http://127.0.0.1:8545',
      chainId: 31337,
    },
    sepolia: {
      url: process.env.RPC_URL || '',
      chainId: 11155111,
      accounts: sepoliaAccounts,
    },
  },
};

export default config;
