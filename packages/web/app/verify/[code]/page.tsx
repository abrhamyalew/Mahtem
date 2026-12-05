'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiErrorResponse, VerificationResult } from '@cert-verify/shared';
import { VerdictCard } from '../../../components/VerdictCard';

function formatDisplay(raw: string): string {
  const clean = decodeURIComponent(raw).toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (clean.length === 10) {
    return `${clean.slice(0, 4)} ${clean.slice(4, 8)} ${clean.slice(8, 10)}`;
  }
  return decodeURIComponent(raw);
}

export default function VerifyCodeLinkPage() {
  const params = useParams<{ code: string }>();
  const code = params?.code || '';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);

  useEffect(() => {
    if (!code) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/verify/code/${encodeURIComponent(code)}?source=link`)
      .then(async (res) => {
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          const err = data as ApiErrorResponse;
          setError(`${err.errorCode}: ${err.message}`);
        } else {
          setResult(data as VerificationResult);
        }
      })
      .catch(() => {
        if (active) setError('Unable to reach verification service.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [code]);

  return (
    <div>
      <div className="no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
        <h1 className="hero-title">Certificate Verification</h1>
        <Link href="/verify" className="btn-secondary">
          Verify another or PDF
        </Link>
      </div>
      <p className="muted mono-text no-print">Code: {formatDisplay(code)}</p>

      {loading && (
        <div className="card card-enter">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 500 }}>
            <span
              className="pulse-dot"
              style={{ width: 8, height: 8, borderRadius: 9999, background: '#956400', display: 'inline-block' }}
            />
            <span>Verifying against University of Gondar registry and Ethereum Sepolia...</span>
          </div>
          <div className="stepper">
            <div className="step-box" data-state="done">1. Code Checksum</div>
            <div className="step-box" data-state="active">2. Registry Lookup</div>
            <div className="step-box" data-state="active">3. Live Chain Proof</div>
          </div>
        </div>
      )}
      {error && <div className="alert-error">{error}</div>}
      {result && <VerdictCard result={result} />}
    </div>
  );
}
