import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as dotenv from 'dotenv';
import { createAppModule } from '../../src/app.module';
import { seedRegistrar } from '../../src/auth/seed';
import { HttpExceptionFilter } from '../../src/common/http-exception.filter';
import { AppConfig } from '../../src/config/config';
import { PrismaService } from '../../src/prisma/prisma.service';
import { LocalChainHandle } from './hardhat-node';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

export async function createTestApp(
  chain: LocalChainHandle,
  overrides: Partial<AppConfig> = {},
): Promise<{
  app: INestApplication;
  prisma: PrismaService;
  config: AppConfig;
  pdfDir: string;
  registrarToken: string;
  registrarId: string;
  cleanup: () => Promise<void>;
}> {
  const pdfDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cert-verify-pdfs-'));
  const config: AppConfig = {
    apiPort: 0,
    corsOrigin: 'http://localhost:3000',
    databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/certverify',
    rpcUrl: chain.rpcUrl,
    chainId: chain.chainId,
    contractAddress: chain.contractAddress,
    issuerPrivateKey: chain.issuerPrivateKey,
    confirmations: 1,
    minBalanceWei: 10_000_000_000_000_000n,
    jwtSecret: 'integration-test-secret',
    pdfDir,
    verifyBaseUrl: 'http://localhost:3000',
    maxPdfBytes: 5_242_880,
    seedRegistrarEmail: 'registrar@example.test',
    seedRegistrarPassword: 'change-me',
    ...overrides,
  };

  const moduleRef = await Test.createTestingModule({
    imports: [createAppModule(config)],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  const prisma = app.get(PrismaService);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await prisma.$connect();
      await prisma.verificationLog.deleteMany();
      await prisma.certificate.deleteMany();
      break;
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  const registrar = await seedRegistrar(prisma, config);
  const authService = app.get(require('../../src/auth/auth.service').AuthService);
  const { token } = await authService.login(
    config.seedRegistrarEmail,
    config.seedRegistrarPassword,
  );

  return {
    app,
    prisma,
    config,
    pdfDir,
    registrarToken: token,
    registrarId: registrar.id,
    cleanup: async () => {
      await app.close();
      await fsp.rm(pdfDir, { recursive: true, force: true });
    },
  };
}
