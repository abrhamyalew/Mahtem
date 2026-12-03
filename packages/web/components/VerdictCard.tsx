'use client';

import { Verdict, VerificationResult } from '@cert-verify/shared';

function badgeClass(verdict: Verdict): string {
  switch (verdict) {
    case Verdict.VERIFIED:
      return 'badge badge-green';
    case Verdict.REVOKED:
    case Verdict.RECORD_ALTERED:
    case Verdict.FILE_CHANGED:
      return 'badge badge-red';
    case Verdict.UNREADABLE:
      return 'badge badge-yellow';
    case Verdict.NOT_FOUND:
    default:
      return 'badge badge-blue';
  }
}

export function VerdictCard({ result }: { result: VerificationResult }) {
  return (
    <section className="card" style={{ marginTop: 24 }} aria-live="polite">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span className={badgeClass(result.verdict)}>{result.verdict}</span>
        {result.chain && (
          <span className="muted mono-text" style={{ fontSize: 12 }}>
            Chain {result.chain.chainId}
          </span>
        )}
      </div>

      <p style={{ marginTop: 16, marginBottom: 0, fontSize: 15 }}>{result.message}</p>

      {result.details && (
        <div
          style={{
            marginTop: 20,
            paddingTop: 20,
            borderTop: '1px solid #EAEAEA',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 16,
          }}
        >
          <div>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Graduate Name
            </div>
            <div style={{ fontWeight: 600 }}>{result.details.graduateName}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Student ID
            </div>
            <div className="mono-text">{result.details.studentId}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Degree Awarded
            </div>
            <div>{result.details.degreeTitle}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Department
            </div>
            <div>{result.details.department}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Classification
            </div>
            <div>{result.details.classification}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Graduation Date
            </div>
            <div className="mono-text">{result.details.graduationDate}</div>
          </div>
        </div>
      )}

      {result.chain && (
        <div
          style={{
            marginTop: 20,
            paddingTop: 16,
            borderTop: '1px solid #EAEAEA',
            fontSize: 12,
          }}
        >
          <div className="muted" style={{ marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Ledger Proof
          </div>
          <div className="mono-text muted">certId: {result.chain.certId}</div>
          <div className="mono-text muted">contract: {result.chain.contractAddress}</div>
          <div className="mono-text muted">issuedAt: {result.chain.issuedAt}</div>
          {result.chain.revokedAt && (
            <div className="mono-text muted">revokedAt: {result.chain.revokedAt}</div>
          )}
          {result.chain.txHash && <div className="mono-text muted">txHash: {result.chain.txHash}</div>}
        </div>
      )}
    </section>
  );
}
