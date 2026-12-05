'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  AnalyticsRange,
  AnalyticsSummaryResponse,
  ApiErrorResponse,
  AuditLogPageResponse,
  Verdict,
} from '@cert-verify/shared';

const VERDICT_COLORS: Record<string, { stroke: string; badge: string }> = {
  [Verdict.VERIFIED]: { stroke: '#346538', badge: 'badge badge-green' },
  [Verdict.REVOKED]: { stroke: '#9F2F2D', badge: 'badge badge-red' },
  [Verdict.FILE_CHANGED]: { stroke: '#C95A58', badge: 'badge badge-red' },
  [Verdict.RECORD_ALTERED]: { stroke: '#6E1E1C', badge: 'badge badge-red' },
  [Verdict.NOT_FOUND]: { stroke: '#1F6C9F', badge: 'badge badge-blue' },
  [Verdict.UNREADABLE]: { stroke: '#956400', badge: 'badge badge-yellow' },
};

function verdictColor(verdict: string) {
  return VERDICT_COLORS[verdict] ?? { stroke: '#787774', badge: 'badge badge-blue' };
}

function csvCell(val: string | number | boolean | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  return `"${s.replace(/"/g, '""')}"`;
}

export default function AnalyticsPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [summary, setSummary] = useState<AnalyticsSummaryResponse | null>(null);
  const [audit, setAudit] = useState<AuditLogPageResponse | null>(null);
  const [verdictFilter, setVerdictFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [hoverDayIdx, setHoverDayIdx] = useState<number | null>(null);
  const [hoverVerdict, setHoverVerdict] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const limit = 20;

  const fetchSummary = useCallback(
    async (authToken: string, r: AnalyticsRange) => {
      const res = await fetch(`/api/analytics/summary?range=${r}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 401) {
        sessionStorage.removeItem('cert_verify_token');
        router.push('/login');
        return;
      }
      if (!res.ok) {
        const err = (await res.json()) as ApiErrorResponse;
        throw new Error(`${err.errorCode}: ${err.message}`);
      }
      setSummary((await res.json()) as AnalyticsSummaryResponse);
    },
    [router],
  );

  const fetchAudit = useCallback(
    async (authToken: string, v: string, m: string, off: number) => {
      const qs = new URLSearchParams({
        limit: String(limit),
        offset: String(off),
      });
      if (v) qs.set('verdict', v);
      if (m) qs.set('method', m);
      const res = await fetch(`/api/analytics/audit-logs?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 401) {
        sessionStorage.removeItem('cert_verify_token');
        router.push('/login');
        return;
      }
      if (!res.ok) {
        const err = (await res.json()) as ApiErrorResponse;
        throw new Error(`${err.errorCode}: ${err.message}`);
      }
      setAudit((await res.json()) as AuditLogPageResponse);
    },
    [router],
  );

  const loadAll = useCallback(
    async (authToken: string, r: AnalyticsRange, v: string, m: string, off: number) => {
      setLoading(true);
      setError(null);
      try {
        await Promise.all([fetchSummary(authToken, r), fetchAudit(authToken, v, m, off)]);
      } catch (err) {
        setError((err as Error).message || 'Unable to load analytics.');
      } finally {
        setLoading(false);
      }
    },
    [fetchSummary, fetchAudit],
  );

  useEffect(() => {
    const t = sessionStorage.getItem('cert_verify_token');
    if (!t) {
      router.push('/login');
      return;
    }
    setToken(t);
    void loadAll(t, '30d', '', '', 0);
  }, [loadAll, router]);

  function handleRangeChange(nextRange: AnalyticsRange) {
    setRange(nextRange);
    setHoverDayIdx(null);
    if (token) void fetchSummary(token, nextRange);
  }

  function handleFilterChange(nextVerdict: string, nextMethod: string) {
    setVerdictFilter(nextVerdict);
    setMethodFilter(nextMethod);
    setOffset(0);
    if (token) void fetchAudit(token, nextVerdict, nextMethod, 0);
  }

  function handlePage(nextOffset: number) {
    setOffset(nextOffset);
    if (token) void fetchAudit(token, verdictFilter, methodFilter, nextOffset);
  }

  function exportCsv() {
    if (!audit) return;
    const header = [
      'Timestamp (UTC)',
      'Method',
      'Verdict',
      'Integrity OK',
      'Latency (ms)',
      'Certificate Code',
      'Graduate Name',
      'Student ID',
      'Block Number',
    ];
    const lines = [
      header.map(csvCell).join(','),
      ...audit.items.map((row) =>
        [
          row.createdAt,
          row.method,
          row.verdict,
          row.integrityOk === null ? 'N/A' : String(row.integrityOk),
          row.latencyMs,
          row.certificate?.displayCode ?? '',
          row.certificate?.graduateName ?? '',
          row.certificate?.studentId ?? '',
          row.certificate?.blockNumber ?? '',
        ]
          .map(csvCell)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `uog-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const series = summary?.dailySeries ?? [];
  const maxDaily = Math.max(1, ...series.map((d) => Math.max(d.verifications, d.issued)));
  const activeDay =
    hoverDayIdx !== null && series[hoverDayIdx]
      ? series[hoverDayIdx]
      : series.length > 0
        ? series[series.length - 1]
        : null;

  const totalVerdicts = (summary?.verdicts ?? []).reduce((sum, v) => sum + v.count, 0);
  const donutRadius = 54;
  const donutCirc = 2 * Math.PI * donutRadius;

  let donutAcc = 0;
  const donutSlices = (summary?.verdicts ?? []).map((v) => {
    const frac = totalVerdicts > 0 ? v.count / totalVerdicts : 0;
    const len = frac * donutCirc;
    const dashOffset = -donutAcc;
    donutAcc += len;
    return { ...v, frac, len, dashOffset, color: verdictColor(v.verdict).stroke };
  });

  const focusedSlice = hoverVerdict
    ? donutSlices.find((s) => s.verdict === hoverVerdict)
    : verdictFilter
      ? donutSlices.find((s) => s.verdict === verdictFilter)
      : null;

  const maxMethod = Math.max(1, ...(summary?.methods ?? []).map((m) => m.count));
  const maxDept = Math.max(1, ...(summary?.departments ?? []).map((d) => d.count));

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
          gap: 16,
          marginBottom: 28,
        }}
      >
        <div>
          <h1 className="hero-title">Audit &amp; Analytics</h1>
          <p className="muted" style={{ margin: 0 }}>
            Off-chain verification telemetry, integrity alerts, and issuance trends for registrars.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="segmented" role="group" aria-label="Time range">
            {(['7d', '30d', '90d', 'all'] as AnalyticsRange[]).map((r) => (
              <button
                key={r}
                type="button"
                className="seg-btn"
                data-active={range === r ? 'true' : 'false'}
                onClick={() => handleRangeChange(r)}
              >
                {r === 'all' ? 'All' : r.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => token && void loadAll(token, range, verdictFilter, methodFilter, offset)}
          >
            Refresh
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={exportCsv}
            disabled={!audit || audit.items.length === 0}
          >
            Export CSV
          </button>
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}
      {loading && !summary && <div className="card">Loading registry telemetry...</div>}

      {summary && (
        <>
          {/* 4 KPI Summary Cards */}
          <div className="kpi-grid">
            <div className="card card-interactive card-enter" style={{ padding: 20 }}>
              <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Active Certificates
              </div>
              <div className="kpi-value">{summary.kpis.activeCount}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {summary.kpis.totalCertificates} total ({summary.kpis.anchoringCount} anchoring, {summary.kpis.failedCount} failed)
              </div>
            </div>

            <div className="card card-interactive card-enter" style={{ padding: 20 }}>
              <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Total Verifications
              </div>
              <div className="kpi-value">{summary.kpis.totalVerifications}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                p50 {summary.kpis.p50LatencyMs} ms · p95 {summary.kpis.p95LatencyMs} ms
              </div>
            </div>

            <div className="card card-interactive card-enter" style={{ padding: 20 }}>
              <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Revocations &amp; Reissues
              </div>
              <div className="kpi-value">{summary.kpis.revokedCount}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {summary.kpis.reissuedCount} reissued replacements
              </div>
            </div>

            <div className="card card-interactive card-enter" style={{ padding: 20 }}>
              <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Integrity Alerts
              </div>
              <div className="kpi-value">{summary.kpis.integrityAlerts}</div>
              <div>
                <span className={summary.kpis.integrityAlerts > 0 ? 'badge badge-red' : 'badge badge-green'}>
                  {summary.kpis.integrityAlerts > 0 ? 'Attention Needed' : 'All Clear'}
                </span>
              </div>
            </div>
          </div>

          {/* Interactive Charts Row */}
          <div className="grid-2" style={{ marginBottom: 24 }}>
            {/* Daily Activity SVG Bar Chart */}
            <section className="card card-interactive card-enter">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Daily Activity</h2>
                <div className="muted mono-text" style={{ fontSize: 12 }}>
                  {activeDay
                    ? `${activeDay.date}: ${activeDay.verifications} checks, ${activeDay.issued} issued${activeDay.alerts > 0 ? `, ${activeDay.alerts} alerts` : ''}`
                    : 'No activity'}
                </div>
              </div>

              <div style={{ marginTop: 16 }}>
                <svg
                  viewBox="0 0 460 180"
                  style={{ width: '100%', height: 180, display: 'block' }}
                  role="img"
                  aria-label="Daily certificate issuances and verifications chart"
                >
                  <line x1="8" y1="20" x2="452" y2="20" stroke="#EAEAEA" strokeWidth="1" />
                  <line x1="8" y1="85" x2="452" y2="85" stroke="#EAEAEA" strokeWidth="1" />
                  <line x1="8" y1="150" x2="452" y2="150" stroke="#D4D3CE" strokeWidth="1" />

                  {series.map((pt, idx) => {
                    const slotW = 440 / Math.max(1, series.length);
                    const x0 = 10 + idx * slotW;
                    const barW = Math.max(3, Math.min(14, slotW * 0.36));
                    const verH = (pt.verifications / maxDaily) * 124;
                    const issH = (pt.issued / maxDaily) * 124;
                    const isHovered = hoverDayIdx === idx;
                    return (
                      <g
                        key={pt.date}
                        onMouseEnter={() => setHoverDayIdx(idx)}
                        onMouseLeave={() => setHoverDayIdx(null)}
                        style={{ cursor: 'pointer' }}
                      >
                        <rect
                          x={x0}
                          y={16}
                          width={slotW}
                          height={140}
                          fill={isHovered ? 'rgba(17,17,17,0.03)' : 'transparent'}
                          rx="3"
                        />
                        <rect
                          x={x0 + slotW * 0.14}
                          y={150 - verH}
                          width={barW}
                          height={Math.max(pt.verifications > 0 ? 3 : 0, verH)}
                          fill="#1F6C9F"
                          opacity={isHovered ? 0.95 : 0.72}
                          rx="2"
                        />
                        <rect
                          x={x0 + slotW * 0.14 + barW + 2}
                          y={150 - issH}
                          width={barW}
                          height={Math.max(pt.issued > 0 ? 3 : 0, issH)}
                          fill="#346538"
                          opacity={isHovered ? 0.95 : 0.78}
                          rx="2"
                        />
                        {pt.alerts > 0 && (
                          <circle cx={x0 + slotW * 0.5} cy={14} r="3.5" fill="#9F2F2D" />
                        )}
                      </g>
                    );
                  })}

                  {series.length > 0 && (
                    <>
                      <text x="10" y="170" fontSize="10" fill="#787774">
                        {series[0].date}
                      </text>
                      <text x="450" y="170" fontSize="10" fill="#787774" textAnchor="end">
                        {series[series.length - 1].date}
                      </text>
                    </>
                  )}
                </svg>

                <div style={{ display: 'flex', gap: 16, fontSize: 12, marginTop: 8 }} className="muted">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: '#1F6C9F', display: 'inline-block' }} />
                    Verifications
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: '#346538', display: 'inline-block' }} />
                    Issued
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 9999, background: '#9F2F2D', display: 'inline-block' }} />
                    Integrity Alert
                  </span>
                </div>
              </div>
            </section>

            {/* Interactive Verdict Donut + Click-to-Filter */}
            <section className="card card-interactive card-enter">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Verdict Distribution</h2>
                <span className="muted" style={{ fontSize: 12 }}>
                  Click a verdict to filter logs
                </span>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '140px 1fr',
                  gap: 20,
                  alignItems: 'center',
                  marginTop: 16,
                }}
              >
                <svg viewBox="0 0 140 140" style={{ width: 140, height: 140 }} role="img" aria-label="Verdict distribution ring chart">
                  <circle cx="70" cy="70" r={donutRadius} fill="none" stroke="#EAEAEA" strokeWidth="14" />
                  {donutSlices.map((s) => (
                    <circle
                      key={s.verdict}
                      cx="70"
                      cy="70"
                      r={donutRadius}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={hoverVerdict === s.verdict || verdictFilter === s.verdict ? 17 : 14}
                      strokeDasharray={`${s.len} ${donutCirc}`}
                      strokeDashoffset={s.dashOffset}
                      transform="rotate(-90 70 70)"
                      style={{ cursor: 'pointer', transition: 'stroke-width 150ms ease' }}
                      onMouseEnter={() => setHoverVerdict(s.verdict)}
                      onMouseLeave={() => setHoverVerdict(null)}
                      onClick={() =>
                        handleFilterChange(verdictFilter === s.verdict ? '' : s.verdict, methodFilter)
                      }
                    />
                  ))}
                  <text x="70" y="67" textAnchor="middle" fontSize="22" fontWeight="600" fill="#111111">
                    {focusedSlice ? focusedSlice.count : totalVerdicts}
                  </text>
                  <text x="70" y="84" textAnchor="middle" fontSize="10" fill="#787774">
                    {focusedSlice ? `${Math.round(focusedSlice.frac * 100)}%` : 'Total Checks'}
                  </text>
                </svg>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {donutSlices.length === 0 && (
                    <div className="muted" style={{ fontSize: 13 }}>
                      No verification checks recorded in this range.
                    </div>
                  )}
                  {donutSlices.map((s) => (
                    <button
                      key={s.verdict}
                      type="button"
                      className="legend-row"
                      data-selected={verdictFilter === s.verdict ? 'true' : 'false'}
                      onMouseEnter={() => setHoverVerdict(s.verdict)}
                      onMouseLeave={() => setHoverVerdict(null)}
                      onClick={() =>
                        handleFilterChange(verdictFilter === s.verdict ? '' : s.verdict, methodFilter)
                      }
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ width: 9, height: 9, borderRadius: 9999, background: s.color, display: 'inline-block' }} />
                        <span>{s.verdict}</span>
                      </span>
                      <span className="mono-text muted">
                        {s.count} ({Math.round(s.frac * 100)}%)
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>

          {/* Methods, Revocation Reasons, and Departments */}
          <div className="grid-2" style={{ marginBottom: 24 }}>
            <section className="card card-enter">
              <h2 style={{ marginTop: 0, fontSize: 17, fontWeight: 600 }}>Verification Channels</h2>
              <p className="muted" style={{ fontSize: 12, marginTop: 4, marginBottom: 16 }}>
                Click a channel to filter the audit trail.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {(['CODE', 'LINK', 'PDF'] as const).map((m) => {
                  const found = summary.methods.find((x) => x.method === m);
                  const count = found?.count ?? 0;
                  const pct = Math.round((count / maxMethod) * 100);
                  return (
                    <button
                      key={m}
                      type="button"
                      className="legend-row"
                      data-selected={methodFilter === m ? 'true' : 'false'}
                      style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}
                      onClick={() => handleFilterChange(verdictFilter, methodFilter === m ? '' : m)}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                        <span style={{ fontWeight: 500 }}>
                          {m === 'CODE' ? 'Manual Code' : m === 'LINK' ? 'QR / Direct Link' : 'PDF Upload'}
                        </span>
                        <span className="mono-text muted">{count}</span>
                      </div>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${pct}%`, background: '#1F6C9F' }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="card card-enter">
              <h2 style={{ marginTop: 0, fontSize: 17, fontWeight: 600 }}>Departments &amp; Revocation Reasons</h2>
              <div style={{ marginTop: 14 }}>
                <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
                  Top Issued Departments
                </div>
                {summary.departments.length === 0 ? (
                  <div className="muted" style={{ fontSize: 13 }}>No certificates in range.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {summary.departments.map((d) => (
                      <div key={d.department}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                          <span>{d.department}</span>
                          <span className="mono-text muted">{d.count}</span>
                        </div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{ width: `${Math.round((d.count / maxDept) * 100)}%`, background: '#346538' }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: 18, marginBottom: 8 }}>
                  Revocation Reasons
                </div>
                {summary.revokeReasons.length === 0 ? (
                  <div className="muted" style={{ fontSize: 13 }}>No revocations in range.</div>
                ) : (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {summary.revokeReasons.map((r) => (
                      <span key={r.reason} className="badge badge-red">
                        {r.reason}: {r.count}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}

      {/* Filterable Verification Audit Trail */}
      <section className="card card-enter">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Verification Audit Trail</h2>
            <div className="muted" style={{ fontSize: 12 }}>
              {audit ? `${audit.total} matching verification events` : 'Loading...'}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              aria-label="Filter by verdict"
              value={verdictFilter}
              onChange={(e) => handleFilterChange(e.target.value, methodFilter)}
              style={{ padding: '7px 10px', border: '1px solid #EAEAEA', borderRadius: 5, background: '#F9F9F8' }}
            >
              <option value="">All Verdicts</option>
              <option value={Verdict.VERIFIED}>VERIFIED</option>
              <option value={Verdict.REVOKED}>REVOKED</option>
              <option value={Verdict.FILE_CHANGED}>FILE CHANGED</option>
              <option value={Verdict.NOT_FOUND}>NOT FOUND</option>
              <option value={Verdict.UNREADABLE}>UNREADABLE</option>
              <option value={Verdict.RECORD_ALTERED}>RECORD ALTERED</option>
            </select>

            <select
              aria-label="Filter by method"
              value={methodFilter}
              onChange={(e) => handleFilterChange(verdictFilter, e.target.value)}
              style={{ padding: '7px 10px', border: '1px solid #EAEAEA', borderRadius: 5, background: '#F9F9F8' }}
            >
              <option value="">All Channels</option>
              <option value="CODE">Manual Code</option>
              <option value="LINK">QR / Direct Link</option>
              <option value="PDF">PDF Upload</option>
            </select>

            {(verdictFilter || methodFilter) && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleFilterChange('', '')}
              >
                Clear Filters
              </button>
            )}
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Time (UTC)</th>
                <th>Channel</th>
                <th>Verdict</th>
                <th>Integrity</th>
                <th>Latency</th>
                <th>Certificate</th>
              </tr>
            </thead>
            <tbody>
              {(!audit || audit.items.length === 0) && (
                <tr>
                  <td colSpan={6} className="muted">
                    No verification events match the active filters.
                  </td>
                </tr>
              )}
              {audit?.items.map((item) => (
                <tr key={item.id}>
                  <td className="mono-text muted" style={{ fontSize: 12 }}>
                    {item.createdAt.replace('T', ' ').slice(0, 19)}
                  </td>
                  <td>
                    <span className="badge badge-blue">{item.method}</span>
                  </td>
                  <td>
                    <span className={verdictColor(item.verdict).badge}>{item.verdict}</span>
                  </td>
                  <td className="mono-text" style={{ fontSize: 12 }}>
                    {item.integrityOk === true
                      ? 'Pass'
                      : item.integrityOk === false
                        ? 'Fail'
                        : 'N/A'}
                  </td>
                  <td className="mono-text muted" style={{ fontSize: 12 }}>
                    {item.latencyMs} ms
                  </td>
                  <td>
                    {item.certificate ? (
                      <div>
                        <Link
                          href={`/verify/${item.certificate.verificationCode}`}
                          className="mono-text"
                          style={{ textDecoration: 'underline', fontWeight: 500 }}
                        >
                          {item.certificate.displayCode}
                        </Link>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {item.certificate.graduateName}
                          {item.certificate.chainId === 11155111 && item.certificate.blockNumber !== null && (
                            <>
                              {' · '}
                              <a
                                href={`https://sepolia.etherscan.io/block/${item.certificate.blockNumber}`}
                                target="_blank"
                                rel="noreferrer"
                                style={{ textDecoration: 'underline' }}
                              >
                                Block #{item.certificate.blockNumber}
                              </a>
                            </>
                          )}
                        </div>
                      </div>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>
                        No matching record
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {audit && audit.total > limit && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              Showing {offset + 1} to {Math.min(offset + limit, audit.total)} of {audit.total}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={offset === 0}
                onClick={() => handlePage(Math.max(0, offset - limit))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={offset + limit >= audit.total}
                onClick={() => handlePage(offset + limit)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
