'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiErrorResponse, VerificationResult } from '@cert-verify/shared';
import { VerdictCard } from '../../../components/VerdictCard';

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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
        <h1 className="hero-title">Certificate Verification</h1>
        <Link href="/verify" className="btn-secondary">
          Verify another
        </Link>
      </div>
      <p className="muted mono-text">Code: {decodeURIComponent(code)}</p>

      {loading && <div className="card">Checking registry and blockchain...</div>}
      {error && <div className="alert-error">{error}</div>}
      {result && <VerdictCard result={result} />}
    </div>
  );
}
