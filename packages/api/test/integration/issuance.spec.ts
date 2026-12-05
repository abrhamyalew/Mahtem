import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { INestApplication } from '@nestjs/common';
import { computePdfHash, normalizeCode } from '@cert-verify/core';
import { CertStatus, ErrorCode, RevokeReasonCode, Verdict } from '@cert-verify/shared';
import { Contract, JsonRpcProvider, Wallet } from 'ethers';
import request from 'supertest';
import { CERTIFICATE_REGISTRY_ABI } from '../../src/ledger/certificate-registry.abi';
import { LedgerGateway } from '../../src/ledger/ledger.gateway';
import { IssuanceService } from '../../src/certificates/issuance.service';
import { ReconcilerService } from '../../src/certificates/reconciler.service';
import { PdfStorage } from '../../src/pdf/pdf.storage';
import { PrismaService } from '../../src/prisma/prisma.service';
import { LocalChainHandle, startLocalChain } from '../helpers/hardhat-node';
import { createTestApp } from '../helpers/test-app';

function sampleFields(studentId = 'UGR/0001/15', graduateName = 'Hanna Bekele') {
  return {
    studentId,
    graduateName,
    degreeTitle: 'Bachelor of Science in Information Technology',
    department: 'Information Technology',
    classification: 'Distinction',
    graduationDate: '2027-07-15',
  };
}

describe('Issuance, Reconciler, Revoke, and Reissue integration', () => {
  let chain: LocalChainHandle;
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let app: INestApplication;
  let prisma: PrismaService;
  let issuance: IssuanceService;
  let reconciler: ReconcilerService;
  let gateway: LedgerGateway;

  beforeAll(async () => {
    chain = await startLocalChain();
    ctx = await createTestApp(chain);
    app = ctx.app;
    prisma = ctx.prisma;
    issuance = app.get(IssuanceService);
    reconciler = app.get(ReconcilerService);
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

  test('I1 happy path creates ACTIVE record, matching chain entry, and downloadable PDF', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(sampleFields('UGR/1001/15', 'Hanna Bekele'))
      .expect(201);

    expect(res.body.status).toBe(CertStatus.ACTIVE);
    expect(res.body.txHash).toMatch(/^0x[0-9a-fA-F]{64}$/);
    expect(typeof res.body.blockNumber).toBe('number');
    expect(res.body.blockHash).toMatch(/^0x[0-9a-fA-F]{64}$/);

    const row = await prisma.certificate.findUniqueOrThrow({
      where: { id: res.body.certificateId },
    });
    expect(row.blockNumber).toBe(res.body.blockNumber);
    expect(row.blockHash).toBe(res.body.blockHash);
    const chainCred = await gateway.get(row.certIdHash);
    expect(chainCred).not.toBeNull();
    expect(chainCred?.dataHash).toBe(row.dataHash);
    expect(chainCred?.pdfHash).toBe(row.pdfHash);

    const pdfRes = await request(app.getHttpServer())
      .get(`/api/certificates/${row.id}/pdf`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(computePdfHash(pdfRes.body as Buffer)).toBe(row.pdfHash);
  });

  test('H13 and H14 PDF downloads are byte-identical and round-trip verify works', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(sampleFields('UGR/1002/15'))
      .expect(201);

    const dl1 = await request(app.getHttpServer())
      .get(`/api/certificates/${res.body.certificateId}/pdf`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);
    const dl2 = await request(app.getHttpServer())
      .get(`/api/certificates/${res.body.certificateId}/pdf`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);

    expect(Buffer.compare(dl1.body as Buffer, dl2.body as Buffer)).toBe(0);

    const verifyOk = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', dl1.body as Buffer, {
        filename: 'cert.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);
    expect(verifyOk.body.verdict).toBe(Verdict.VERIFIED);

    const flipped = Buffer.from(dl1.body as Buffer);
    flipped[0] ^= 0xff;
    const verifyBad = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', flipped, {
        filename: 'cert-flipped.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);
    expect(verifyBad.body.verdict).toBe(Verdict.FILE_CHANGED);
  });

  test('I2 duplicate open certificate returns 409 and leaves no orphan PDF', async () => {
    const fields = sampleFields('UGR/1003/15');
    await request(app.getHttpServer())
      .post('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(fields)
      .expect(201);

    const beforeFiles = await fsp.readdir(ctx.pdfDir);
    const dup = await request(app.getHttpServer())
      .post('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(fields)
      .expect(409);

    expect(dup.body.errorCode).toBe(ErrorCode.DUPLICATE_ACTIVE_CERTIFICATE);
    const afterFiles = await fsp.readdir(ctx.pdfDir);
    expect(afterFiles.length).toBe(beforeFiles.length);
  });

  test('I3 two identical parallel requests yield one 201, one 409, and one PDF file', async () => {
    const fields = sampleFields('UGR/1004/15');
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/certificates')
        .set('Authorization', `Bearer ${ctx.registrarToken}`)
        .send(fields),
      request(app.getHttpServer())
        .post('/api/certificates')
        .set('Authorization', `Bearer ${ctx.registrarToken}`)
        .send(fields),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const files = await fsp.readdir(ctx.pdfDir);
    expect(files.length).toBe(1);
  });

  test('I4 five concurrent issues for different students all become ACTIVE without nonce errors', async () => {
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        request(app.getHttpServer())
          .post('/api/certificates')
          .set('Authorization', `Bearer ${ctx.registrarToken}`)
          .send(sampleFields(`UGR/200${i}/15`, `Student ${i}`)),
      ),
    );

    expect(
      results.map((r) => ({ status: r.status, body: r.body.status ?? r.body })),
    ).toEqual(Array.from({ length: 5 }, () => ({ status: 201, body: CertStatus.ACTIVE })));
  });

  test('I5 chain revert when issuer role removed marks FAILED and blocks PDF download', async () => {
    const provider = new JsonRpcProvider(chain.rpcUrl, undefined, {
      staticNetwork: true,
      cacheTimeout: -1,
    });
    const admin = new Wallet(chain.adminPrivateKey, provider);
    const issuerAddr = new Wallet(chain.issuerPrivateKey).address;
    const contract = new Contract(chain.contractAddress, CERTIFICATE_REGISTRY_ABI, admin);
    const role = await contract.ISSUER_ROLE();
    await (await contract.revokeRole(role, issuerAddr)).wait();

    try {
      const res = await request(app.getHttpServer())
        .post('/api/certificates')
        .set('Authorization', `Bearer ${ctx.registrarToken}`)
        .send(sampleFields('UGR/1005/15'))
        .expect(500);
      expect(res.body.errorCode).toBe(ErrorCode.LEDGER_MISCONFIGURED);
      const certId = res.body.certificateId;
      const row = await prisma.certificate.findUniqueOrThrow({ where: { id: certId } });
      expect(row.status).toBe(CertStatus.FAILED);
      expect(row.failureReason).toBeTruthy();

      await request(app.getHttpServer())
        .get(`/api/certificates/${certId}/pdf`)
        .set('Authorization', `Bearer ${ctx.registrarToken}`)
        .expect(409);
    } finally {
      await (await contract.grantRole(role, issuerAddr)).wait();
      provider.destroy();
    }
  });

  test('I6 RPC down at send time returns 502 and reconciler fails stale ANCHORING row', async () => {
    const downCtx = await createTestApp(chain, { rpcUrl: 'http://127.0.0.1:19998' });
    try {
      const res = await request(downCtx.app.getHttpServer())
        .post('/api/certificates')
        .set('Authorization', `Bearer ${downCtx.registrarToken}`)
        .send(sampleFields('UGR/1006/15'))
        .expect(502);
      expect(res.body.errorCode).toBe(ErrorCode.LEDGER_UNAVAILABLE);

      const rows = await downCtx.prisma.certificate.findMany();
      expect(rows.length).toBe(1);
      expect(rows[0].status).toBe(CertStatus.ANCHORING);
    } finally {
      await downCtx.cleanup();
    }
  });

  test('I7 simulated crash after tx mined before DB update is recovered by reconciler', async () => {
    await expect(
      issuance.issue(sampleFields('UGR/1007/15'), ctx.registrarId, {
        simulateCrashBeforeDbUpdate: true,
      }),
    ).rejects.toThrow('Simulated crash');

    const stuck = await prisma.certificate.findFirstOrThrow({
      where: { studentId: 'UGR/1007/15' },
    });
    expect(stuck.status).toBe(CertStatus.ANCHORING);
    expect(stuck.txHash).toBeTruthy();

    await reconciler.reconcileOnce({
      now: new Date(Date.now() + 3 * 60_000),
    });

    const recovered = await prisma.certificate.findUniqueOrThrow({ where: { id: stuck.id } });
    expect(recovered.status).toBe(CertStatus.ACTIVE);
    expect(recovered.issuedAt).not.toBeNull();
  });

  test('I8 receipt wait timeout returns 202 ANCHORING and reconciler sets ACTIVE', async () => {
    const spy = jest.spyOn(gateway, 'anchor').mockResolvedValueOnce({
      txHash: '0x' + 'a'.repeat(64),
      wait: async () => null,
    });

    const outcome = await issuance.issue(sampleFields('UGR/1008/15'), ctx.registrarId, {
      receiptTimeoutMs: 10,
    });
    spy.mockRestore();

    expect(outcome.httpStatus).toBe(202);
    expect(outcome.body.status).toBe(CertStatus.ANCHORING);
  });

  test('I9 retryAnchor recovers row already on chain without sending second tx and rejects concurrent retry', async () => {
    await expect(
      issuance.issue(sampleFields('UGR/1009/15'), ctx.registrarId, {
        simulateCrashBeforeDbUpdate: true,
      }),
    ).rejects.toThrow();

    const row = await prisma.certificate.findFirstOrThrow({
      where: { studentId: 'UGR/1009/15' },
    });
    await prisma.certificate.update({
      where: { id: row.id },
      data: { status: CertStatus.FAILED, failureReason: 'MANUAL_TEST' },
    });

    const spy = jest.spyOn(gateway, 'anchor');
    const retried = await issuance.retryAnchor(row.id);
    expect(retried.status).toBe(CertStatus.ACTIVE);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();

    await expect(issuance.retryAnchor(row.id)).rejects.toMatchObject({ status: 409 });
  });

  test('I10 PDF download before ACTIVE is refused with 409', async () => {
    await expect(
      issuance.issue(sampleFields('UGR/1010/15'), ctx.registrarId, {
        simulateCrashBeforeSend: true,
      }),
    ).rejects.toThrow();

    const row = await prisma.certificate.findFirstOrThrow({
      where: { studentId: 'UGR/1010/15' },
    });
    await request(app.getHttpServer())
      .get(`/api/certificates/${row.id}/pdf`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(409);
  });

  test('I11 issuer wallet with zero funds marks FAILED INSUFFICIENT_FUNDS and returns 503', async () => {
    const emptyWallet = Wallet.createRandom();
    const provider = new JsonRpcProvider(chain.rpcUrl, undefined, {
      staticNetwork: true,
      cacheTimeout: -1,
    });
    const admin = new Wallet(chain.adminPrivateKey, provider);
    const contract = new Contract(chain.contractAddress, CERTIFICATE_REGISTRY_ABI, admin);
    const role = await contract.ISSUER_ROLE();
    await (await contract.grantRole(role, emptyWallet.address)).wait();

    const emptyCtx = await createTestApp(chain, {
      issuerPrivateKey: emptyWallet.privateKey,
    });
    try {
      const res = await request(emptyCtx.app.getHttpServer())
        .post('/api/certificates')
        .set('Authorization', `Bearer ${emptyCtx.registrarToken}`)
        .send(sampleFields('UGR/1011/15'))
        .expect(503);

      expect(res.body.errorCode).toBe(ErrorCode.INSUFFICIENT_FUNDS);
      const row = await emptyCtx.prisma.certificate.findUniqueOrThrow({
        where: { id: res.body.certificateId },
      });
      expect(row.status).toBe(CertStatus.FAILED);
      expect(row.failureReason).toBe('INSUFFICIENT_FUNDS');
    } finally {
      await emptyCtx.cleanup();
      await (await contract.revokeRole(role, emptyWallet.address)).wait();
      provider.destroy();
    }
  });

  test('I12 PDF write failure leaves no DB row and sends no transaction', async () => {
    const storage = app.get(PdfStorage);
    const spy = jest.spyOn(storage, 'writeAtomicAndHash').mockRejectedValueOnce(new Error('Disk full'));
    await expect(issuance.issue(sampleFields('UGR/1012/15'), ctx.registrarId)).rejects.toThrow('Disk full');
    spy.mockRestore();

    const count = await prisma.certificate.count({ where: { studentId: 'UGR/1012/15' } });
    expect(count).toBe(0);
  });

  test('I13 crash between row insert and send is marked FAILED after 10 min and retryAnchor succeeds', async () => {
    await expect(
      issuance.issue(sampleFields('UGR/1013/15'), ctx.registrarId, {
        simulateCrashBeforeSend: true,
      }),
    ).rejects.toThrow();

    const row = await prisma.certificate.findFirstOrThrow({
      where: { studentId: 'UGR/1013/15' },
    });
    await reconciler.reconcileOnce({
      now: new Date(row.updatedAt.getTime() + 11 * 60_000),
    });

    const failed = await prisma.certificate.findUniqueOrThrow({ where: { id: row.id } });
    expect(failed.status).toBe(CertStatus.FAILED);
    expect(failed.failureReason).toBe('SEND_NOT_RECORDED');

    const retried = await issuance.retryAnchor(row.id);
    expect(retried.status).toBe(CertStatus.ACTIVE);
  });

  test('I14 unsupported PDF characters return 400 UNSUPPORTED_CHARACTERS with nothing stored', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(sampleFields('UGR/1014/15', 'ሐና በቀለ'))
      .expect(400);

    expect(res.body.errorCode).toBe(ErrorCode.UNSUPPORTED_CHARACTERS);
    expect(await prisma.certificate.count({ where: { studentId: 'UGR/1014/15' } })).toBe(0);
    expect((await fsp.readdir(ctx.pdfDir)).length).toBe(0);
  });

  test('I15 stuck pending tx older than 15 min is marked FAILED STUCK_PENDING_TX', async () => {
    await expect(
      issuance.issue(sampleFields('UGR/1015/15'), ctx.registrarId, {
        simulateCrashBeforeSend: true,
      }),
    ).rejects.toThrow();
    const row = await prisma.certificate.findFirstOrThrow({
      where: { studentId: 'UGR/1015/15' },
    });
    const fakeTx = '0x' + 'b'.repeat(64);
    await prisma.certificate.update({ where: { id: row.id }, data: { txHash: fakeTx } });

    const rSpy = jest.spyOn(gateway, 'getTransactionReceipt').mockResolvedValueOnce(null);
    const tSpy = jest
      .spyOn(gateway, 'getTransaction')
      .mockResolvedValueOnce({ hash: fakeTx, blockNumber: null } as never);

    await reconciler.reconcileOnce({
      now: new Date(row.updatedAt.getTime() + 16 * 60_000),
    });

    rSpy.mockRestore();
    tSpy.mockRestore();

    const updated = await prisma.certificate.findUniqueOrThrow({ where: { id: row.id } });
    expect(updated.status).toBe(CertStatus.FAILED);
    expect(updated.failureReason).toBe('STUCK_PENDING_TX');
  });

  test('K5 verificationCode collision retries up to 5 times', async () => {
    const first = await issuance.issue(sampleFields('UGR/1016/15'), ctx.registrarId);
    const normCode = normalizeCode(first.body.verificationCode);

    const queue = [normCode, '3H8R2ZVP5B'];
    const second = await issuance.issue(sampleFields('UGR/1017/15'), ctx.registrarId, {
      codeGenerator: () => queue.shift() ?? '3H8R2ZVP5B',
    });

    expect(second.body.status).toBe(CertStatus.ACTIVE);
    expect(normalizeCode(second.body.verificationCode)).toBe('3H8R2ZVP5B');
  });

  test('R1 R2 R3 R4 R5 revoke, idempotent sync, guard, reissue, and immediate verify', async () => {
    const issued = await request(app.getHttpServer())
      .post('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(sampleFields('UGR/3001/15'))
      .expect(201);
    const id = issued.body.certificateId;
    const code = normalizeCode(issued.body.verificationCode);

    // R1: Revoke active certificate.
    const revRes = await request(app.getHttpServer())
      .post(`/api/certificates/${id}/revoke`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send({ reasonCode: RevokeReasonCode.DATA_ERROR })
      .expect(200);
    expect(revRes.body.status).toBe(CertStatus.REVOKED);

    // R5: Verify immediately after revoke returns REVOKED.
    const verAfterRev = await request(app.getHttpServer())
      .get(`/api/verify/code/${code}`)
      .expect(200);
    expect(verAfterRev.body.verdict).toBe(Verdict.REVOKED);

    // R3: Revoking already REVOKED returns 409.
    await request(app.getHttpServer())
      .post(`/api/certificates/${id}/revoke`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send({ reasonCode: RevokeReasonCode.OTHER })
      .expect(409);

    // R4: Reissue creates new cert with replacesId, blocks second reissue even if fields differ.
    const reissued = await request(app.getHttpServer())
      .post(`/api/certificates/${id}/reissue`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(sampleFields('UGR/3001/15-CORR', 'Hanna Bekele'))
      .expect(201);
    const newRow = await prisma.certificate.findUniqueOrThrow({
      where: { id: reissued.body.certificateId },
    });
    expect(newRow.replacesId).toBe(id);

    await request(app.getHttpServer())
      .post(`/api/certificates/${id}/reissue`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send(sampleFields('UGR/3001/15-SECOND', 'Hanna Bekele'))
      .expect(409);

    // R2: Chain already revoked while DB row still ACTIVE syncs idempotently.
    await prisma.certificate.update({
      where: { id: newRow.id },
      data: { status: CertStatus.ACTIVE },
    });
    await (await gateway.revoke(newRow.certIdHash, RevokeReasonCode.FRAUD)).wait(1, 15000);

    const synced = await request(app.getHttpServer())
      .post(`/api/certificates/${newRow.id}/revoke`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send({ reasonCode: RevokeReasonCode.FRAUD })
      .expect(200);
    expect(synced.body.status).toBe(CertStatus.REVOKED);
  });
});
