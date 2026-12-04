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

export default function RegistrarPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [rows, setRows] = useState<CertificateRow[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [reissueFromId, setReissueFromId] = useState<string | null>(null);
  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState<RevokeReasonCode>(RevokeReasonCode.DATA_ERROR);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async (authToken: string) => {
    const res = await fetch('/api/certificates', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.status === 401) {
      sessionStorage.removeItem('cert_verify_token');
      router.push('/login');
      return;
    }
    if (res.ok) {
      setRows((await res.json()) as CertificateRow[]);
    }
  }, [router]);

  useEffect(() => {
    const t = sessionStorage.getItem('cert_verify_token');
    if (!t) {
      router.push('/login');
      return;
    }
    setToken(t);
    void loadList(t);
  }, [loadList, router]);

  async function handleIssueOrReissue(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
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
      if (!res.ok) {
        const err = data as ApiErrorResponse;
        setError(`${err.errorCode}: ${err.message}`);
      } else {
        const issued = data as { verificationCode: string; status: string };
        setNotice(
          `${reissueFromId ? 'Reissued' : 'Issued'} certificate ${issued.verificationCode} (${issued.status}).`,
        );
        setForm(EMPTY_FORM);
        setReissueFromId(null);
      }
      await loadList(token);
    } catch {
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

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="hero-title">Registrar Workspace</h1>
          <p className="muted" style={{ marginBottom: 28 }}>
            Issue, anchor, revoke, reissue, and download official certificates.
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
          className="card"
          style={{ marginBottom: 16, padding: '12px 16px', background: '#EDF3EC', color: '#346538' }}
        >
          {notice}
        </div>
      )}

      <form className="card" style={{ marginBottom: 28 }} onSubmit={handleIssueOrReissue}>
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
          {loading ? 'Submitting...' : reissueFromId ? 'Confirm Reissue' : 'Issue and Anchor'}
        </button>
      </form>

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Issued Certificates</h2>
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
              {rows.map((row) => (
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
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
