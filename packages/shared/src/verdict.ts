// Shared verdict, reason code, and verification result types used by API and web.

export enum Verdict {
  VERIFIED = 'VERIFIED',
  REVOKED = 'REVOKED',
  NOT_FOUND = 'NOT FOUND',
  FILE_CHANGED = 'FILE CHANGED',
  RECORD_ALTERED = 'RECORD ALTERED',
  UNREADABLE = 'UNREADABLE',
}

export enum RevokeReasonCode {
  DATA_ERROR = 'DATA_ERROR',
  FRAUD = 'FRAUD',
  GRADUATE_REQUEST = 'GRADUATE_REQUEST',
  OTHER = 'OTHER',
}

export enum CertStatus {
  ANCHORING = 'ANCHORING',
  ACTIVE = 'ACTIVE',
  REVOKED = 'REVOKED',
  FAILED = 'FAILED',
}

export interface CertificateFields {
  studentId: string;
  graduateName: string;
  degreeTitle: string;
  department: string;
  classification: string;
  graduationDate: string;
}

export interface VerificationChainInfo {
  certId: string;
  issuedAt: string;
  revokedAt?: string;
  txHash?: string;
  contractAddress: string;
  chainId: number;
}

export interface VerificationResult {
  verdict: Verdict;
  details?: CertificateFields;
  chain?: VerificationChainInfo;
  message: string;
}
