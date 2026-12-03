// Single authoritative source of all six verification verdicts.
import { Injectable } from '@nestjs/common';
import {
  computeDataHash,
  computePdfHash,
  deriveCertId,
  hashesEqual,
  InvalidVerificationCodeError,
  normalizeCode,
} from '@cert-verify/core';
import { CertificateFields, Verdict, VerificationChainInfo, VerificationResult } from '@cert-verify/shared';
import { Certificate, VerifyMethod } from '@prisma/client';
import { AppConfig } from '../config/config';
import { LedgerMisconfiguredError } from '../ledger/ledger.errors';
import { LedgerGateway, OnChainCredential } from '../ledger/ledger.gateway';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LedgerGateway,
    private readonly config: AppConfig,
  ) {}

  async verifyCode(rawCode: string, method: VerifyMethod = VerifyMethod.CODE): Promise<VerificationResult> {
    const start = Date.now();
    let code: string;
    try {
      code = normalizeCode(rawCode);
    } catch (err) {
      if (err instanceof InvalidVerificationCodeError) {
        return this.finish(
          null,
          method,
          {
            verdict: Verdict.UNREADABLE,
            message: 'The verification code is malformed or failed check-digit validation.',
          },
          null,
          start,
        );
      }
      throw err;
    }

    const certId = deriveCertId(code);
    const row = await this.prisma.certificate.findUnique({ where: { verificationCode: code } });
    this.assertSameDeployment(row);

    const chain = await this.gateway.get(certId);
    const outcome = this.decide(certId, row, chain);
    return this.finish(row?.id ?? null, method, outcome.result, outcome.integrityOk, start);
  }

  async verifyPdf(bytes: Buffer): Promise<VerificationResult> {
    const start = Date.now();
    const pdfHash = computePdfHash(bytes);
    const row = await this.prisma.certificate.findUnique({ where: { pdfHash } });
    if (!row) {
      return this.finish(
        null,
        VerifyMethod.PDF,
        {
          verdict: Verdict.FILE_CHANGED,
          message: 'This PDF does not match any issued certificate on record.',
        },
        null,
        start,
      );
    }

    this.assertSameDeployment(row);
    const chain = await this.gateway.get(row.certIdHash);
    const outcome = this.decide(row.certIdHash, row, chain, pdfHash);
    return this.finish(row.id, VerifyMethod.PDF, outcome.result, outcome.integrityOk, start);
  }

  private decide(
    certId: string,
    row: Certificate | null,
    chain: OnChainCredential | null,
    uploadedPdfHash?: string,
  ): { result: VerificationResult; integrityOk: boolean | null } {
    if (!chain) {
      return {
        result: {
          verdict: Verdict.NOT_FOUND,
          message: 'No anchored certificate exists on the blockchain for this identifier.',
        },
        integrityOk: null,
      };
    }

    const chainInfo = this.toChainInfo(certId, row, chain);

    if (!row) {
      if (chain.isRevoked) {
        return {
          result: {
            verdict: Verdict.REVOKED,
            chain: chainInfo,
            message: 'This certificate has been permanently revoked on the blockchain.',
          },
          integrityOk: null,
        };
      }
      return {
        result: {
          verdict: Verdict.RECORD_ALTERED,
          chain: chainInfo,
          message: 'An on-chain record exists, but the registry database record is missing.',
        },
        integrityOk: false,
      };
    }

    const fields: CertificateFields = {
      studentId: row.studentId,
      graduateName: row.graduateName,
      degreeTitle: row.degreeTitle,
      department: row.department,
      classification: row.classification,
      graduationDate: row.graduationDate,
    };

    let dataMatch = false;
    try {
      const recomputedDataHash = computeDataHash(fields, row.salt, row.schemaVersion);
      dataMatch = hashesEqual(recomputedDataHash, chain.dataHash);
    } catch {
      dataMatch = false;
    }

    const pdfMatch =
      hashesEqual(row.pdfHash, chain.pdfHash) &&
      (!uploadedPdfHash || hashesEqual(uploadedPdfHash, chain.pdfHash));

    const integrityOk = dataMatch && pdfMatch;

    if (chain.isRevoked) {
      return {
        result: {
          verdict: Verdict.REVOKED,
          ...(integrityOk ? { details: fields } : {}),
          chain: chainInfo,
          message: integrityOk
            ? 'This certificate has been permanently revoked by the registrar.'
            : 'This certificate has been permanently revoked, and its off-chain record failed integrity checks.',
        },
        integrityOk,
      };
    }

    if (!integrityOk) {
      return {
        result: {
          verdict: Verdict.RECORD_ALTERED,
          chain: chainInfo,
          message: 'Registry database data does not match the cryptographic fingerprints anchored on chain.',
        },
        integrityOk: false,
      };
    }

    return {
      result: {
        verdict: Verdict.VERIFIED,
        details: fields,
        chain: chainInfo,
        message:
          'Certificate is authentic and active. Please confirm that the printed details match the verified record above.',
      },
      integrityOk: true,
    };
  }

  private assertSameDeployment(row: Certificate | null): void {
    if (!row) return;
    if (
      row.chainId !== this.config.chainId ||
      row.contractAddress.toLowerCase() !== this.config.contractAddress.toLowerCase()
    ) {
      throw new LedgerMisconfiguredError(
        `Certificate ${row.id} belongs to chainId ${row.chainId} / ${row.contractAddress}, which does not match configured deployment`,
      );
    }
  }

  private toChainInfo(
    certId: string,
    row: Certificate | null,
    chain: OnChainCredential,
  ): VerificationChainInfo {
    return {
      certId,
      issuedAt: new Date(chain.issuedAt * 1000).toISOString(),
      ...(chain.isRevoked ? { revokedAt: new Date(chain.revokedAt * 1000).toISOString() } : {}),
      ...(row?.txHash ? { txHash: row.txHash } : {}),
      contractAddress: this.config.contractAddress,
      chainId: this.config.chainId,
    };
  }

  private async finish(
    certificateId: string | null,
    method: VerifyMethod,
    result: VerificationResult,
    integrityOk: boolean | null,
    startMs: number,
  ): Promise<VerificationResult> {
    const latencyMs = Math.max(0, Date.now() - startMs);
    try {
      await this.prisma.verificationLog.create({
        data: {
          certificateId,
          method,
          verdict: result.verdict,
          integrityOk,
          latencyMs,
        },
      });
    } catch {
      // Verification log failure must never block or alter the verdict response.
    }
    return result;
  }
}
