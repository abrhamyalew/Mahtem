// Background and startup reconciler aligning ANCHORING and ACTIVE DB rows with on-chain state.
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { hashesEqual } from '@cert-verify/core';
import { CertStatus } from '@prisma/client';
import { AppConfig } from '../config/config';
import { LedgerGateway } from '../ledger/ledger.gateway';
import { PrismaService } from '../prisma/prisma.service';

export interface ReconcileThresholds {
  now?: Date;
  anchoringGraceMs?: number;
  unknownTxFailMs?: number;
  pendingTxFailMs?: number;
}

@Injectable()
export class ReconcilerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReconcilerService.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LedgerGateway,
    private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (process.env.JEST_WORKER_ID !== undefined) {
      return;
    }
    void this.reconcileOnce().catch((err) => {
      this.logger.warn(`Initial reconciler pass failed: ${(err as Error).message}`);
    });
    this.timer = setInterval(() => {
      void this.reconcileOnce().catch((err) => {
        this.logger.warn(`Scheduled reconciler pass failed: ${(err as Error).message}`);
      });
    }, 30_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async reconcileOnce(thresholds?: ReconcileThresholds): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const now = thresholds?.now ?? new Date();
      const anchoringGraceMs = thresholds?.anchoringGraceMs ?? 2 * 60_000;
      const unknownTxFailMs = thresholds?.unknownTxFailMs ?? 10 * 60_000;
      const pendingTxFailMs = thresholds?.pendingTxFailMs ?? 15 * 60_000;

      const anchoringCutoff = new Date(now.getTime() - anchoringGraceMs);
      const anchoringRows = await this.prisma.certificate.findMany({
        where: {
          status: CertStatus.ANCHORING,
          chainId: this.config.chainId,
          updatedAt: { lte: anchoringCutoff },
        },
        take: 100,
      });

      for (const row of anchoringRows) {
        try {
          await this.reconcileAnchoringRow(row, now, unknownTxFailMs, pendingTxFailMs);
        } catch (err) {
          this.logger.warn(`Failed reconciling ANCHORING row ${row.id}: ${(err as Error).message}`);
        }
      }

      const activeRows = await this.prisma.certificate.findMany({
        where: {
          status: CertStatus.ACTIVE,
          chainId: this.config.chainId,
        },
        select: { id: true, certIdHash: true },
        take: 200,
      });

      for (const row of activeRows) {
        try {
          const chain = await this.gateway.get(row.certIdHash);
          if (chain?.isRevoked) {
            await this.prisma.certificate.updateMany({
              where: { id: row.id, status: CertStatus.ACTIVE },
              data: {
                status: CertStatus.REVOKED,
                revokedAt: new Date(chain.revokedAt * 1000),
              },
            });
          }
        } catch (err) {
          this.logger.warn(`Failed checking ACTIVE row ${row.id}: ${(err as Error).message}`);
        }
      }
    } finally {
      this.isRunning = false;
    }
  }

  private async reconcileAnchoringRow(
    row: {
      id: string;
      certIdHash: string;
      dataHash: string;
      pdfHash: string;
      txHash: string | null;
      updatedAt: Date;
    },
    now: Date,
    unknownTxFailMs: number,
    pendingTxFailMs: number,
  ): Promise<void> {
    const chain = await this.gateway.get(row.certIdHash);
    if (chain) {
      const hashesOk =
        hashesEqual(row.dataHash, chain.dataHash) && hashesEqual(row.pdfHash, chain.pdfHash);
      if (hashesOk) {
        const receipt = row.txHash
          ? await this.gateway.getTransactionReceipt(row.txHash).catch(() => null)
          : null;
        const nextStatus = chain.isRevoked ? CertStatus.REVOKED : CertStatus.ACTIVE;
        await this.prisma.certificate.updateMany({
          where: { id: row.id, status: CertStatus.ANCHORING },
          data: {
            status: nextStatus,
            issuedAt: new Date(chain.issuedAt * 1000),
            ...(receipt ? { blockNumber: receipt.blockNumber, blockHash: receipt.blockHash } : {}),
            ...(chain.isRevoked ? { revokedAt: new Date(chain.revokedAt * 1000) } : {}),
          },
        });
      } else {
        this.logger.error(`Alert: on-chain hash mismatch for ANCHORING certificate ${row.id}`);
        await this.prisma.certificate.updateMany({
          where: { id: row.id, status: CertStatus.ANCHORING },
          data: { status: CertStatus.FAILED, failureReason: 'ONCHAIN_HASH_MISMATCH' },
        });
      }
      return;
    }

    const ageMs = now.getTime() - row.updatedAt.getTime();
    if (!row.txHash) {
      if (ageMs >= unknownTxFailMs) {
        await this.prisma.certificate.updateMany({
          where: { id: row.id, status: CertStatus.ANCHORING },
          data: { status: CertStatus.FAILED, failureReason: 'SEND_NOT_RECORDED' },
        });
      }
      return;
    }

    const receipt = await this.gateway.getTransactionReceipt(row.txHash);
    if (receipt) {
      if (receipt.status === 0) {
        await this.prisma.certificate.updateMany({
          where: { id: row.id, status: CertStatus.ANCHORING },
          data: { status: CertStatus.FAILED, failureReason: 'TX_REVERTED' },
        });
      } else {
        this.logger.error(`Alert: tx ${row.txHash} mined status 1 but cert missing on chain`);
      }
      return;
    }

    const tx = await this.gateway.getTransaction(row.txHash);
    if (!tx && ageMs >= unknownTxFailMs) {
      await this.prisma.certificate.updateMany({
        where: { id: row.id, status: CertStatus.ANCHORING },
        data: { status: CertStatus.FAILED, failureReason: 'TX_DROPPED' },
      });
    } else if (tx && ageMs >= pendingTxFailMs) {
      await this.prisma.certificate.updateMany({
        where: { id: row.id, status: CertStatus.ANCHORING },
        data: { status: CertStatus.FAILED, failureReason: 'STUCK_PENDING_TX' },
      });
    }
  }
}
