import { INestApplication } from '@nestjs/common';
import { CertStatus, RevokeReasonCode, Verdict } from '@cert-verify/shared';
import { VerifyMethod } from '@prisma/client';
import request from 'supertest';
import { IssuanceService } from '../../src/certificates/issuance.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { LocalChainHandle, startLocalChain } from '../helpers/hardhat-node';
import { createTestApp } from '../helpers/test-app';

function assertNoSecrets(payload: unknown): void {
  const json = JSON.stringify(payload);
  expect(json).not.toContain('"salt"');
  expect(json).not.toContain('"pdfPath"');
  expect(json).not.toContain('"dataHash"');
  expect(json).not.toContain('"pdfHash"');
}

describe('Analytics & Audit Logs integration (A1-A5)', () => {
  let chain: LocalChainHandle;
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let app: INestApplication;
  let prisma: PrismaService;
  let issuance: IssuanceService;

  beforeAll(async () => {
    chain = await startLocalChain();
    ctx = await createTestApp(chain);
    app = ctx.app;
    prisma = ctx.prisma;
    issuance = app.get(IssuanceService);
  }, 60000);

  afterAll(async () => {
    await ctx?.cleanup();
    await chain?.stop();
  });

  beforeEach(async () => {
    await prisma.verificationLog.deleteMany();
    await prisma.certificate.deleteMany();
  });

  test('A1 unauthenticated analytics requests return 401', async () => {
    await request(app.getHttpServer()).get('/api/analytics/summary').expect(401);
    await request(app.getHttpServer()).get('/api/analytics/audit-logs').expect(401);
  });

  test('A2 A3 A4 A5 summary KPIs, range scoping, audit log filters, and zero secret leaks', async () => {
    const issued = await issuance.issue(
      {
        studentId: 'UGR/7001/15',
        graduateName: 'Hanna Bekele',
        degreeTitle: 'Bachelor of Science in Information Technology',
        department: 'Information Technology',
        classification: 'Distinction',
        graduationDate: '2027-07-15',
      },
      ctx.registrarId,
    );

    const revoked = await issuance.issue(
      {
        studentId: 'UGR/7002/15',
        graduateName: 'Abebe Kebede',
        degreeTitle: 'Bachelor of Science in Computer Science',
        department: 'Computer Science',
        classification: 'Very Great Distinction',
        graduationDate: '2027-07-15',
      },
      ctx.registrarId,
    );
    await issuance.revoke(revoked.body.certificateId, RevokeReasonCode.DATA_ERROR);

    const code1 = issued.body.verificationCode.replace(/\s+/g, '');
    await request(app.getHttpServer()).get(`/api/verify/code/${code1}`).expect(200);
    await request(app.getHttpServer()).get('/api/verify/code/7K4M9QXD2A').expect(200);

    // Seed an older 45-day verification log to test range=7d vs range=all.
    await prisma.verificationLog.create({
      data: {
        certificateId: issued.body.certificateId,
        method: VerifyMethod.PDF,
        verdict: Verdict.RECORD_ALTERED,
        integrityOk: false,
        latencyMs: 220,
        createdAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000),
      },
    });

    const summaryAll = await request(app.getHttpServer())
      .get('/api/analytics/summary?range=all')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);

    expect(summaryAll.body.kpis.totalCertificates).toBe(2);
    expect(summaryAll.body.kpis.activeCount).toBe(1);
    expect(summaryAll.body.kpis.revokedCount).toBe(1);
    expect(summaryAll.body.kpis.totalVerifications).toBe(3);
    expect(summaryAll.body.kpis.integrityAlerts).toBe(1);
    expect(summaryAll.body.revokeReasons).toEqual([{ reason: 'DATA_ERROR', count: 1 }]);
    expect(summaryAll.body.departments.length).toBe(2);
    assertNoSecrets(summaryAll.body);

    const summary7d = await request(app.getHttpServer())
      .get('/api/analytics/summary?range=7d')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);
    expect(summary7d.body.kpis.totalVerifications).toBe(2);
    expect(summary7d.body.kpis.integrityAlerts).toBe(0);

    // A4 filter and pagination check
    const logsFiltered = await request(app.getHttpServer())
      .get(`/api/analytics/audit-logs?verdict=${encodeURIComponent(Verdict.VERIFIED)}&method=CODE&limit=1&offset=0`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);

    expect(logsFiltered.body.total).toBe(1);
    expect(logsFiltered.body.items).toHaveLength(1);
    expect(logsFiltered.body.items[0].verdict).toBe(Verdict.VERIFIED);
    expect(logsFiltered.body.items[0].certificate.status).toBe(CertStatus.ACTIVE);
    assertNoSecrets(logsFiltered.body);
  });
});
