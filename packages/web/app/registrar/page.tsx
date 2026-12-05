'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiErrorResponse, CertStatus, RevokeReasonCode } from '@cert-verify/shared';

interface CertificateRow {
  id: string;
  verificationCode: string;
  displayCode: string;
  studentId: string;
  graduateName: string;
  degreeTitle: string;
  department: string;
  classification: string;
  graduationDate: string;
  status: CertStatus;
  txHash: string | null;
  blockNumber: number | null;
  blockHash: string | null;
  chainId: number;
  failureReason: string | null;
  revokeReason: string | null;
  replacesId: string | null;
}

const EMPTY_FORM = {
  studentId: '',
  graduateName: '',
  degreeTitle: '',
  department: '',
  classification: '',
  graduationDate: '',
};

type TrackerPhase = 'idle' | 'broadcasting' | 'active' | 'anchoring' | 'failed';

function statusBadge(status: CertStatus): string {
  switch (status) {
    case CertStatus.ACTIVE:
      return 'badge badge-green';
    case CertStatus.REVOKED:
    case CertStatus.FAILED:
      return 'badge badge-red';
    case CertStatus.ANCHORING:
    default:
      return 'badge badge-yellow';
  }
}

function validateFormClient(form: typeof EMPTY_FORM): string | null {
  const fields: Array<[string, string]> = [
    ['Student ID', form.studentId],
    ['Graduate Name', form.graduateName],
    ['Degree Title', form.degreeTitle],
    ['Department', form.department],
    ['Classification', form.classification],
  ];
  for (const [label, val] of fields) {
    const trimmed = val.trim();
    if (!trimmed) return `${label} must not be empty.`;
    // WinAnsi standard PDF fonts only support Latin-1 / Windows-1252 characters.
    for (const ch of trimmed) {
      if (ch.charCodeAt(0) > 0xff) {
        return `${label} contains characters unsupported by MVP Latin PDF font (${ch}).`;
      }
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.graduationDate.trim())) {
    return 'Graduation Date must match YYYY-MM-DD.';
  }
  return null;
}

function explorerTxLink(chainId: number, txHash: string | null): string | null {
  if (chainId === 11155111 && txHash) return `https://sepolia.etherscan.io/tx/${txHash}`;
  return null;
}

function explorerBlockLink(chainId: number, blockNumber: number | null): string | null {
  if (chainId === 11155111 && blockNumber !== null) {
    return `https://sepolia.etherscan.io/block/${blockNumber}`;
  }
  return null;
}

export default function RegistrarPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [rows, setRows] = useState<CertificateRow[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [reissueFromId, setReissueFromId] = useState<string | null>(null);
  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState<RevokeReasonCode>(RevokeReasonCode.DATA_ERROR);
  const [loading, setLoading] = useState(false);
  const [trackerPhase, setTrackerPhase] = useState<TrackerPhase>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [shareRow, setShareRow] = useState<CertificateRow | null>(null);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(
    async (authToken: string): Promise<CertificateRow[]> => {
      const res = await fetch('/api/certificates', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 401) {
        sessionStorage.removeItem('cert_verify_token');
        router.push('/login');
        return [];
      }
      if (res.ok) {
        const list = (await res.json()) as CertificateRow[];
        setRows(list);
        return list;
      }
      return [];
    },
    [router],
  );

  useEffect(() => {
    const t = sessionStorage.getItem('cert_verify_token');
    if (!t) {
      router.push('/login');
      return;
    }
    setToken(t);
    void loadList(t);
  }, [loadList, router]);

  useEffect(() => {
    if (trackerPhase !== 'broadcasting') return;
    setElapsedSec(0);
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [trackerPhase]);

  // Poll every 5s while any certificate is still ANCHORING.
  const hasAnchoring = rows.some((r) => r.status === CertStatus.ANCHORING);
  useEffect(() => {
    if (!token || !hasAnchoring) return;
    const id = setInterval(() => {
      void loadList(token);
    }, 5000);
    return () => clearInterval(id);
  }, [token, hasAnchoring, loadList]);

  useEffect(() => {
    if (!token || !shareRow) {
      setQrSvg(null);
      return;
    }
    let active = true;
    fetch(`/api/certificates/${shareRow.id}/qr`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok || !active) return;
        setQrSvg(await res.text());
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [token, shareRow]);

  function copyText(key: string, text: string) {
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    });
  }

  async function handleIssueOrReissue(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    const clientErr = validateFormClient(form);
    if (clientErr) {
      setError(clientErr);
      return;
    }

    setError(null);
    setNotice(null);
    setLoading(true);
    setTrackerPhase('broadcasting');
    try {
      const endpoint = reissueFromId
        ? `/api/certificates/${reissueFromId}/reissue`
        : '/api/certificates';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      const updatedList = await loadList(token);
      if (!res.ok) {
        const err = data as ApiErrorResponse;
        setTrackerPhase('failed');
        setError(`${err.errorCode}: ${err.message}`);
      } else {
        const issued = data as { certificateId: string; verificationCode: string; status: CertStatus };
        setTrackerPhase(issued.status === CertStatus.ACTIVE ? 'active' : 'anchoring');
        setNotice(
          `${reissueFromId ? 'Reissued' : 'Issued'} certificate ${issued.verificationCode} (${issued.status}).`,
        );
        setForm(EMPTY_FORM);
        setReissueFromId(null);
        const match = updatedList.find((r) => r.id === issued.certificateId);
        if (match && match.status === CertStatus.ACTIVE) {
          setShareRow(match);
        }
      }
    } catch {
      setTrackerPhase('failed');
      setError('Request failed while communicating with API.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDownload(row: CertificateRow) {
    if (!token) return;
    setError(null);
    const res = await fetch(`/api/certificates/${row.id}/pdf`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const err = (await res.json()) as ApiErrorResponse;
      setError(`${err.errorCode}: ${err.message}`);
      return;
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0) {
      setError('Downloaded PDF payload was empty.');
      return;
    }
    const blob = new Blob([arrayBuf], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `certificate-${row.verificationCode}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function handleDownloadQrSvg() {
    if (!qrSvg || !shareRow) return;
    const blob = new Blob([qrSvg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qr-${shareRow.verificationCode}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function handleRevoke(id: string) {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/certificates/${id}/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reasonCode: revokeReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        const err = data as ApiErrorResponse;
        setError(`${err.errorCode}: ${err.message}`);
      } else {
        setNotice('Certificate permanently revoked on chain.');
        setRevokeTargetId(null);
        await loadList(token);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleRetryAnchor(id: string) {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/certificates/${id}/retry-anchor`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        const err = data as ApiErrorResponse;
        setError(`${err.errorCode}: ${err.message}`);
      } else {
        setNotice('Anchor retry completed.');
      }
      await loadList(token);
    } finally {
      setLoading(false);
    }
  }

  const replacedOldIds = new Set(rows.map((r) => r.replacesId).filter(Boolean));
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const shareVerifyUrl = shareRow ? `${origin}/verify/${shareRow.verificationCode}` : '';

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="hero-title">Registrar Workspace</h1>
          <p className="muted" style={{ marginBottom: 28 }}>
            Issue, anchor, revoke, reissue, and share official University of Gondar certificates.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            sessionStorage.removeItem('cert_verify_token');
            router.push('/login');
          }}
        >
          Sign Out
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}
      {notice && (
        <div
          className="card card-enter"
          style={{ marginBottom: 16, padding: '12px 16px', background: '#EDF3EC', color: '#346538' }}
        >
          {notice}
        </div>
      )}

      {shareRow && (
        <section className="card card-enter" style={{ marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div>
              <span className="badge badge-green">Ready to Share</span>
              <h2 className="serif-heading" style={{ marginTop: 8 }}>
                Graduate Share Kit: {shareRow.graduateName}
              </h2>
            </div>
            <button type="button" className="btn-secondary" onClick={() => setShareRow(null)}>
              Close
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 20, alignItems: 'center' }}>
            <div>
              <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Verification Code
              </div>
              <div className="mono-text" style={{ fontSize: 18, fontWeight: 600, margin: '4px 0 10px' }}>
                {shareRow.displayCode}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => copyText('code', shareRow.displayCode)}
                >
                  {copiedKey === 'code' ? 'Copied Code' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => copyText('link', shareVerifyUrl)}
                >
                  {copiedKey === 'link' ? 'Copied Link' : 'Copy Verify Link'}
                </button>
                <a
                  href={`/verify/${shareRow.verificationCode}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary"
                >
                  Open Verify Page
                </a>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleDownload(shareRow)}
                >
                  Download Official PDF
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() =>
                    copyText(
                      'handoff',
                      `University of Gondar Certificate Verification\nGraduate: ${shareRow.graduateName}\nDegree: ${shareRow.degreeTitle}\nVerification Code: ${shareRow.displayCode}\nVerify Link: ${shareVerifyUrl}`,
                    )
                  }
                >
                  {copiedKey === 'handoff' ? 'Copied Handoff Note' : 'Copy Graduate Message'}
                </button>
              </div>

              <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                Send this verification code only to the verified graduate.
                {explorerTxLink(shareRow.chainId, shareRow.txHash) && (
                  <>
                    {' '}
                    <a
                      href={explorerTxLink(shareRow.chainId, shareRow.txHash)!}
                      target="_blank"
                      rel="noreferrer"
                      style={{ textDecoration: 'underline' }}
                    >
                      View tx on Sepolia Etherscan
                    </a>
                    {explorerBlockLink(shareRow.chainId, shareRow.blockNumber) && (
                      <>
                        {' · '}
                        <a
                          href={explorerBlockLink(shareRow.chainId, shareRow.blockNumber)!}
                          target="_blank"
                          rel="noreferrer"
                          style={{ textDecoration: 'underline' }}
                        >
                          Block #{shareRow.blockNumber}
                        </a>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            <div style={{ justifySelf: 'center', textAlign: 'center' }}>
              <div
                style={{
                  width: 164,
                  height: 164,
                  padding: 8,
                  border: '1px solid #EAEAEA',
                  borderRadius: 8,
                  background: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {qrSvg ? (
                  <div
                    style={{ width: 146, height: 146 }}
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>Loading QR...</span>
                )}
              </div>
              {qrSvg && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ marginTop: 8 }}
                  onClick={handleDownloadQrSvg}
                >
                  Download QR (SVG)
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      <form className="card card-enter" style={{ marginBottom: 28 }} onSubmit={handleIssueOrReissue}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
            {reissueFromId ? 'Reissue Revoked Certificate' : 'Issue Certificate'}
          </h2>
          {reissueFromId && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setReissueFromId(null);
                setForm(EMPTY_FORM);
              }}
            >
              Cancel Reissue
            </button>
          )}
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="studentId">Student ID</label>
            <input
              id="studentId"
              placeholder="UGR/0001/15"
              value={form.studentId}
              onChange={(e) => setForm({ ...form, studentId: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="graduateName">Graduate Name (Latin script)</label>
            <input
              id="graduateName"
              placeholder="Hanna Bekele"
              value={form.graduateName}
              onChange={(e) => setForm({ ...form, graduateName: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="degreeTitle">Degree Title</label>
            <input
              id="degreeTitle"
              placeholder="Bachelor of Science in Information Technology"
              value={form.degreeTitle}
              onChange={(e) => setForm({ ...form, degreeTitle: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="department">Department</label>
            <input
              id="department"
              placeholder="Information Technology"
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="classification">Classification</label>
            <input
              id="classification"
              placeholder="Distinction"
              value={form.classification}
              onChange={(e) => setForm({ ...form, classification: e.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="graduationDate">Graduation Date (YYYY-MM-DD)</label>
            <input
              id="graduationDate"
              className="mono"
              placeholder="2027-07-15"
              value={form.graduationDate}
              onChange={(e) => setForm({ ...form, graduationDate: e.target.value })}
              required
            />
          </div>
        </div>

        <button type="submit" className="btn-primary" disabled={loading}>
          {loading ? `Anchoring (${elapsedSec}s)...` : reissueFromId ? 'Confirm Reissue' : 'Issue and Anchor'}
        </button>

        {trackerPhase !== 'idle' && (
          <div className="stepper card-enter" style={{ marginTop: 18 }}>
            <div className="step-box" data-state="done">
              1. Validate Fields
            </div>
            <div className="step-box" data-state="done">
              2. Build &amp; Hash PDF
            </div>
            <div
              className="step-box"
              data-state={
                trackerPhase === 'broadcasting'
                  ? 'active'
                  : trackerPhase === 'failed'
                    ? 'error'
                    : 'done'
              }
            >
              3. Confirm on Sepolia {trackerPhase === 'broadcasting' ? `(${elapsedSec}s)` : ''}
            </div>
            <div
              className="step-box"
              data-state={
                trackerPhase === 'active'
                  ? 'done'
                  : trackerPhase === 'failed'
                    ? 'error'
                    : trackerPhase === 'anchoring'
                      ? 'active'
                      : undefined
              }
            >
              4. {trackerPhase === 'active' ? 'Anchored' : trackerPhase === 'anchoring' ? 'Pending Reconcile' : trackerPhase === 'failed' ? 'Failed' : 'Waiting'}
            </div>
          </div>
        )}
      </form>

      <section className="card card-enter">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Issued Certificates</h2>
            {hasAnchoring && (
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                Auto-refreshing pending anchoring records every 5 seconds...
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => token && void loadList(token)}
          >
            Refresh
          </button>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Graduate</th>
                <th>Degree</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No certificates issued yet.
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const txLink = explorerTxLink(row.chainId, row.txHash);
                const blkLink = explorerBlockLink(row.chainId, row.blockNumber);
                return (
                  <tr key={row.id}>
                    <td className="mono-text">{row.displayCode}</td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{row.graduateName}</div>
                      <div className="muted mono-text" style={{ fontSize: 12 }}>
                        {row.studentId}
                      </div>
                    </td>
                    <td>
                      <div>{row.degreeTitle}</div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {row.graduationDate}
                      </div>
                      {(txLink || blkLink) && (
                        <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                          {blkLink && (
                            <a href={blkLink} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                              Block #{row.blockNumber}
                            </a>
                          )}
                          {blkLink && txLink && ' · '}
                          {txLink && (
                            <a href={txLink} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                              Sepolia Tx
                            </a>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={statusBadge(row.status)}>{row.status}</span>
                      {row.failureReason && (
                        <div className="muted mono-text" style={{ fontSize: 11, marginTop: 4 }}>
                          {row.failureReason}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {row.status === CertStatus.ACTIVE && (
                          <>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => void handleDownload(row)}
                            >
                              PDF
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => setShareRow(row)}
                            >
                              Share Kit
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => setRevokeTargetId(row.id)}
                            >
                              Revoke
                            </button>
                          </>
                        )}
                        {row.status === CertStatus.REVOKED && !replacedOldIds.has(row.id) && (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => {
                              setReissueFromId(row.id);
                              setForm({
                                studentId: row.studentId,
                                graduateName: row.graduateName,
                                degreeTitle: row.degreeTitle,
                                department: row.department,
                                classification: row.classification,
                                graduationDate: row.graduationDate,
                              });
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                          >
                            Reissue
                          </button>
                        )}
                        {row.status === CertStatus.FAILED && (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => void handleRetryAnchor(row.id)}
                          >
                            Retry Anchor
                          </button>
                        )}
                      </div>

                      {revokeTargetId === row.id && (
                        <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                          <select
                            value={revokeReason}
                            onChange={(e) => setRevokeReason(e.target.value as RevokeReasonCode)}
                            style={{ padding: '6px 8px', border: '1px solid #EAEAEA', borderRadius: 4 }}
                          >
                            <option value={RevokeReasonCode.DATA_ERROR}>DATA_ERROR</option>
                            <option value={RevokeReasonCode.FRAUD}>FRAUD</option>
                            <option value={RevokeReasonCode.GRADUATE_REQUEST}>GRADUATE_REQUEST</option>
                            <option value={RevokeReasonCode.OTHER}>OTHER</option>
                          </select>
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() => void handleRevoke(row.id)}
                            disabled={loading}
                          >
                            Confirm Revoke
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => setRevokeTargetId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
