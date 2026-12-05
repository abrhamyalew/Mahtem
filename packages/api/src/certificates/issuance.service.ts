// Certificate issuance, atomic retryAnchor, revoke, reissue, and safe list queries.
import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  canonicalizeFields,
  CanonicalValidationError,
  computeDataHash,
  deriveCertId,
  formatDisplayCode,
  generateCode,
  generateSalt,
  hashesEqual,
} from '@cert-verify/core';
import { CertificateFields, ErrorCode, RevokeReasonCode } from '@cert-verify/shared';
import { CertStatus, Prisma } from '@prisma/client';
import { AppError } from '../common/app-error';
import { AppConfig } from '../config/config';
import {
  ChainRevertError,
  InsufficientFundsError,
  LedgerUnavailableError,
} from '../ledger/ledger.errors';
import { LedgerGateway } from '../ledger/ledger.gateway';
import { PdfBuilder } from '../pdf/pdf.builder';
import { PdfStorage } from '../pdf/pdf.storage';
import { PrismaService } from '../prisma/prisma.service';
import { IssueCertificateDto } from './dto';

// Explicitly omit salt, pdfPath, dataHash, and pdfHash from API responses.
export const SAFE_CERTIFICATE_SELECT = {
  id: true,
  verificationCode: true,
  studentId: true,
  graduateName: true,
  degreeTitle: true,
  department: true,
  classification: true,
  graduationDate: true,
  status: true,
  txHash: true,
  blockNumber: true,
  blockHash: true,
  revokeTxHash: true,
  revokeBlockNumber: true,
  chainId: true,
  contractAddress: true,
  failureReason: true,
  revokeReason: true,
  replacesId: true,
  issuedAt: true,
  revokedAt: true,
  createdAt: true,
} satisfies Prisma.CertificateSelect;

export type SafeCertificate = Prisma.CertificateGetPayload<{
  select: typeof SAFE_CERTIFICATE_SELECT;
}> & { displayCode: string };

export interface IssueOutcome {
  httpStatus: 201 | 202;
  body: {
    certificateId: string;
    verificationCode: string;
    status: CertStatus;
    txHash: string | null;
    blockNumber?: number | null;
    blockHash?: string | null;
    explorerTxUrl?: string;
  };
}

export interface IssueRuntimeOptions {
  fixedDate?: Date;
  receiptTimeoutMs?: number;
  simulateCrashBeforeDbUpdate?: boolean;
  simulateCrashBeforeSend?: boolean;
  codeGenerator?: () => string;
}

@Injectable()
export class IssuanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly gateway: LedgerGateway,
    private readonly pdfBuilder: PdfBuilder,
    private readonly pdfStorage: PdfStorage,
  ) {}

  async list(status?: CertStatus): Promise<SafeCertificate[]> {
    const rows = await this.prisma.certificate.findMany({
      where: status ? { status } : undefined,
      select: SAFE_CERTIFICATE_SELECT,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => ({ ...r, displayCode: formatDisplayCode(r.verificationCode) }));
  }

  async issue(
    dto: IssueCertificateDto,
    issuedById: string,
    opts?: IssueRuntimeOptions & { replacesId?: string },
  ): Promise<IssueOutcome> {
    let fields: CertificateFields;
    try {
      fields = canonicalizeFields(dto);
    } catch (err) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        err instanceof CanonicalValidationError ? err.message : 'Invalid certificate fields',
      );
    }

    const existingOpen = await this.prisma.certificate.findFirst({
      where: {
        studentId: fields.studentId,
        degreeTitle: fields.degreeTitle,
        status: { in: [CertStatus.ANCHORING, CertStatus.ACTIVE] },
      },
      select: { id: true },
    });
    if (existingOpen) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.DUPLICATE_ACTIVE_CERTIFICATE,
        'An anchoring or active certificate already exists for this student and degree',
      );
    }

    const maxCodeAttempts = 5;
    let created: {
      id: string;
      verificationCode: string;
      displayCode: string;
      certIdHash: string;
      dataHash: string;
      pdfHash: string;
    } | null = null;

    for (let attempt = 1; attempt <= maxCodeAttempts; attempt++) {
      const certificateId = randomUUID();
      const verificationCode = (opts?.codeGenerator ?? generateCode)();
      const displayCode = formatDisplayCode(verificationCode);
      const certIdHash = deriveCertId(verificationCode);
      const salt = generateSalt();
      const dataHash = computeDataHash(fields, salt, 1);
      const verifyUrl = `${this.config.verifyBaseUrl}/verify/${verificationCode}`;

      const pdfBytes = await this.pdfBuilder.build(fields, displayCode, verifyUrl, {
        fixedDate: opts?.fixedDate ?? new Date(),
      });
      const stored = await this.pdfStorage.writeAtomicAndHash(certificateId, pdfBytes);

      try {
        await this.prisma.certificate.create({
          data: {
            id: certificateId,
            verificationCode,
            certIdHash,
            studentId: fields.studentId,
            graduateName: fields.graduateName,
            degreeTitle: fields.degreeTitle,
            department: fields.department,
            classification: fields.classification,
            graduationDate: fields.graduationDate,
            schemaVersion: 1,
            salt,
            dataHash,
            pdfHash: stored.pdfHash,
            pdfPath: stored.pdfPath,
            chainId: this.config.chainId,
            contractAddress: this.config.contractAddress,
            status: CertStatus.ANCHORING,
            replacesId: opts?.replacesId ?? null,
            issuedById,
          },
        });
        created = {
          id: certificateId,
          verificationCode,
          displayCode,
          certIdHash,
          dataHash,
          pdfHash: stored.pdfHash,
        };
        break;
      } catch (err) {
        // Always remove the PDF written in Step 4 if the DB row was not committed.
        await this.pdfStorage.deleteIfExists(stored.pdfPath);

        if (this.isUniqueTarget(err, 'verificationCode') && attempt < maxCodeAttempts) {
          continue;
        }
        if (this.isPartialDuplicateError(err)) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.DUPLICATE_ACTIVE_CERTIFICATE,
            'An anchoring or active certificate already exists for this student and degree',
          );
        }
        if (this.isUniqueTarget(err, 'replacesId')) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.NOT_REISSUABLE,
            'Certificate has already been reissued',
          );
        }
        throw err;
      }
    }

    if (!created) {
      throw new AppError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.VALIDATION_ERROR,
        'Failed to allocate unique verification code after retries',
      );
    }

    if (opts?.simulateCrashBeforeSend) {
      throw new Error('Simulated crash between row insert and send');
    }

    return this.sendAndConfirmAnchor(
      created.id,
      created.displayCode,
      created.certIdHash,
      created.dataHash,
      created.pdfHash,
      opts,
    );
  }

  async retryAnchor(id: string, opts?: IssueRuntimeOptions): Promise<SafeCertificate> {
    const claim = await this.prisma.certificate.updateMany({
      where: { id, status: CertStatus.FAILED },
      data: { status: CertStatus.ANCHORING, failureReason: null },
    });

    const row = await this.prisma.certificate.findUnique({ where: { id } });
    if (!row) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Certificate not found');
    }
    if (claim.count === 0) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.NOT_REISSUABLE,
        `Certificate in status ${row.status} cannot be retried`,
      );
    }

    const existingChain = await this.gateway.get(row.certIdHash);
    if (existingChain) {
      const hashesOk =
        hashesEqual(row.dataHash, existingChain.dataHash) &&
        hashesEqual(row.pdfHash, existingChain.pdfHash);
      if (hashesOk) {
        const receipt = row.txHash
          ? await this.gateway.getTransactionReceipt(row.txHash).catch(() => null)
          : null;
        const nextStatus = existingChain.isRevoked ? CertStatus.REVOKED : CertStatus.ACTIVE;
        await this.prisma.certificate.updateMany({
          where: { id, status: CertStatus.ANCHORING },
          data: {
            status: nextStatus,
            issuedAt: new Date(existingChain.issuedAt * 1000),
            ...(receipt ? { blockNumber: receipt.blockNumber, blockHash: receipt.blockHash } : {}),
            ...(existingChain.isRevoked
              ? { revokedAt: new Date(existingChain.revokedAt * 1000) }
              : {}),
          },
        });
      } else {
        await this.prisma.certificate.updateMany({
          where: { id, status: CertStatus.ANCHORING },
          data: { status: CertStatus.FAILED, failureReason: 'ONCHAIN_HASH_MISMATCH' },
        });
      }
      return this.getSafeById(id);
    }

    await this.sendAndConfirmAnchor(
      row.id,
      formatDisplayCode(row.verificationCode),
      row.certIdHash,
      row.dataHash,
      row.pdfHash,
      opts,
    );
    return this.getSafeById(id);
  }

  async revoke(id: string, reasonCode: RevokeReasonCode): Promise<SafeCertificate> {
    const row = await this.prisma.certificate.findUnique({ where: { id } });
    if (!row) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Certificate not found');
    }
    if (row.status !== CertStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.NOT_REVOCABLE,
        `Certificate in status ${row.status} cannot be revoked`,
      );
    }

    try {
      const handle = await this.gateway.revoke(row.certIdHash, reasonCode);
      const receipt = await handle.wait(this.config.confirmations, 90000);
      const chain = await this.gateway.get(row.certIdHash);
      await this.prisma.certificate.updateMany({
        where: { id, status: CertStatus.ACTIVE },
        data: {
          status: CertStatus.REVOKED,
          revokedAt: chain?.revokedAt ? new Date(chain.revokedAt * 1000) : new Date(),
          revokeReason: reasonCode,
          revokeTxHash: handle.txHash,
          revokeBlockNumber: receipt?.blockNumber ?? null,
        },
      });
    } catch (err) {
      if (err instanceof ChainRevertError && err.reason === 'AlreadyRevoked') {
        const chain = await this.gateway.get(row.certIdHash);
        await this.prisma.certificate.updateMany({
          where: { id, status: CertStatus.ACTIVE },
          data: {
            status: CertStatus.REVOKED,
            revokedAt: chain?.revokedAt ? new Date(chain.revokedAt * 1000) : new Date(),
            revokeReason: reasonCode,
          },
        });
      } else if (err instanceof ChainRevertError && err.reason === 'NotIssued') {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.NOT_REVOCABLE,
          'Certificate does not exist on chain',
        );
      } else {
        throw err;
      }
    }

    return this.getSafeById(id);
  }

  async reissue(
    id: string,
    dto: IssueCertificateDto,
    issuedById: string,
    opts?: IssueRuntimeOptions,
  ): Promise<IssueOutcome> {
    const old = await this.prisma.certificate.findUnique({
      where: { id },
      include: { replacedBy: { select: { id: true } } },
    });
    if (!old) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Certificate not found');
    }
    if (old.status !== CertStatus.REVOKED || old.replacedBy !== null) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.NOT_REISSUABLE,
        old.replacedBy
          ? 'Certificate has already been reissued'
          : `Only REVOKED certificates can be reissued (current: ${old.status})`,
      );
    }

    return this.issue(dto, issuedById, { ...opts, replacesId: old.id });
  }

  async getPdfForDownload(id: string): Promise<{ bytes: Buffer; filename: string }> {
    const row = await this.prisma.certificate.findUnique({
      where: { id },
      select: { id: true, status: true, pdfPath: true, verificationCode: true },
    });
    if (!row) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Certificate not found');
    }
    if (row.status !== CertStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.PDF_NOT_READY,
        `PDF is only downloadable when status is ACTIVE (current: ${row.status})`,
      );
    }
    const bytes = await this.pdfStorage.readBytes(row.pdfPath);
    return { bytes, filename: `certificate-${row.verificationCode}.pdf` };
  }

  async getVerificationUrlForQr(id: string): Promise<string> {
    const row = await this.prisma.certificate.findUnique({
      where: { id },
      select: { id: true, verificationCode: true },
    });
    if (!row) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Certificate not found');
    }
    return `${this.config.verifyBaseUrl}/verify/${row.verificationCode}`;
  }

  private async sendAndConfirmAnchor(
    id: string,
    displayCode: string,
    certIdHash: string,
    dataHash: string,
    pdfHash: string,
    opts?: IssueRuntimeOptions,
  ): Promise<IssueOutcome> {
    let txHash: string | null = null;
    try {
      const handle = await this.gateway.anchor(certIdHash, dataHash, pdfHash);
      txHash = handle.txHash;
      await this.prisma.certificate.updateMany({
        where: { id, status: CertStatus.ANCHORING },
        data: { txHash },
      });

      const receipt = await handle.wait(
        this.config.confirmations,
        opts?.receiptTimeoutMs ?? 90000,
      );

      if (!receipt) {
        return {
          httpStatus: 202,
          body: {
            certificateId: id,
            verificationCode: displayCode,
            status: CertStatus.ANCHORING,
            txHash,
          },
        };
      }

      if (opts?.simulateCrashBeforeDbUpdate) {
        throw new Error('Simulated crash after receipt before DB update');
      }

      const chain = await this.gateway.get(certIdHash);
      const issuedAt = chain ? new Date(chain.issuedAt * 1000) : new Date();
      await this.prisma.certificate.updateMany({
        where: { id, status: CertStatus.ANCHORING },
        data: {
          status: CertStatus.ACTIVE,
          issuedAt,
          blockNumber: receipt.blockNumber,
          blockHash: receipt.blockHash,
        },
      });

      const explorerTxUrl =
        this.config.chainId === 11155111 && txHash
          ? `https://sepolia.etherscan.io/tx/${txHash}`
          : undefined;

      return {
        httpStatus: 201,
        body: {
          certificateId: id,
          verificationCode: displayCode,
          status: CertStatus.ACTIVE,
          txHash,
          blockNumber: receipt.blockNumber,
          blockHash: receipt.blockHash,
          ...(explorerTxUrl ? { explorerTxUrl } : {}),
        },
      };
    } catch (err) {
      if (err instanceof InsufficientFundsError) {
        await this.prisma.certificate.updateMany({
          where: { id, status: CertStatus.ANCHORING },
          data: { status: CertStatus.FAILED, failureReason: 'INSUFFICIENT_FUNDS' },
        });
        throw new AppError(
          HttpStatus.SERVICE_UNAVAILABLE,
          ErrorCode.INSUFFICIENT_FUNDS,
          err.message,
          id,
        );
      }

      if (err instanceof ChainRevertError) {
        await this.prisma.certificate.updateMany({
          where: { id, status: CertStatus.ANCHORING },
          data: { status: CertStatus.FAILED, failureReason: err.reason },
        });
        const status =
          err.reason === 'AccessControlUnauthorizedAccount'
            ? HttpStatus.INTERNAL_SERVER_ERROR
            : HttpStatus.BAD_GATEWAY;
        const code =
          err.reason === 'AccessControlUnauthorizedAccount'
            ? ErrorCode.LEDGER_MISCONFIGURED
            : ErrorCode.LEDGER_UNAVAILABLE;
        throw new AppError(status, code, err.message, id);
      }

      if (err instanceof LedgerUnavailableError) {
        throw err;
      }

      throw err;
    }
  }

  private async getSafeById(id: string): Promise<SafeCertificate> {
    const row = await this.prisma.certificate.findUnique({
      where: { id },
      select: SAFE_CERTIFICATE_SELECT,
    });
    if (!row) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Certificate not found');
    }
    return { ...row, displayCode: formatDisplayCode(row.verificationCode) };
  }

  private isUniqueTarget(err: unknown, field: string): boolean {
    const e = err as { code?: string; meta?: { target?: string[] | string } };
    if (e?.code !== 'P2002') return false;
    const target = e.meta?.target;
    if (Array.isArray(target)) return target.includes(field);
    if (typeof target === 'string') return target.includes(field);
    return false;
  }

  private isPartialDuplicateError(err: unknown): boolean {
    const e = err as { code?: string; message?: string; meta?: { target?: unknown } };
    if (e?.code === 'P2002') {
      const msg = `${String(e.meta?.target || '')} ${e.message || ''}`;
      if (msg.includes('one_open_cert_per_student_degree')) return true;
      if (!msg.includes('verificationCode') && !msg.includes('replacesId') && !msg.includes('pdfHash')) {
        return true;
      }
    }
    return typeof e?.message === 'string' && e.message.includes('one_open_cert_per_student_degree');
  }
}
