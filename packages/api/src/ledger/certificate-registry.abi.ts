// ABI for CertificateRegistry including OpenZeppelin v5 AccessControl errors.
export const CERTIFICATE_REGISTRY_ABI = [
  'function ISSUER_ROLE() view returns (bytes32)',
  'function DEFAULT_ADMIN_ROLE() view returns (bytes32)',
  'function hasRole(bytes32 role, address account) view returns (bool)',
  'function grantRole(bytes32 role, address account)',
  'function revokeRole(bytes32 role, address account)',
  'function issueCertificate(bytes32 certId, bytes32 dataHash, bytes32 pdfHash)',
  'function revokeCertificate(bytes32 certId, bytes32 reasonCode)',
  'function getCertificate(bytes32 certId) view returns (tuple(bytes32 dataHash, bytes32 pdfHash, address issuer, uint64 issuedAt, uint64 revokedAt, bool isRevoked))',
  'function exists(bytes32 certId) view returns (bool)',
  'event CertificateIssued(bytes32 indexed certId, address indexed issuer, uint64 issuedAt)',
  'event CertificateRevoked(bytes32 indexed certId, address indexed issuer, uint64 revokedAt, bytes32 reasonCode)',
  'error ZeroValue()',
  'error AlreadyIssued(bytes32 certId)',
  'error NotIssued(bytes32 certId)',
  'error AlreadyRevoked(bytes32 certId)',
  'error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)',
] as const;
