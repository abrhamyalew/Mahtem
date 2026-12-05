// Shared analytics and audit log DTO types used by API and web.

export type AnalyticsRange = '7d' | '30d' | '90d' | 'all';

export interface AnalyticsKpis {
  totalCertificates: number;
  activeCount: number;
  revokedCount: number;
  failedCount: number;
  anchoringCount: number;
  reissuedCount: number;
  totalVerifications: number;
  integrityAlerts: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
}

export interface AnalyticsDailyPoint {
  date: string;
  issued: number;
  verifications: number;
  alerts: number;
}

export interface AnalyticsSummaryResponse {
  range: AnalyticsRange;
  kpis: AnalyticsKpis;
  verdicts: Array<{ verdict: string; count: number }>;
  methods: Array<{ method: string; count: number }>;
  revokeReasons: Array<{ reason: string; count: number }>;
  departments: Array<{ department: string; count: number }>;
  dailySeries: AnalyticsDailyPoint[];
}

export interface AuditLogCertificateSummary {
  id: string;
  verificationCode: string;
  displayCode: string;
  graduateName: string;
  studentId: string;
  status: string;
  blockNumber: number | null;
  chainId: number;
}

export interface AuditLogEntry {
  id: string;
  createdAt: string;
  method: string;
  verdict: string;
  integrityOk: boolean | null;
  latencyMs: number;
  certificate: AuditLogCertificateSummary | null;
}

export interface AuditLogPageResponse {
  items: AuditLogEntry[];
  total: number;
  limit: number;
  offset: number;
}
