// Aggregated registry telemetry and safe paginated audit logs for registrars.
import { HttpStatus, Injectable } from '@nestjs/common';
import { formatDisplayCode } from '@cert-verify/core';
import {
  AnalyticsDailyPoint,
  AnalyticsRange,
  AnalyticsSummaryResponse,
  AuditLogPageResponse,
  ErrorCode,
  Verdict,
} from '@cert-verify/shared';
import { CertStatus, Prisma, VerifyMethod } from '@prisma/client';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.service';

const RANGE_DAYS: Record<Exclude<AnalyticsRange, 'all'>, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

function percentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(pct * sorted.length) - 1));
  return sorted[idx];
}

function utcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(rawRange?: string): Promise<AnalyticsSummaryResponse> {
    const range = this.parseRange(rawRange);
    const now = new Date();
    const since =
      range === 'all'
        ? undefined
        : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (RANGE_DAYS[range] - 1)));

    const certWhere: Prisma.CertificateWhereInput = since ? { createdAt: { gte: since } } : {};
    const logWhere: Prisma.VerificationLogWhereInput = since ? { createdAt: { gte: since } } : {};

    const [
      statusGroups,
      reissuedCount,
      departmentGroups,
      revokeGroups,
      verdictGroups,
      methodGroups,
      integrityAlerts,
      certTimestamps,
      logRows,
    ] = await Promise.all([
      this.prisma.certificate.groupBy({
        by: ['status'],
        where: certWhere,
        _count: { _all: true },
      }),
      this.prisma.certificate.count({
        where: { ...certWhere, replacesId: { not: null } },
      }),
      this.prisma.certificate.groupBy({
        by: ['department'],
        where: certWhere,
        _count: { _all: true },
        orderBy: { _count: { department: 'desc' } },
        take: 6,
      }),
      this.prisma.certificate.groupBy({
        by: ['revokeReason'],
        where: { ...certWhere, status: CertStatus.REVOKED, revokeReason: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.verificationLog.groupBy({
        by: ['verdict'],
        where: logWhere,
        _count: { _all: true },
      }),
      this.prisma.verificationLog.groupBy({
        by: ['method'],
        where: logWhere,
        _count: { _all: true },
      }),
      this.prisma.verificationLog.count({
        where: {
          ...logWhere,
          OR: [{ verdict: Verdict.RECORD_ALTERED }, { integrityOk: false }],
        },
      }),
      this.prisma.certificate.findMany({
        where: certWhere,
        select: { createdAt: true },
      }),
      this.prisma.verificationLog.findMany({
        where: logWhere,
        select: { createdAt: true, latencyMs: true, verdict: true, integrityOk: true },
      }),
    ]);

    const byStatus = new Map<CertStatus, number>();
    let totalCertificates = 0;
    for (const g of statusGroups) {
      byStatus.set(g.status, g._count._all);
      totalCertificates += g._count._all;
    }

    const latencies = logRows.map((l) => l.latencyMs).sort((a, b) => a - b);

    const dayBuckets = new Map<string, AnalyticsDailyPoint>();
    const seedDays = range === 'all' ? 14 : RANGE_DAYS[range];
    for (let i = seedDays - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
      const key = utcDayKey(d);
      dayBuckets.set(key, { date: key, issued: 0, verifications: 0, alerts: 0 });
    }

    const ensureBucket = (key: string): AnalyticsDailyPoint => {
      let bucket = dayBuckets.get(key);
      if (!bucket) {
        bucket = { date: key, issued: 0, verifications: 0, alerts: 0 };
        dayBuckets.set(key, bucket);
      }
      return bucket;
    };

    for (const c of certTimestamps) {
      ensureBucket(utcDayKey(c.createdAt)).issued += 1;
    }

    for (const l of logRows) {
      const b = ensureBucket(utcDayKey(l.createdAt));
      b.verifications += 1;
      if (l.verdict === Verdict.RECORD_ALTERED || l.integrityOk === false) {
        b.alerts += 1;
      }
    }

    const dailySeries = Array.from(dayBuckets.values()).sort((a, b) => a.date.localeCompare(b.date));

    return {
      range,
      kpis: {
        totalCertificates,
        activeCount: byStatus.get(CertStatus.ACTIVE) ?? 0,
        revokedCount: byStatus.get(CertStatus.REVOKED) ?? 0,
        failedCount: byStatus.get(CertStatus.FAILED) ?? 0,
        anchoringCount: byStatus.get(CertStatus.ANCHORING) ?? 0,
        reissuedCount,
        totalVerifications: logRows.length,
        integrityAlerts,
        p50LatencyMs: percentile(latencies, 0.5),
        p95LatencyMs: percentile(latencies, 0.95),
      },
      verdicts: verdictGroups
        .map((v) => ({ verdict: v.verdict, count: v._count._all }))
        .sort((a, b) => b.count - a.count),
      methods: methodGroups
        .map((m) => ({ method: m.method, count: m._count._all }))
        .sort((a, b) => b.count - a.count),
      revokeReasons: revokeGroups
        .map((r) => ({ reason: r.revokeReason ?? 'OTHER', count: r._count._all }))
        .sort((a, b) => b.count - a.count),
      departments: departmentGroups.map((d) => ({
        department: d.department,
        count: d._count._all,
      })),
      dailySeries,
    };
  }

  async getAuditLogs(params: {
    verdict?: string;
    method?: string;
    limit?: number;
    offset?: number;
  }): Promise<AuditLogPageResponse> {
    const limit = Math.min(100, Math.max(1, Number.isFinite(params.limit) ? Number(params.limit) : 50));
    const offset = Math.max(0, Number.isFinite(params.offset) ? Number(params.offset) : 0);

    const where: Prisma.VerificationLogWhereInput = {};
    if (params.verdict?.trim()) {
      where.verdict = params.verdict.trim();
    }
    if (params.method?.trim()) {
      const m = params.method.trim().toUpperCase();
      if (m !== VerifyMethod.CODE && m !== VerifyMethod.LINK && m !== VerifyMethod.PDF) {
        throw new AppError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, `Invalid method filter: ${params.method}`);
      }
      where.method = m as VerifyMethod;
    }

    const [total, rows] = await Promise.all([
      this.prisma.verificationLog.count({ where }),
      this.prisma.verificationLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
        select: {
          id: true,
          createdAt: true,
          method: true,
          verdict: true,
          integrityOk: true,
          latencyMs: true,
          certificate: {
            select: {
              id: true,
              verificationCode: true,
              graduateName: true,
              studentId: true,
              status: true,
              blockNumber: true,
              chainId: true,
            },
          },
        },
      }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        method: row.method,
        verdict: row.verdict,
        integrityOk: row.integrityOk,
        latencyMs: row.latencyMs,
        certificate: row.certificate
          ? {
              id: row.certificate.id,
              verificationCode: row.certificate.verificationCode,
              displayCode: this.safeDisplayCode(row.certificate.verificationCode),
              graduateName: row.certificate.graduateName,
              studentId: row.certificate.studentId,
              status: row.certificate.status,
              blockNumber: row.certificate.blockNumber,
              chainId: row.certificate.chainId,
            }
          : null,
      })),
      total,
      limit,
      offset,
    };
  }

  private safeDisplayCode(code: string): string {
    try {
      return formatDisplayCode(code);
    } catch {
      return code;
    }
  }

  private parseRange(raw?: string): AnalyticsRange {
    const val = (raw?.trim() || '30d') as AnalyticsRange;
    if (val === '7d' || val === '30d' || val === '90d' || val === 'all') {
      return val;
    }
    throw new AppError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, `Invalid range: ${raw}`);
  }
}
