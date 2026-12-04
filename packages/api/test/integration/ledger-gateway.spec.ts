import { keccak256, sha256, toUtf8Bytes } from 'ethers';
import { AppConfig } from '../../src/config/config';
import { LedgerMisconfiguredError, LedgerUnavailableError } from '../../src/ledger/ledger.errors';
import { LedgerGateway } from '../../src/ledger/ledger.gateway';
import { LocalChainHandle, startLocalChain } from '../helpers/hardhat-node';

function makeConfig(overrides: Partial<AppConfig>): AppConfig {
  return {
    apiPort: 3001,
    corsOrigin: 'http://localhost:3000',
    databaseUrl: 'postgresql://postgres:postgres@localhost:5432/certverify',
    rpcUrl: 'http://127.0.0.1:8545',
    chainId: 31337,
    contractAddress: '0x0000000000000000000000000000000000000001',
    issuerPrivateKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
    confirmations: 1,
    minBalanceWei: 10_000_000_000_000_000n,
    jwtSecret: 'test-secret',
    pdfDir: './storage/pdfs',
    verifyBaseUrl: 'http://localhost:3000',
    maxPdfBytes: 5_242_880,
    seedRegistrarEmail: 'registrar@example.test',
    seedRegistrarPassword: 'change-me',
    ...overrides,
  };
}

describe('LedgerGateway integration', () => {
  let chain: LocalChainHandle;

  beforeAll(async () => {
    chain = await startLocalChain();
  }, 60000);

  afterAll(async () => {
    if (chain) {
      await chain.stop();
    }
  });

  test('Concurrent sends through NonceQueue do not collide', async () => {
    const gw = new LedgerGateway(
      makeConfig({
        rpcUrl: chain.rpcUrl,
        chainId: chain.chainId,
        contractAddress: chain.contractAddress,
        issuerPrivateKey: chain.issuerPrivateKey,
      }),
    );

    try {
      const handles = await Promise.all(
        [1, 2, 3, 4, 5].map((i) => {
          const certId = keccak256(toUtf8Bytes(`CONCURRENT-${i}`));
          const dataHash = sha256(toUtf8Bytes(`data-${i}`));
          const pdfHash = sha256(toUtf8Bytes(`pdf-${i}`));
          return gw.anchor(certId, dataHash, pdfHash);
        }),
      );

      const receipts = await Promise.all(handles.map((h) => h.wait(1, 15000)));
      expect(receipts.every((r) => r && r.status === 1)).toBe(true);

      const fetched = await gw.get(keccak256(toUtf8Bytes('CONCURRENT-5')));
      expect(fetched).not.toBeNull();
      expect(fetched?.isRevoked).toBe(false);
    } finally {
      gw.onModuleDestroy();
    }
  });

  test('V12 unreachable RPC throws LedgerUnavailableError on get', async () => {
    const gw = new LedgerGateway(
      makeConfig({
        rpcUrl: 'http://127.0.0.1:19999',
        chainId: chain.chainId,
        contractAddress: chain.contractAddress,
      }),
    );
    try {
      await expect(
        gw.get(keccak256(toUtf8Bytes('7K4M9QXD2C'))),
      ).rejects.toThrow(LedgerUnavailableError);
    } finally {
      gw.onModuleDestroy();
    }
  });

  test('V13 wrong contract address fails health and throws LedgerMisconfiguredError on get', async () => {
    const gw = new LedgerGateway(
      makeConfig({
        rpcUrl: chain.rpcUrl,
        chainId: chain.chainId,
        contractAddress: '0x000000000000000000000000000000000000dEaD',
        issuerPrivateKey: chain.issuerPrivateKey,
      }),
    );
    try {
      const health = await gw.checkHealth();
      expect(health.ok).toBe(false);
      expect(health.contractCodePresent).toBe(false);
      await expect(
        gw.get(keccak256(toUtf8Bytes('7K4M9QXD2C'))),
      ).rejects.toThrow(LedgerMisconfiguredError);
    } finally {
      gw.onModuleDestroy();
    }
  });

  test('V14 wrong chainId fails startup check', async () => {
    const gw = new LedgerGateway(
      makeConfig({
        rpcUrl: chain.rpcUrl,
        chainId: 11155111,
        contractAddress: chain.contractAddress,
        issuerPrivateKey: chain.issuerPrivateKey,
      }),
    );
    try {
      await expect(gw.assertStartupReady()).rejects.toThrow(LedgerMisconfiguredError);
    } finally {
      gw.onModuleDestroy();
    }
  });
});
