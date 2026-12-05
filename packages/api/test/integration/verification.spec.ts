import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { INestApplication } from '@nestjs/common';
import { computePdfHash, formatDisplayCode, normalizeCode } from '@cert-verify/core';
import { CertStatus, ErrorCode, RevokeReasonCode, Verdict } from '@cert-verify/shared';
import request from 'supertest';
import { IssuanceService } from '../../src/certificates/issuance.service';
import { LedgerGateway } from '../../src/ledger/ledger.gateway';
import { PrismaService } from '../../src/prisma/prisma.service';
import { LocalChainHandle, startLocalChain } from '../helpers/hardhat-node';
import { createTestApp } from '../helpers/test-app';

function sampleFields(studentId = 'UGR/4001/15') {
  return {
    studentId,
    graduateName: 'Hanna Bekele',
    degreeTitle: 'Bachelor of Science in Information Technology',
    department: 'Information Technology',
    classification: 'Distinction',
    graduationDate: '2027-07-15',
  };
}

function assertNoSecrets(payload: unknown): void {
  const json = JSON.stringify(payload);
  expect(json).not.toContain('"salt"');
  expect(json).not.toContain('"pdfPath"');
  expect(json).not.toContain('"dataHash"');
  expect(json).not.toContain('"pdfHash"');
}

describe('Verification integration (V1-V22)', () => {
  let chain: LocalChainHandle;
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let app: INestApplication;
  let prisma: PrismaService;
  let issuance: IssuanceService;
  let gateway: LedgerGateway;

  beforeAll(async () => {
    chain = await startLocalChain();
    ctx = await createTestApp(chain, { maxPdfBytes: 256 * 1024 });
    app = ctx.app;
    prisma = ctx.prisma;
    issuance = app.get(IssuanceService);
    gateway = app.get(LedgerGateway);
  }, 60000);

  afterAll(async () => {
    await ctx?.cleanup();
    await chain?.stop();
  });

  beforeEach(async () => {
    await prisma.verificationLog.deleteMany();
    await prisma.certificate.deleteMany();
    const files = await fsp.readdir(ctx.pdfDir);
    await Promise.all(files.map((f) => fsp.rm(path.join(ctx.pdfDir, f), { force: true })));
  });

  test('V1 and V21 valid active certificate by code and lowercase spaced code return VERIFIED', async () => {
    const issued = await issuance.issue(sampleFields('UGR/4101/15'), ctx.registrarId);
    const norm = normalizeCode(issued.body.verificationCode);
    const spaced = formatDisplayCode(norm).toLowerCase().replace(/ /g, ' - ');

    const r1 = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    const r2 = await request(app.getHttpServer())
      .get(`/api/verify/code/${encodeURIComponent(spaced)}`)
      .expect(200);

    expect(r1.body.verdict).toBe(Verdict.VERIFIED);
    expect(r1.body.details.studentId).toBe('UGR/4101/15');
    expect(r1.body.checks).toEqual({
      dataFingerprintMatch: true,
      pdfByteMatch: true,
      checkedUploadedPdf: false,
      liveChainStatus: 'ACTIVE',
    });
    expect(r1.body.chain.certId).toBeTruthy();
    expect(typeof r1.body.chain.blockNumber).toBe('number');
    expect(r1.body.chain.confirmations).toBeGreaterThanOrEqual(1);
    expect(r1.body.chain.issuerAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(r2.body.verdict).toBe(Verdict.VERIFIED);
    expect(r2.body.details).toEqual(r1.body.details);
    assertNoSecrets(r1.body);
  });

  test('V2 bad check character returns UNREADABLE', async () => {
    const res = await request(app.getHttpServer()).get('/api/verify/code/7K4M9QXD2A').expect(200);
    expect(res.body.verdict).toBe(Verdict.UNREADABLE);
    expect(res.body.details).toBeUndefined();
    expect(res.body.chain).toBeUndefined();
  });

  test('V3 well-formed code not on chain returns NOT FOUND', async () => {
    const res = await request(app.getHttpServer()).get('/api/verify/code/7K4M9QXD2C').expect(200);
    expect(res.body.verdict).toBe(Verdict.NOT_FOUND);
    expect(res.body.details).toBeUndefined();
    expect(res.body.chain).toBeUndefined();
  });

  test('V4 row ANCHORING with nothing on chain returns NOT FOUND', async () => {
    await expect(
      issuance.issue(sampleFields('UGR/4104/15'), ctx.registrarId, {
        simulateCrashBeforeSend: true,
      }),
    ).rejects.toThrow();

    const row = await prisma.certificate.findFirstOrThrow({ where: { studentId: 'UGR/4104/15' } });
    const res = await request(app.getHttpServer())
      .get(`/api/verify/code/${row.verificationCode}`)
      .expect(200);
    expect(res.body.verdict).toBe(Verdict.NOT_FOUND);
  });

  test('V5 on chain and matching while row still ANCHORING returns VERIFIED', async () => {
    await expect(
      issuance.issue(sampleFields('UGR/4105/15'), ctx.registrarId, {
        simulateCrashBeforeDbUpdate: true,
      }),
    ).rejects.toThrow();

    const row = await prisma.certificate.findFirstOrThrow({ where: { studentId: 'UGR/4105/15' } });
    expect(row.status).toBe(CertStatus.ANCHORING);

    const res = await request(app.getHttpServer())
      .get(`/api/verify/code/${row.verificationCode}`)
      .expect(200);
    expect(res.body.verdict).toBe(Verdict.VERIFIED);
    expect(res.body.details.studentId).toBe('UGR/4105/15');
  });

  test('V6 on chain with deleted DB row returns RECORD ALTERED with chain only', async () => {
    const issued = await issuance.issue(sampleFields('UGR/4106/15'), ctx.registrarId);
    const norm = normalizeCode(issued.body.verificationCode);
    await prisma.certificate.delete({ where: { id: issued.body.certificateId } });

    const res = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    expect(res.body.verdict).toBe(Verdict.RECORD_ALTERED);
    expect(res.body.details).toBeUndefined();
    expect(res.body.chain.certId).toBeTruthy();
  });

  test('V7 V8 V9 mutating field, salt, or pdfHash in DB returns RECORD ALTERED', async () => {
    const issued = await issuance.issue(sampleFields('UGR/4107/15'), ctx.registrarId);
    const norm = normalizeCode(issued.body.verificationCode);
    const orig = await prisma.certificate.findUniqueOrThrow({ where: { id: issued.body.certificateId } });

    // V7 mutate field
    await prisma.certificate.update({
      where: { id: orig.id },
      data: { classification: 'Pass' },
    });
    const r7 = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    expect(r7.body.verdict).toBe(Verdict.RECORD_ALTERED);
    expect(r7.body.details).toBeUndefined();

    // Restore field, V8 mutate salt
    await prisma.certificate.update({
      where: { id: orig.id },
      data: { classification: orig.classification, salt: 'a'.repeat(64) },
    });
    const r8 = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    expect(r8.body.verdict).toBe(Verdict.RECORD_ALTERED);

    // Restore salt, V9 mutate pdfHash
    await prisma.certificate.update({
      where: { id: orig.id },
      data: { salt: orig.salt, pdfHash: '0x' + 'b'.repeat(64) },
    });
    const r9 = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    expect(r9.body.verdict).toBe(Verdict.RECORD_ALTERED);
  });

  test('V10 and V11 revoked intact shows details, revoked mutated omits details and logs integrityOk false', async () => {
    const issued = await issuance.issue(sampleFields('UGR/4110/15'), ctx.registrarId);
    const norm = normalizeCode(issued.body.verificationCode);
    await issuance.revoke(issued.body.certificateId, RevokeReasonCode.FRAUD);

    const r10 = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    expect(r10.body.verdict).toBe(Verdict.REVOKED);
    expect(r10.body.details.studentId).toBe('UGR/4110/15');
    expect(r10.body.chain.revokedAt).toBeTruthy();

    await prisma.certificate.update({
      where: { id: issued.body.certificateId },
      data: { graduateName: 'Tampered Name' },
    });

    const r11 = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    expect(r11.body.verdict).toBe(Verdict.REVOKED);
    expect(r11.body.details).toBeUndefined();
    expect(r11.body.chain).toBeDefined();

    const logs = await prisma.verificationLog.findMany({
      where: { certificateId: issued.body.certificateId },
      orderBy: { createdAt: 'desc' },
    });
    expect(logs[0].integrityOk).toBe(false);
  });

  test('V12 and V13 HTTP verify maps LedgerUnavailableError to 502 and LedgerMisconfiguredError to 500', async () => {
    const issued = await issuance.issue(sampleFields('UGR/4112/15'), ctx.registrarId);
    const norm = normalizeCode(issued.body.verificationCode);

    const downCtx = await createTestApp(chain, { rpcUrl: 'http://127.0.0.1:19997' });
    try {
      const r502 = await request(downCtx.app.getHttpServer())
        .get(`/api/verify/code/${norm}`)
        .expect(502);
      expect(r502.body.errorCode).toBe(ErrorCode.LEDGER_UNAVAILABLE);
    } finally {
      await downCtx.cleanup();
    }

    const badAddrCtx = await createTestApp(chain, {
      contractAddress: '0x000000000000000000000000000000000000dEaD',
    });
    try {
      const r500 = await request(badAddrCtx.app.getHttpServer())
        .get(`/api/verify/code/${norm}`)
        .expect(500);
      expect(r500.body.errorCode).toBe(ErrorCode.LEDGER_MISCONFIGURED);
    } finally {
      await badAddrCtx.cleanup();
    }
  });

  test('V15 V16 V17 V18 V19 PDF verification and upload validation', async () => {
    const issued = await issuance.issue(sampleFields('UGR/4115/15'), ctx.registrarId);
    const norm = normalizeCode(issued.body.verificationCode);
    const { bytes } = await issuance.getPdfForDownload(issued.body.certificateId);

    // V15 exact PDF upload
    const r15 = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', bytes, { filename: 'cert.pdf', contentType: 'application/pdf' })
      .expect(200);
    expect(r15.body.verdict).toBe(Verdict.VERIFIED);
    assertNoSecrets(r15.body);

    // V16 flipped byte 0 -> FILE CHANGED
    const flipped = Buffer.from(bytes);
    flipped[0] ^= 0x01;
    const r16 = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', flipped, { filename: 'flipped.pdf', contentType: 'application/pdf' })
      .expect(200);
    expect(r16.body.verdict).toBe(Verdict.FILE_CHANGED);

    // V17 re-saved PDF bytes -> FILE CHANGED
    const resaved = Buffer.concat([bytes, Buffer.from('\n%%EOF\n')]);
    const r17 = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', resaved, { filename: 'resaved.pdf', contentType: 'application/pdf' })
      .expect(200);
    expect(r17.body.verdict).toBe(Verdict.FILE_CHANGED);

    // V18 DB pdfHash mutated to match a forged PDF while chain holds original pdfHash
    const forgedPdf = Buffer.from('%PDF-1.7 forged replacement bytes');
    const forgedHash = computePdfHash(forgedPdf);
    await prisma.certificate.update({
      where: { id: issued.body.certificateId },
      data: { pdfHash: forgedHash },
    });
    const r18Code = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    expect(r18Code.body.verdict).toBe(Verdict.RECORD_ALTERED);
    const r18Pdf = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', forgedPdf, { filename: 'forged.pdf', contentType: 'application/pdf' })
      .expect(200);
    expect(r18Pdf.body.verdict).toBe(Verdict.RECORD_ALTERED);

    // V19 empty, missing, wrong type, oversize
    await request(app.getHttpServer()).post('/api/verify/pdf').expect(400);
    await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', Buffer.alloc(0), { filename: 'empty.pdf', contentType: 'application/pdf' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', Buffer.from('plain text'), { filename: 'note.txt', contentType: 'text/plain' })
      .expect(400);
    const oversize = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', Buffer.alloc(300 * 1024, 0x25), {
        filename: 'big.pdf',
        contentType: 'application/pdf',
      })
      .expect(413);
    expect(oversize.body.errorCode).toBe(ErrorCode.PAYLOAD_TOO_LARGE);
  });

  test('V20 GET /certificates never exposes salt, pdfPath, dataHash, or pdfHash', async () => {
    await issuance.issue(sampleFields('UGR/4120/15'), ctx.registrarId);
    const listRes = await request(app.getHttpServer())
      .get('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);

    expect(Array.isArray(listRes.body)).toBe(true);
    expect(listRes.body.length).toBe(1);
    assertNoSecrets(listRes.body);
  });

  test('V22 VerificationLog failure does not alter verification response', async () => {
    const issued = await issuance.issue(sampleFields('UGR/4122/15'), ctx.registrarId);
    const norm = normalizeCode(issued.body.verificationCode);
    const spy = jest
      .spyOn(prisma.verificationLog, 'create')
      .mockRejectedValueOnce(new Error('Log table unavailable'));

    const res = await request(app.getHttpServer()).get(`/api/verify/code/${norm}`).expect(200);
    spy.mockRestore();

    expect(res.body.verdict).toBe(Verdict.VERIFIED);
    expect(res.body.details.studentId).toBe('UGR/4122/15');
  });

  test('Auth guard rejects unauthenticated requests and wrong password', async () => {
    await request(app.getHttpServer()).get('/api/certificates').expect(401);
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ctx.config.seedRegistrarEmail, password: 'wrong' })
      .expect(401);
  });
});
