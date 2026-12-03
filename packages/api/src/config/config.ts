// Environment parsing and validation for the API process.
import * as path from 'node:path';
import * as dotenv from 'dotenv';

export class AppConfig {
  apiPort!: number;
  corsOrigin!: string;
  databaseUrl!: string;
  rpcUrl!: string;
  chainId!: number;
  contractAddress!: string;
  issuerPrivateKey!: string;
  confirmations!: number;
  minBalanceWei!: bigint;
  jwtSecret!: string;
  pdfDir!: string;
  verifyBaseUrl!: string;
  maxPdfBytes!: number;
  seedRegistrarEmail!: string;
  seedRegistrarPassword!: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const val = env[name]?.trim();
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

function parseIntStrict(env: NodeJS.ProcessEnv, name: string, fallback?: number): number {
  const raw = env[name]?.trim();
  if (!raw) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required integer environment variable: ${name}`);
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0) {
    throw new Error(`Invalid integer environment variable ${name}: ${raw}`);
  }
  return num;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rootEnv = path.resolve(__dirname, '../../../../.env');
  dotenv.config({ path: rootEnv });

  const minBalanceRaw = env.MIN_BALANCE_WEI?.trim() || '10000000000000000';
  const pdfDirRaw = env.PDF_DIR?.trim() || './storage/pdfs';
  const workspaceRoot = path.resolve(__dirname, '../../../..');
  const pdfDir = path.isAbsolute(pdfDirRaw) ? pdfDirRaw : path.resolve(workspaceRoot, pdfDirRaw);

  return {
    apiPort: parseIntStrict(env, 'API_PORT', 3001),
    corsOrigin: env.CORS_ORIGIN?.trim() || 'http://localhost:3000',
    databaseUrl: required(env, 'DATABASE_URL'),
    rpcUrl: required(env, 'RPC_URL'),
    chainId: parseIntStrict(env, 'CHAIN_ID'),
    contractAddress: required(env, 'CONTRACT_ADDRESS'),
    issuerPrivateKey: required(env, 'ISSUER_PRIVATE_KEY'),
    confirmations: parseIntStrict(env, 'CONFIRMATIONS', 1),
    minBalanceWei: BigInt(minBalanceRaw),
    jwtSecret: required(env, 'JWT_SECRET'),
    pdfDir,
    verifyBaseUrl: (env.VERIFY_BASE_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, ''),
    maxPdfBytes: parseIntStrict(env, 'MAX_PDF_BYTES', 5242880),
    seedRegistrarEmail: env.SEED_REGISTRAR_EMAIL?.trim() || 'registrar@example.test',
    seedRegistrarPassword: env.SEED_REGISTRAR_PASSWORD?.trim() || 'change-me',
  };
}
