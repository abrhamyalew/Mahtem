'use client';

import { DragEvent, FormEvent, useState } from 'react';
import { ApiErrorResponse, VerificationResult } from '@cert-verify/shared';
import { VerdictCard } from '../../components/VerdictCard';

const MAX_PDF_BYTES = 5 * 1024 * 1024;

function getCodeFormatHint(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!cleaned) return null;
  if (/[^\x00-\x7F]/.test(raw)) {
    return 'Contains non-ASCII characters; only English letters and digits are allowed.';
  }
  if (cleaned.length !== 10) {
    return `${cleaned.length}/10 characters entered (spaces and hyphens are ignored).`;
  }
  return '10 characters ready to verify.';
}

export default function VerifyPage() {
  const [code, setCode] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  const codeHint = getCodeFormatHint(code);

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

  function handleSelectFile(picked: File | null) {
    setError(null);
    if (!picked) {
      setFile(null);
      return;
    }
    if (picked.size > MAX_PDF_BYTES) {
      setError('Selected file exceeds the 5 MB PDF limit.');
      setFile(null);
      return;
    }
    setFile(picked);
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    handleSelectFile(dropped);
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

  const faqs = [
    {
      q: 'Where do I find the verification code on a certificate?',
      a: 'Look at the bottom-left box labeled VERIFICATION CODE (for example 7K4M 9QXD 2C) or scan the QR code on the bottom-right of the University of Gondar certificate PDF.',
    },
    {
      q: 'When should I use Code verification vs. PDF upload?',
      a: 'Code or QR verification checks the official registry record and live revocation status, making it ideal for printed or scanned certificates. PDF upload checks the exact bytes of the original downloaded PDF; re-saving or compressing a PDF changes its byte fingerprint.',
    },
    {
      q: 'Is personal student data stored on the public blockchain?',
      a: 'No. Only anonymous cryptographic fingerprints (keccak256 of the code and salted SHA256 hashes) are written to Ethereum Sepolia. Student details are shown only to someone holding a valid code or original PDF.',
    },
  ];

  return (
    <div>
      <div className="no-print">
        <h1 className="hero-title">Verify Academic Certificate</h1>
        <p className="muted" style={{ maxWidth: 640, marginBottom: 32 }}>
          Check the authenticity and live revocation status of a University of Gondar certificate against its on-chain fingerprint.
        </p>

        {error && <div className="alert-error">{error}</div>}

        <div className="grid-2">
          <form className="card card-interactive card-enter" onSubmit={handleCodeSubmit}>
            <h2 style={{ marginTop: 0, fontSize: 18, fontWeight: 600 }}>Verify by Code</h2>
            <p className="muted" style={{ fontSize: 13, marginBottom: 20 }}>
              Best for printed copies, scans, or when you have the 10-character code.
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
              {codeHint && (
                <span className="muted" style={{ fontSize: 12 }}>
                  {codeHint}
                </span>
              )}
            </div>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Checking blockchain...' : 'Verify Code'}
            </button>
          </form>

          <form className="card card-interactive card-enter" onSubmit={handlePdfSubmit}>
            <h2 style={{ marginTop: 0, fontSize: 18, fontWeight: 600 }}>Verify by PDF File</h2>
            <p className="muted" style={{ fontSize: 13, marginBottom: 20 }}>
              Checks exact file bytes of the original registrar PDF (max 5 MB).
            </p>
            <div className="field">
              <label htmlFor="verify-pdf">Certificate PDF</label>
              <label
                htmlFor="verify-pdf"
                className={`dropzone${dragging ? ' dropzone-active' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
              >
                <input
                  id="verify-pdf"
                  type="file"
                  accept="application/pdf,.pdf"
                  style={{ display: 'none' }}
                  onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
                />
                {file ? (
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 14 }}>{file.name}</div>
                    <div className="muted mono-text" style={{ fontSize: 12 }}>
                      {(file.size / 1024).toFixed(1)} KB
                    </div>
                  </div>
                ) : (
                  <div className="muted" style={{ fontSize: 13 }}>
                    Drop original PDF here or click to browse
                  </div>
                )}
              </label>
            </div>
            <button type="submit" className="btn-primary" disabled={loading || !file}>
              {loading ? 'Checking blockchain...' : 'Verify PDF'}
            </button>
          </form>
        </div>
      </div>

      {result && <VerdictCard result={result} />}

      <section className="no-print" style={{ marginTop: 40 }}>
        <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>How Verification Works</h2>
        {faqs.map((item, idx) => {
          const isOpen = openFaq === idx;
          return (
            <div className="accordion-item" key={item.q}>
              <button
                type="button"
                className="accordion-btn"
                aria-expanded={isOpen}
                onClick={() => setOpenFaq(isOpen ? null : idx)}
              >
                <span>{item.q}</span>
                <span className="mono-text" style={{ fontSize: 16 }}>
                  {isOpen ? '-' : '+'}
                </span>
              </button>
              <div className="accordion-panel" data-open={isOpen ? 'true' : 'false'}>
                <div className="accordion-inner">
                  <p className="muted" style={{ marginTop: 0, marginBottom: 14, fontSize: 14 }}>
                    {item.a}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
