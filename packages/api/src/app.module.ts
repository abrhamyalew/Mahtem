import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { AnalyticsController } from './analytics/analytics.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { CertificatesController } from './certificates/certificates.controller';
import { IssuanceService } from './certificates/issuance.service';
import { ReconcilerService } from './certificates/reconciler.service';
import { AppConfig, loadConfig } from './config/config';
import { HealthController } from './health/health.controller';
import { LedgerGateway } from './ledger/ledger.gateway';
import { PdfBuilder } from './pdf/pdf.builder';
import { PdfStorage } from './pdf/pdf.storage';
import { PrismaService } from './prisma/prisma.service';
import { VerificationController } from './verification/verification.controller';
import { VerificationService } from './verification/verification.service';

export function createAppModule(customConfig?: AppConfig) {
  const config = customConfig ?? loadConfig();

  @Module({
    imports: [
      MulterModule.register({
        limits: { fileSize: config.maxPdfBytes },
      }),
    ],
    controllers: [
      AuthController,
      CertificatesController,
      VerificationController,
      HealthController,
      AnalyticsController,
    ],
    providers: [
      { provide: AppConfig, useValue: config },
      PrismaService,
      AuthService,
      JwtAuthGuard,
      LedgerGateway,
      PdfBuilder,
      PdfStorage,
      IssuanceService,
      ReconcilerService,
      VerificationService,
      AnalyticsService,
    ],
    exports: [
      AppConfig,
      PrismaService,
      AuthService,
      LedgerGateway,
      PdfBuilder,
      PdfStorage,
      IssuanceService,
      ReconcilerService,
      VerificationService,
      AnalyticsService,
    ],
  })
  class DynamicAppModule {}

  return DynamicAppModule;
}
