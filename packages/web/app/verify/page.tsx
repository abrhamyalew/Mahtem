'use client';

import { FormEvent, useState } from 'react';
import { ApiErrorResponse, VerificationResult } from '@cert-verify/shared';
import { VerdictCard } from '../../components/VerdictCard';

export default function VerifyPage() {
  const [code, setCode] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);

  async function handleCodeSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/verify/code/${encodeURIComponent(code.trim())}`);
      const data = await res.json();
      if (!res.ok) {
        const err = data as ApiErrorResponse;
        setError(`${err.errorCode}: ${err.message}`);
      } else {
        setResult(data as VerificationResult);
      }
    } catch {
      setError('Unable to reach verification service.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePdfSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) {
      setError('Select a PDF certificate file first.');
      return;
    }
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/verify/pdf', {
        method: 'POST',
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        const err = data as ApiErrorResponse;
        setError(`${err.errorCode}: ${err.message}`);
      } else {
        setResult(data as VerificationResult);
      }
    } catch {
      setError('Unable to upload PDF for verification.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="hero-title">Verify Academic Certificate</h1>
      <p className="muted" style={{ maxWidth: 620, marginBottom: 32 }}>
        Check the authenticity and revocation status of a University of Gondar certificate against its on-chain fingerprint.
      </p>

      {error && <div className="alert-error">{error}</div>}

      <div className="grid-2">
        <form className="card" onSubmit={handleCodeSubmit}>
          <h2 style={{ marginTop: 0, fontSize: 18, fontWeight: 600 }}>Verify by Code</h2>
          <p className="muted" style={{ fontSize: 13, marginBottom: 20 }}>
            Enter the 10-character verification code printed on the certificate.
          </p>
          <div className="field">
            <label htmlFor="verify-code">Verification Code</label>
            <input
              id="verify-code"
              className="mono"
              placeholder="7K4M 9QXD 2C"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'Checking...' : 'Verify Code'}
          </button>
        </form>

        <form className="card" onSubmit={handlePdfSubmit}>
          <h2 style={{ marginTop: 0, fontSize: 18, fontWeight: 600 }}>Verify by PDF File</h2>
          <p className="muted" style={{ fontSize: 13, marginBottom: 20 }}>
            Upload the original issued PDF to confirm its bytes match the on-chain hash.
          </p>
          <div className="field">
            <label htmlFor="verify-pdf">Certificate PDF</label>
            <input
              id="verify-pdf"
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              required
            />
          </div>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'Checking...' : 'Verify PDF'}
          </button>
        </form>
      </div>

      {result && <VerdictCard result={result} />}
    </div>
  );
}
