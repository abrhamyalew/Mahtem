'use client';

import { useState } from 'react';
import { Verdict, VerificationResult } from '@cert-verify/shared';

interface VerdictMeta {
  badgeClass: string;
  headline: string;
  icon: 'check' | 'slash' | 'alert' | 'doc' | 'search' | 'caution';
}

function getMeta(verdict: Verdict): VerdictMeta {
  switch (verdict) {
    case Verdict.VERIFIED:
      return {
        badgeClass: 'badge badge-green badge-pop',
        headline: 'Authentic and Active Certificate',
        icon: 'check',
      };
    case Verdict.REVOKED:
      return {
        badgeClass: 'badge badge-red badge-pop',
        headline: 'Certificate Permanently Revoked',
        icon: 'slash',
      };
    case Verdict.RECORD_ALTERED:
      return {
        badgeClass: 'badge badge-red badge-pop',
        headline: 'Integrity Check Failed',
        icon: 'alert',
      };
    case Verdict.FILE_CHANGED:
      return {
        badgeClass: 'badge badge-red badge-pop',
        headline: 'PDF Does Not Match Official Copy',
        icon: 'doc',
      };
    case Verdict.UNREADABLE:
      return {
        badgeClass: 'badge badge-yellow badge-pop',
        headline: 'Verification Code Format Invalid',
        icon: 'caution',
      };
    case Verdict.NOT_FOUND:
    default:
      return {
        badgeClass: 'badge badge-blue badge-pop',
        headline: 'No Certificate Found',
        icon: 'search',
      };
  }
}

function StatusIcon({ kind }: { kind: VerdictMeta['icon'] }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (kind) {
    case 'check':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 12.5l2.5 2.5 4.5-5" />
        </svg>
      );
    case 'slash':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M5.6 5.6l12.8 12.8" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...common}>
          <path d="M12 3l9 16H3l9-16z" />
          <path d="M12 9v4" />
          <path d="M12 16.5h.01" />
        </svg>
      );
    case 'doc':
      return (
        <svg {...common}>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5" />
          <path d="M12 12v3" />
          <path d="M12 18h.01" />
        </svg>
      );
    case 'caution':
      return (
        <svg {...common}>
          <rect x="4" y="6" width="16" height="12" rx="2" strokeDasharray="3 2" />
          <path d="M12 10v3" />
          <path d="M12 15.5h.01" />
        </svg>
      );
    case 'search':
    default:
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
      );
  }
}

function PillarIcon({ state }: { state: 'pass' | 'fail' | 'neutral' }) {
  const color = state === 'pass' ? '#346538' : state === 'fail' ? '#9F2F2D' : '#787774';
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      {state === 'pass' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 12.5l2.5 2.5 4.5-5" />
        </>
      )}
      {state === 'fail' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M9 9l6 6M15 9l-6 6" />
        </>
      )}
      {state === 'neutral' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M8 12h8" />
        </>
      )}
    </svg>
  );
}

function shortHash(val?: string): string {
  if (!val || val.length < 18) return val || 'Unavailable';
  return `${val.slice(0, 10)}...${val.slice(-8)}`;
}

export function VerdictCard({ result }: { result: VerificationResult }) {
  const [proofOpen, setProofOpen] = useState(false);
  const meta = getMeta(result.verdict);
  const checks = result.checks;

  const issuedState: 'pass' | 'fail' | 'neutral' =
    checks?.liveChainStatus === 'ACTIVE' || checks?.liveChainStatus === 'REVOKED'
      ? 'pass'
      : result.verdict === Verdict.UNREADABLE || result.verdict === Verdict.FILE_CHANGED
        ? 'neutral'
        : 'fail';

  const integrityState: 'pass' | 'fail' | 'neutral' =
    checks?.dataFingerprintMatch === true && checks?.pdfByteMatch === true
      ? 'pass'
      : checks?.dataFingerprintMatch === false || checks?.pdfByteMatch === false
        ? 'fail'
        : 'neutral';

  const activeState: 'pass' | 'fail' | 'neutral' =
    checks?.liveChainStatus === 'ACTIVE'
      ? 'pass'
      : checks?.liveChainStatus === 'REVOKED'
        ? 'fail'
        : 'neutral';

  const canPrint = result.verdict === Verdict.VERIFIED || result.verdict === Verdict.REVOKED;

  return (
    <section className="card card-interactive card-enter" style={{ marginTop: 24 }} aria-live="polite">
      <div className="print-only" style={{ marginBottom: 16, paddingBottom: 12, borderBottom: '1px solid #EAEAEA' }}>
        <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#787774' }}>
          University of Gondar Certificate Verification Receipt
        </div>
        <div className="mono-text muted" style={{ fontSize: 11 }}>
          Checked: {new Date().toISOString()}
        </div>
      </div>

      {/* Layer 1: Semantic shape pill, editorial headline, plain-language summary */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span className={meta.badgeClass}>
          <StatusIcon kind={meta.icon} />
          <span>{result.verdict}</span>
        </span>
        {canPrint && (
          <button
            type="button"
            className="btn-secondary no-print"
            onClick={() => window.print()}
          >
            Print Proof Summary
          </button>
        )}
      </div>

      <h2 className="serif-heading" style={{ marginTop: 14 }}>
        {meta.headline}
      </h2>
      <p style={{ marginTop: 8, marginBottom: 0, fontSize: 15 }}>{result.message}</p>

      {/* Layer 2A: 3-Pillar Trust Breakdown */}
      {checks && (
        <div className="check-strip">
          <div className="check-item">
            <PillarIcon state={issuedState} />
            <div>
              <div style={{ fontWeight: 600 }}>Issued on Blockchain</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {issuedState === 'pass'
                  ? 'Anchored by UoG'
                  : issuedState === 'neutral'
                    ? result.verdict === Verdict.FILE_CHANGED
                      ? 'Not queried (use code)'
                      : 'Not queried'
                    : 'No record found'}
              </div>
            </div>
          </div>

          <div className="check-item">
            <PillarIcon state={integrityState} />
            <div>
              <div style={{ fontWeight: 600 }}>
                {checks.checkedUploadedPdf ? 'PDF Byte Match' : 'Digital Fingerprint'}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {integrityState === 'pass'
                  ? checks.checkedUploadedPdf
                    ? 'Exact PDF bytes match'
                    : 'Record hashes match'
                  : integrityState === 'fail'
                    ? 'Fingerprint mismatch'
                    : 'Not applicable'}
              </div>
            </div>
          </div>

          <div className="check-item">
            <PillarIcon state={activeState} />
            <div>
              <div style={{ fontWeight: 600 }}>Active Status</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {activeState === 'pass'
                  ? 'Not revoked'
                  : activeState === 'fail'
                    ? 'Permanently revoked'
                    : 'Unconfirmed'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Layer 2B: Graduate Details (muted label if REVOKED; hidden if RECORD ALTERED) */}
      {result.details && (
        <div style={{ marginTop: 20, paddingTop: 20, borderTop: '1px solid #EAEAEA' }}>
          {result.verdict === Verdict.REVOKED && (
            <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 12 }}>
              Revoked Record Reference (Historical Only)
            </div>
          )}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 16,
              opacity: result.verdict === Verdict.REVOKED ? 0.72 : 1,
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
        </div>
      )}

      {/* Layer 2C: Plain-language next steps for non-verified failure states */}
      {(result.verdict === Verdict.FILE_CHANGED ||
        result.verdict === Verdict.NOT_FOUND ||
        result.verdict === Verdict.UNREADABLE ||
        result.verdict === Verdict.RECORD_ALTERED) && (
        <div
          className="no-print"
          style={{
            marginTop: 18,
            padding: '12px 14px',
            background: '#F9F9F8',
            border: '1px solid #EAEAEA',
            borderRadius: 6,
            fontSize: 13,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 4 }}>What to do next</div>
          {result.verdict === Verdict.FILE_CHANGED && (
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              <li>Request the unmodified PDF originally downloaded from the UoG Registrar.</li>
              <li>If you only have a scan or printed copy, verify using the 10-character code instead.</li>
            </ul>
          )}
          {result.verdict === Verdict.NOT_FOUND && (
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              <li>Double check characters such as 0 vs O and 1 vs I.</li>
              <li>If the certificate was just issued, wait 30 seconds for ledger confirmation and retry.</li>
            </ul>
          )}
          {result.verdict === Verdict.UNREADABLE && (
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              <li>Enter the 10-character code printed near the QR box (example: <span className="mono-text">7K4M 9QXD 2C</span>).</li>
              <li>Spaces and hyphens are optional.</li>
            </ul>
          )}
          {result.verdict === Verdict.RECORD_ALTERED && (
            <p style={{ margin: 0 }}>
              Do not accept this copy. Contact the University of Gondar Office of the Registrar to confirm the official record.
            </p>
          )}
        </div>
      )}

      {/* Layer 3: Collapsible Block & Ledger Proof Accordion */}
      {result.chain && (
        <div style={{ marginTop: 20, borderTop: '1px solid #EAEAEA' }}>
          <button
            type="button"
            className="accordion-btn"
            aria-expanded={proofOpen}
            onClick={() => setProofOpen((v) => !v)}
          >
            <span>View blockchain &amp; block proof</span>
            <span className="mono-text" style={{ fontSize: 16 }}>
              {proofOpen ? '-' : '+'}
            </span>
          </button>

          <div className="accordion-panel" data-open={proofOpen ? 'true' : 'false'}>
            <div className="accordion-inner">
              <div className="block-receipt" style={{ marginBottom: 12 }}>
                <div>
                  <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Network</div>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>
                    {result.chain.networkName || `Chain ${result.chain.chainId}`}
                  </div>
                </div>

                <div>
                  <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Block</div>
                  <div className="mono-text">
                    {result.chain.blockNumber !== undefined ? `#${result.chain.blockNumber}` : 'Anchored on chain'}
                  </div>
                  {result.chain.confirmations !== undefined && (
                    <div style={{ marginTop: 4 }}>
                      <span
                        className={
                          result.chain.confirmations >= 12 ? 'badge badge-green' : 'badge badge-yellow'
                        }
                      >
                        {result.chain.confirmations >= 12
                          ? `Finalized (${result.chain.confirmations} confs)`
                          : `Confirming (${result.chain.confirmations}/12 blocks)`}
                      </span>
                    </div>
                  )}
                </div>

                <div>
                  <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Anchored At (UTC)</div>
                  <div className="mono-text">{result.chain.issuedAt}</div>
                </div>

                {result.chain.revokedAt && (
                  <div>
                    <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Revoked At (UTC)</div>
                    <div className="mono-text">{result.chain.revokedAt}</div>
                  </div>
                )}

                <div>
                  <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Certificate ID (keccak256)</div>
                  <div className="mono-text" title={result.chain.certId}>{shortHash(result.chain.certId)}</div>
                </div>

                {result.chain.issuerAddress && (
                  <div>
                    <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Issuer Wallet</div>
                    <div className="mono-text" title={result.chain.issuerAddress}>{shortHash(result.chain.issuerAddress)}</div>
                  </div>
                )}

                {result.chain.txHash && (
                  <div>
                    <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Anchor Transaction</div>
                    <div className="mono-text" title={result.chain.txHash}>{shortHash(result.chain.txHash)}</div>
                  </div>
                )}

                {result.chain.revokeTxHash && (
                  <div>
                    <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Revoke Transaction</div>
                    <div className="mono-text" title={result.chain.revokeTxHash}>{shortHash(result.chain.revokeTxHash)}</div>
                  </div>
                )}

                <div>
                  <div className="muted" style={{ fontSize: 11, textTransform: 'uppercase' }}>Registry Contract</div>
                  <div className="mono-text" title={result.chain.contractAddress}>{shortHash(result.chain.contractAddress)}</div>
                </div>
              </div>

              <div className="no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', paddingBottom: 8 }}>
                {result.chain.explorerBlockUrl && (
                  <a
                    href={result.chain.explorerBlockUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary"
                  >
                    Inspect Block on Sepolia Etherscan
                  </a>
                )}
                {result.chain.explorerTxUrl && (
                  <a
                    href={result.chain.explorerTxUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary"
                  >
                    View Transaction on Sepolia Etherscan
                  </a>
                )}
                {result.chain.explorerContractUrl && (
                  <a
                    href={result.chain.explorerContractUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary"
                  >
                    View Contract
                  </a>
                )}
                {result.chain.chainId === 31337 && (
                  <span className="muted" style={{ fontSize: 12 }}>
                    Local Hardhat testnet (no public block explorer).
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
