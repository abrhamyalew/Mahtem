import { INestApplication } from '@nestjs/common';
import { normalizeCode } from '@cert-verify/core';
import { RevokeReasonCode, Verdict } from '@cert-verify/shared';
import request from 'supertest';
import { LocalChainHandle, startLocalChain } from '../helpers/hardhat-node';
import { createTestApp } from '../helpers/test-app';

describe('End to end flow (E1-E3)', () => {
  let chain: LocalChainHandle;
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let app: INestApplication;

  beforeAll(async () => {
    chain = await startLocalChain();
    ctx = await createTestApp(chain);
    app = ctx.app;
  }, 60000);

  afterAll(async () => {
    await ctx?.cleanup();
    await chain?.stop();
  });

  test('E1 E2 E3 issue, download PDF, verify, flip byte, revoke, verify by code and PDF', async () => {
    const issueRes = await request(app.getHttpServer())
      .post('/api/certificates')
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send({
        studentId: 'UGR/9001/15',
        graduateName: 'Abebe Kebede',
        degreeTitle: 'Bachelor of Science in Information Technology',
        department: 'Information Technology',
        classification: 'Very Great Distinction',
        graduationDate: '2027-07-15',
      })
      .expect(201);

    const certId = issueRes.body.certificateId;
    const code = normalizeCode(issueRes.body.verificationCode);

    const pdfRes = await request(app.getHttpServer())
      .get(`/api/certificates/${certId}/pdf`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .expect(200);
    const pdfBytes = pdfRes.body as Buffer;

    // E1: Upload downloaded PDF -> VERIFIED
    const e1 = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', pdfBytes, { filename: 'cert.pdf', contentType: 'application/pdf' })
      .expect(200);
    expect(e1.body.verdict).toBe(Verdict.VERIFIED);

    // E2: Flip one byte of PDF -> FILE CHANGED
    const tampered = Buffer.from(pdfBytes);
    tampered[Math.floor(tampered.length / 2)] ^= 0x01;
    const e2 = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', tampered, { filename: 'tampered.pdf', contentType: 'application/pdf' })
      .expect(200);
    expect(e2.body.verdict).toBe(Verdict.FILE_CHANGED);

    // E3: Revoke, then verify by code and by PDF -> REVOKED both times
    await request(app.getHttpServer())
      .post(`/api/certificates/${certId}/revoke`)
      .set('Authorization', `Bearer ${ctx.registrarToken}`)
      .send({ reasonCode: RevokeReasonCode.GRADUATE_REQUEST })
      .expect(200);

    const e3Code = await request(app.getHttpServer())
      .get(`/api/verify/code/${code}?source=link`)
      .expect(200);
    expect(e3Code.body.verdict).toBe(Verdict.REVOKED);

    const e3Pdf = await request(app.getHttpServer())
      .post('/api/verify/pdf')
      .attach('file', pdfBytes, { filename: 'cert.pdf', contentType: 'application/pdf' })
      .expect(200);
    expect(e3Pdf.body.verdict).toBe(Verdict.REVOKED);
  });
});
