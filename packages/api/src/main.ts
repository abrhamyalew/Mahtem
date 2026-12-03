import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createAppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { loadConfig } from './config/config';
import { LedgerGateway } from './ledger/ledger.gateway';

async function bootstrap() {
  const config = loadConfig();
  const app = await NestFactory.create(createAppModule(config));
  app.setGlobalPrefix('api');
  app.enableCors({ origin: config.corsOrigin });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());

  const gateway = app.get(LedgerGateway);
  await gateway.assertStartupReady();

  await app.listen(config.apiPort);
  console.log(`cert-verify API listening on http://127.0.0.1:${config.apiPort}/api`);
}

bootstrap().catch((err) => {
  console.error('Failed to start cert-verify API:', err);
  process.exit(1);
});
