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
import {
  CertificateFields,
  Verdict,
  VerificationChainInfo,
  VerificationChecks,
  VerificationResult,
} from '@cert-verify/shared';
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
            checks: {
              dataFingerprintMatch: null,
              pdfByteMatch: null,
              checkedUploadedPdf: false,
              liveChainStatus: 'NOT_ANCHORED',
            },
            message:
              'This code does not match the 10-character format or failed its built-in typo check. No blockchain lookup was needed.',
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
          checks: {
            dataFingerprintMatch: null,
            pdfByteMatch: false,
            checkedUploadedPdf: true,
            liveChainStatus: 'NOT_ANCHORED',
          },
          message:
            'This PDF does not match any original certificate issued by the University of Gondar. Re-saving, scanning, or compressing a PDF changes its exact file fingerprint.',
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
    const checkedUploadedPdf = Boolean(uploadedPdfHash);

    if (!chain) {
      return {
        result: {
          verdict: Verdict.NOT_FOUND,
          checks: {
            dataFingerprintMatch: null,
            pdfByteMatch: checkedUploadedPdf ? false : null,
            checkedUploadedPdf,
            liveChainStatus: 'NOT_ANCHORED',
          },
          message:
            'No issued certificate exists on the blockchain for this identifier. Check lookalike characters (0/O, 1/I) or upload the original PDF.',
        },
        integrityOk: null,
      };
    }

    const chainInfo = this.toChainInfo(certId, row, chain);
    const liveChainStatus = chain.isRevoked ? 'REVOKED' : 'ACTIVE';

    if (!row) {
      const checks: VerificationChecks = {
        dataFingerprintMatch: false,
        pdfByteMatch: false,
        checkedUploadedPdf,
        liveChainStatus,
      };
      if (chain.isRevoked) {
        return {
          result: {
            verdict: Verdict.REVOKED,
            checks,
            chain: chainInfo,
            message:
              'This certificate has been permanently revoked on the blockchain, and its off-chain record is unavailable.',
          },
          integrityOk: null,
        };
      }
      return {
        result: {
          verdict: Verdict.RECORD_ALTERED,
          checks,
          chain: chainInfo,
          message:
            'An on-chain record exists, but the registry database record is missing. Graduate details are withheld for safety.',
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
    const checks: VerificationChecks = {
      dataFingerprintMatch: dataMatch,
      pdfByteMatch: pdfMatch,
      checkedUploadedPdf,
      liveChainStatus,
    };

    if (chain.isRevoked) {
      return {
        result: {
          verdict: Verdict.REVOKED,
          ...(integrityOk ? { details: fields } : {}),
          checks,
          chain: chainInfo,
          message: integrityOk
            ? 'This certificate was originally issued by the University of Gondar, then permanently revoked by the registrar. Do not accept it as an active credential.'
            : 'This certificate has been permanently revoked on the blockchain, and its off-chain record failed integrity checks.',
        },
        integrityOk,
      };
    }

    if (!integrityOk) {
      return {
        result: {
          verdict: Verdict.RECORD_ALTERED,
          checks,
          chain: chainInfo,
          message:
            'The registry database record no longer matches the digital fingerprint sealed on the blockchain. Graduate details are withheld.',
        },
        integrityOk: false,
      };
    }

    return {
      result: {
        verdict: Verdict.VERIFIED,
        details: fields,
        checks,
        chain: chainInfo,
        message:
          'This certificate matches the official University of Gondar record and has not been altered or revoked. Confirm the printed details match below.',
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
    const isSepolia = this.config.chainId === 11155111;
    const networkName = isSepolia
      ? 'Ethereum Sepolia Testnet'
      : this.config.chainId === 31337
        ? 'Local Hardhat Node'
        : `EVM Chain ${this.config.chainId}`;

    const blockNumber = row?.blockNumber ?? undefined;
    const confirmations =
      blockNumber !== undefined && chain.latestBlock != null
        ? Math.max(1, chain.latestBlock - blockNumber + 1)
        : undefined;

    return {
      certId,
      issuedAt: new Date(chain.issuedAt * 1000).toISOString(),
      ...(chain.isRevoked ? { revokedAt: new Date(chain.revokedAt * 1000).toISOString() } : {}),
      ...(row?.txHash ? { txHash: row.txHash } : {}),
      ...(row?.revokeTxHash ? { revokeTxHash: row.revokeTxHash } : {}),
      issuerAddress: chain.issuer,
      ...(blockNumber !== undefined ? { blockNumber } : {}),
      ...(row?.blockHash ? { blockHash: row.blockHash } : {}),
      ...(confirmations !== undefined ? { confirmations } : {}),
      networkName,
      ...(isSepolia && row?.txHash
        ? { explorerTxUrl: `https://sepolia.etherscan.io/tx/${row.txHash}` }
        : {}),
      ...(isSepolia && blockNumber !== undefined
        ? { explorerBlockUrl: `https://sepolia.etherscan.io/block/${blockNumber}` }
        : {}),
      ...(isSepolia
        ? { explorerContractUrl: `https://sepolia.etherscan.io/address/${this.config.contractAddress}` }
        : {}),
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
