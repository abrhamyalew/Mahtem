import { ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { ContractFactory, JsonRpcProvider, Wallet } from 'ethers';

export interface LocalChainHandle {
  rpcUrl: string;
  chainId: number;
  contractAddress: string;
  adminPrivateKey: string;
  issuerPrivateKey: string;
  outsiderPrivateKey: string;
  stop(): Promise<void>;
}

// Hardhat's well-known deterministic test private keys (local node only).
const HARDHAT_KEY_0 = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const HARDHAT_KEY_1 = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const HARDHAT_KEY_2 = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Could not allocate port'));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForRpc(rpcUrl: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      });
      if (res.ok) return;
    } catch {
      // Hardhat node still starting.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Hardhat RPC at ${rpcUrl}`);
}

export async function startLocalChain(): Promise<LocalChainHandle> {
  const port = await findFreePort();
  const contractsDir = path.resolve(__dirname, '../../../contracts');
  const hardhatBin = require.resolve('hardhat/internal/cli/cli.js', {
    paths: [contractsDir],
  });

  const child: ChildProcess = spawn(
    process.execPath,
    [hardhatBin, 'node', '--hostname', '127.0.0.1', '--port', String(port)],
    {
      cwd: contractsDir,
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const rpcUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForRpc(rpcUrl);

    const artifactPath = path.resolve(
      contractsDir,
      'artifacts/contracts/CertificateRegistry.sol/CertificateRegistry.json',
    );
    const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8')) as {
      abi: ConstructorParameters<typeof ContractFactory>[0];
      bytecode: string;
    };

    const provider = new JsonRpcProvider(rpcUrl, undefined, {
      staticNetwork: true,
      cacheTimeout: -1,
    });
    const admin = new Wallet(HARDHAT_KEY_0, provider);
    const issuer = new Wallet(HARDHAT_KEY_1, provider);

    const factory = new ContractFactory(artifact.abi, artifact.bytecode, admin);
    const contract = await factory.deploy(admin.address);
    await contract.waitForDeployment();
    const contractAddress = await contract.getAddress();

    const issuerRole = await (contract as unknown as { ISSUER_ROLE(): Promise<string> }).ISSUER_ROLE();
    const tx = await (
      contract as unknown as { grantRole(role: string, account: string): Promise<{ wait(): Promise<void> }> }
    ).grantRole(issuerRole, issuer.address);
    await tx.wait();
    provider.destroy();

    return {
      rpcUrl,
      chainId: 31337,
      contractAddress,
      adminPrivateKey: HARDHAT_KEY_0,
      issuerPrivateKey: HARDHAT_KEY_1,
      outsiderPrivateKey: HARDHAT_KEY_2,
      stop: async () => {
        if (!child.killed) {
          child.kill();
          await new Promise<void>((resolve) => {
            child.once('exit', () => resolve());
            setTimeout(resolve, 1500);
          });
        }
      },
    };
  } catch (err) {
    if (!child.killed) child.kill();
    if (stderr) {
      throw new Error(`${(err as Error).message}\nHardhat stderr:\n${stderr}`);
    }
    throw err;
  }
}
