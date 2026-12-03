# MVP Implementation Plan: Blockchain Based Academic Certificate Verification System

Audience: an AI coding agent that has no prior context. Read this whole file before writing code.
Status: planning complete, implementation not started.

---

## 0. Instructions to the agent

1. This file is the source of truth. Section 4 (Locked decisions) and Section 6 (Specifications) are binding. If you believe a decision is wrong, stop and explain why before deviating.
2. Build only what Section 2 lists as in scope. Do not add OCR, image upload, AI, a graduate portal, batch issuance, dashboards or mainnet support.
3. The purpose of this phase is to get the trust core exactly right: hashing, verification code, smart contract, issue and revoke flow, and verification of a document against the blockchain. Correctness and edge cases matter more than features or UI polish.
4. Every row in the edge case register (Section 7) needs an automated test whose name starts with the row ID, for example `C8 revoke twice reverts`.
5. Work in the phases of Section 8. After each phase, run the tests, report results, and stop for confirmation if any checkpoint fails.
6. Hard rules, never break them:
   - Never treat a network or RPC error as "not found".
   - Never cache revocation status.
   - Never regenerate a PDF after issuance. Serve the stored bytes.
   - Never use JavaScript `Date` formatting anywhere in the hashing path.
   - Never log or return the salt.
   - Never write personal data to the blockchain.
   - Keep all verdict logic in one place: `VerificationService`.
7. Developer preferences for your replies: direct and concise, no filler, challenge assumptions when you see a problem, no em dashes, and do not use a hyphen as a dash in prose. Prefer exact file paths and complete code over descriptions.

---

## 1. Project context

**What this is.** A final year project at the University of Gondar (Faculty of Informatics, Department of Information Technology, BS in Information Technology). The official title is "Blockchain Based Academic Certificate Verification System to Verify the Authenticity of University Certificates". A short working name is still to be chosen. Use the neutral repo name `cert-verify` until told otherwise.

**The problem.** Verifying a University of Gondar certificate today means writing to or visiting the Registrar. It is slow, and a scan or PDF can be edited easily. The registry database is also a single point of trust.

**The idea.** When the registrar issues a certificate, the system:
1. generates the certificate as a PDF on one fixed template, with a QR link and a printed random verification code,
2. computes two SHA256 fingerprints: a salted hash of the certificate fields, and a hash of the final PDF bytes,
3. anchors both fingerprints on an EVM blockchain through a smart contract. No personal data goes on chain.

Anyone can then verify without an account: open the link or type the code, or upload the PDF. The system compares the off chain registry record with the on chain record and returns one of six verdicts.

**Why a blockchain and not just a signed QR code.** A public ledger gives third parties an integrity and revocation check that does not depend on the university server being honest, and it makes silent edits to the registry database detectable (the RECORD ALTERED verdict). The system still depends on the university database for the readable details, so the ledger protects integrity, not availability. Be honest about this tradeoff in any text you write.

**Constraints.**
- Student project. Public testnet only (Sepolia). A local Hardhat node is used for development and as a demo fallback. Testnet records are not permanent.
- All data is fictional. No real graduate data.
- Developer is strong in TypeScript, NestJS, Next.js and PostgreSQL. Python is known but not needed in this phase.
- Ethiopia's Personal Data Protection Proclamation No. 1321/2024 regulates personal data. This is why no personal data goes on chain and why details are shown only to someone holding a valid code.

**Documents.** The full proposal is `UoG_Blockchain_Certificate_Verification_Documentation_v3.docx` (43 pages). This plan refines it for the MVP. Differences are listed in Section 11.

---

## 2. Scope of this phase (MVP)

### In scope
- Verification code generation, normalization and validation (with check character).
- Canonical hashing of certificate fields (`dataHash`) and PDF hashing (`pdfHash`).
- Solidity contract `CertificateRegistry` with issue, revoke and read, fully tested.
- Ledger gateway (ethers v6) with safe nonce handling and clear error classes.
- Issue flow with correct handling of database and chain disagreeing (reconciler).
- Revoke and reissue.
- Verification by code or link, and by PDF upload, with the six verdicts.
- Minimal registrar and public verifier pages (or Postman only until Phase 6).
- Run the same integration suite on a local node and on Sepolia.

### Out of scope (do not build)
- Image upload, QR decoding from images, OCR, any AI.
- Graduate portal and graduate accounts.
- Batch issuance, Merkle trees, dashboards, analytics, admin UI, template management.
- Rate limiting, CSRF, cookies and other hardening beyond basic auth (later phase).
- Mainnet, Layer 2, key management beyond an environment secret.
- Amharic or Ge'ez rendering inside the PDF (see 6.3). Hashing of Unicode names is still in scope and tested.

### MVP success criteria
All tests in Section 7 pass on a local node and on Sepolia, and killing any process at any moment never leaves a state that produces a wrong VERIFIED.

---

## 3. System overview

```
Browser (registrar page, public verify page)
        |  HTTPS / JSON
        v
NestJS Core API  ----->  PostgreSQL (Prisma)     users, certificates, verification_logs
   |    |  \
   |    |   `--> PDF storage on disk (storage/pdfs/<certificateId>.pdf)
   |    `------> Reconciler (background job, same process)
   v
Ledger gateway (ethers v6)  --JSON-RPC-->  Sepolia or local Hardhat node
                                           CertificateRegistry.sol
```

**Issue:** registrar form, validate, canonicalize, generate code and salt, hash, build and store PDF, hash the stored bytes, insert row as ANCHORING, send transaction, wait for receipt, set ACTIVE.

**Verify by code or link:** normalize code, derive `certId`, read chain, read database row, recompute hashes, decide verdict.

**Verify by PDF:** SHA256 of uploaded bytes, find row by `pdfHash`, then same checks as above. No row means FILE CHANGED.

**Revoke:** send revoke transaction, then update the database. The chain is the source of truth for revocation.

**Reissue:** only from a REVOKED certificate. Creates a new certificate with a new code. The old one stays REVOKED.

### Verdicts (exactly six, defined once in `packages/shared/src/verdict.ts`)

| Verdict | Meaning |
|---|---|
| VERIFIED | Chain record exists, not revoked, and all hashes agree with the database row |
| REVOKED | Chain says revoked |
| NOT FOUND | A well formed code with no chain record, or a PDF hash that maps to a row that is not on chain |
| FILE CHANGED | Uploaded PDF hash matches no issued certificate |
| RECORD ALTERED | Chain record exists but the database row is missing or no longer matches the anchored hashes |
| UNREADABLE | The code is malformed or fails the check character |

---

## 4. Locked decisions

| Area | Decision |
|---|---|
| Language and runtime | TypeScript, Node 20 or newer, pnpm workspaces monorepo |
| Contract | Solidity ^0.8.24, OpenZeppelin Contracts v5 `AccessControl`, Hardhat |
| Chain | Local Hardhat node for development. Sepolia for the final run. Single signer wallet for the registrar office |
| Client library | ethers v6 |
| API | NestJS, Prisma, PostgreSQL 16, `class-validator` DTOs |
| PDF | `pdf-lib` plus `qrcode`. Standard fonts, Latin script only in the MVP PDF |
| Frontend | Next.js App Router, minimal pages, no design system |
| Tests | Hardhat tests with solidity-coverage, Jest, supertest, fast-check for property tests |
| Hash for data and PDF | SHA256, output `0x` plus 64 lowercase hex |
| certId | `keccak256(utf8(normalizedCode))`, lowercase `0x` bytes32 |
| Revocation policy | Any holder of `ISSUER_ROLE` can revoke any certificate. Revocation is permanent. Certificates from a later removed issuer stay valid |
| Precedence | Chain says revoked wins over everything else (REVOKED), but the verification log records whether integrity passed |
| Duplicate rule | At most one ANCHORING or ACTIVE certificate per (`studentId`, `degreeTitle`) |
| Dates | Strings `YYYY-MM-DD` everywhere. No timezone logic |
| Auth (MVP) | Seeded registrar user, bcrypt, JWT in the `Authorization` header |
| Confirmations | 1 on local node, 2 on Sepolia (configurable) |

---

## 5. Repository layout

```
cert-verify/
  package.json                      pnpm workspace root
  pnpm-workspace.yaml
  .env.example
  docker-compose.yml                postgres only
  .gitattributes                    *.pdf binary, fixtures binary
  packages/
    shared/
      src/verdict.ts                Verdict enum, VerificationResult type, ReasonCode enum
      src/errors.ts                 error codes shared with the web app
      package.json
    core/                           pure functions, no network, no database
      src/verification-code.ts
      src/canonical.ts
      src/hashing.ts
      src/pdf-hash.ts
      test/verification-code.spec.ts
      test/canonical.spec.ts
      test/hashing.spec.ts
      test/golden-vectors.json
      package.json
    contracts/
      contracts/CertificateRegistry.sol
      test/CertificateRegistry.test.ts
      scripts/deploy.ts             deploys and grants ISSUER_ROLE to the issuer wallet
      hardhat.config.ts
      package.json
    api/
      prisma/schema.prisma
      prisma/migrations/            includes the raw SQL partial unique index
      src/main.ts
      src/app.module.ts
      src/config/config.ts          env parsing and validation
      src/ledger/ledger.gateway.ts
      src/ledger/ledger.errors.ts
      src/ledger/nonce-queue.ts
      src/pdf/pdf.builder.ts
      src/pdf/pdf.storage.ts
      src/certificates/certificates.controller.ts
      src/certificates/issuance.service.ts
      src/certificates/reconciler.service.ts
      src/verification/verification.controller.ts
      src/verification/verification.service.ts
      src/auth/*                    login, guard, seed
      src/health/health.controller.ts
      test/integration/*.spec.ts
      test/e2e/*.spec.ts
      package.json
    web/
      app/login/page.tsx
      app/registrar/page.tsx
      app/verify/page.tsx
      app/verify/[code]/page.tsx
      package.json
  storage/pdfs/                     git ignored
```

---

## 6. Specifications

### 6.1 Verification code

- Alphabet (32 symbols): `0123456789ABCDEFGHJKMNPQRSTVWXYZ`. The letters I, L, O and U are excluded.
- Length 10: 9 random symbols plus 1 check symbol.
- Randomness: `crypto.randomInt(32)` per symbol. Never `Math.random`. Never use modulo on random bytes (bias).
- Check symbol: `ALPHABET[ (sum over i = 0..8 of (2*i + 1) * indexOf(body[i])) mod 32 ]`. The weights 1, 3, 5, ... 17 are all odd, so every single symbol error is detected.
- Display form: groups of 4, 4, 2 separated by spaces, for example `7K4M 9QXD 2C`.
- Normalize(input):
  1. Reject if the input contains any non ASCII character (this blocks lookalikes such as Turkish dotless i, which uppercases to `I`).
  2. Uppercase ASCII letters only, remove spaces, tabs, newlines and hyphens.
  3. Map `O` to `0`, `I` to `1`, `L` to `1`.
  4. Must match `^[0-9A-HJKMNP-TV-Z]{10}$` and the check symbol must equal the computed one. Otherwise invalid.
  5. Normalize must be idempotent.
- URL form: `${VERIFY_BASE_URL}/verify/${normalizedCode}` with no spaces. The QR encodes exactly this URL.
- `certId = keccak256(utf8(normalizedCode))`. The code itself is never written on chain.
- Uniqueness: database unique constraint on `verificationCode`. On a unique violation, regenerate and retry up to 5 times.

Golden vectors:
- Body `7K4M9QXD2` gives check symbol `C`. Full code `7K4M9QXD2C`, display `7K4M 9QXD 2C`.
- Body `3H8R2ZVP5` gives check symbol `B`. Full code `3H8R2ZVP5B`.
- `keccak256("7K4M9QXD2C")` = `0xd678df4b6aa2e756ac8a5aad51eb8f1600b66ff955af6a5ec640352205fa048e`
- `keccak256("3H8R2ZVP5B")` = `0x156b29c539abba5e92f80a7d16057751a428b9a26a1abeb1171458010e1741dc`
- `sha256("7K4M9QXD2C")` = `0x6588dbf37158feefa465b4b8c7c923d617105a9287a97c3d90bae1050cc514ad`. This must NOT equal the certId. It exists to catch SHA256 and keccak256 being mixed up.

### 6.2 Canonical hashing of certificate fields

Fields, all required, all strings, in this fixed order:
`studentId`, `graduateName`, `degreeTitle`, `department`, `classification`, `graduationDate`.

Per field normalization (`normalizeText`), applied to every field except `graduationDate`:
1. Reject if it contains control characters (U+0000 to U+001F, U+007F) or invisible characters (U+200B to U+200D, U+2060, U+FEFF).
2. Unicode NFC normalize.
3. Collapse every run of whitespace (JS `\s+`) into one U+0020, then trim.
4. Reject if the result is empty or longer than 200 characters.

`graduationDate`: must match `^\d{4}-\d{2}-\d{2}$` and be a real calendar date. Validate with `Date.UTC` components only (no local time). Reject `2027-02-30`. Never convert it to a `Date` for storage or hashing.

Canonical JSON (built by hand to avoid library differences, no whitespace):
```
{"v":1,"studentId":<json>,"graduateName":<json>,"degreeTitle":<json>,"department":<json>,"classification":<json>,"graduationDate":<json>}
```
where `<json>` is `JSON.stringify(normalizedValue)`. Non ASCII characters are NOT escaped. The string is encoded as UTF-8.

Salt: 32 random bytes from `crypto.randomBytes`, stored as 64 lowercase hex characters.

```ts
dataHash = "0x" + sha256Hex(utf8("UOGCERT:v1|" + saltHex + "|" + canonicalJson))
```
The `UOGCERT:v1|` prefix is a domain tag. `schemaVersion` (the `v` inside the JSON) is stored in the database row so old certificates can be rehashed with the correct format if the schema ever changes.

Comparison of hashes: always lowercase both sides and compare as `0x` plus 64 hex. Provide one helper `hashesEqual(a, b)` and use it everywhere.

Golden vectors (file `packages/core/test/golden-vectors.json`). Salt for all vectors: `0123456789abcdef` repeated 4 times (64 hex characters). Base fields: studentId `UGR/0001/15`, degreeTitle `Bachelor of Science in Information Technology`, department `Information Technology`, classification `Distinction`, graduationDate `2027-07-15`.

| Vector | graduateName input | dataHash |
|---|---|---|
| A | `Hanna Bekele` | `0x64059ba409b12f551fdfd95d0449ecd65a949f89ceade4c4b12169ffc000d119` |
| B | `  Hanna   Bekele  ` | same as A |
| C | `Abebe "Abe" Kebede\Test` | `0x90a556af4decb663cf7c77935b2a94dc64fa11562166f1bea201a67ec2c6de34` |
| D | `ሐና በቀለ` | `0x5d44add294cbc9196f65d728f2796951aeff0ecb67bc7d5be146a810f2733dd8` |
| E1 | `José Bekele` (composed U+00E9) | `0xf95b0b9b0ecec30422e5ebfa70c0578fa02325d53fd8c33928cc34fc43bea926` |
| E2 | `Jose` + U+0301 + ` Bekele` (decomposed) | same as E1 |

Canonical JSON for vector A:
```
{"v":1,"studentId":"UGR/0001/15","graduateName":"Hanna Bekele","degreeTitle":"Bachelor of Science in Information Technology","department":"Information Technology","classification":"Distinction","graduationDate":"2027-07-15"}
```
Vector A with salt `ff` repeated 32 times (64 hex of `f`) gives `0x6fd39d550dcf6df2728768e8cf43ca9fbd5c62545da5de31f0f6bf720122279a`.

These values were computed with Python `hashlib` (SHA256) and ethers v6 (keccak256). Your TypeScript implementation must reproduce every one. If any value differs, assume your implementation is wrong first, then re check with an independent script before changing the vector.

### 6.3 PDF generation and hash

- `PdfBuilder.build(fields, displayCode, verifyUrl, opts)` returns a `Buffer`. A4. Header "UNIVERSITY OF GONDAR", certificate text, all six fields, a large monospace box with the display code, and the QR code of `verifyUrl`. Seal and signature are optional placeholder PNGs from `packages/api/assets/`.
- Always set the PDF creation and modification dates explicitly (`opts.fixedDate` in tests, the issue time in production). Never let the library stamp "now" implicitly.
- Latin script only in the MVP. If a name contains characters the standard font cannot encode, reject with `UNSUPPORTED_CHARACTERS` (400) before anything is written. Hashing still supports full Unicode (vectors C and D).
- Storage: write to a temp file in `storage/pdfs/`, `fsync`, rename to `<certificateId>.pdf`, then read the file back as a `Buffer`. `pdfHash = "0x" + sha256Hex(bytes)` of the bytes read back.
- Downloads stream the stored file unchanged. Never regenerate.
- Uploads: multipart field `file`, limit `MAX_PDF_BYTES` (default 5 MB). Hash the raw bytes. Never parse or render the PDF. Verify that the body parser does not change bytes.

### 6.4 Smart contract

`packages/contracts/contracts/CertificateRegistry.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

contract CertificateRegistry is AccessControl {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

    struct Credential {
        bytes32 dataHash;
        bytes32 pdfHash;
        address issuer;
        uint64 issuedAt;   // 0 means the certificate does not exist
        uint64 revokedAt;
        bool isRevoked;
    }

    mapping(bytes32 => Credential) private _credentials;

    error ZeroValue();
    error AlreadyIssued(bytes32 certId);
    error NotIssued(bytes32 certId);
    error AlreadyRevoked(bytes32 certId);

    event CertificateIssued(bytes32 indexed certId, address indexed issuer, uint64 issuedAt);
    event CertificateRevoked(
        bytes32 indexed certId, address indexed issuer, uint64 revokedAt, bytes32 reasonCode
    );

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function issueCertificate(bytes32 certId, bytes32 dataHash, bytes32 pdfHash)
        external onlyRole(ISSUER_ROLE)
    {
        if (certId == bytes32(0) || dataHash == bytes32(0) || pdfHash == bytes32(0)) revert ZeroValue();
        if (_credentials[certId].issuedAt != 0) revert AlreadyIssued(certId);
        uint64 ts = uint64(block.timestamp);
        _credentials[certId] = Credential(dataHash, pdfHash, msg.sender, ts, 0, false);
        emit CertificateIssued(certId, msg.sender, ts);
    }

    function revokeCertificate(bytes32 certId, bytes32 reasonCode) external onlyRole(ISSUER_ROLE) {
        Credential storage c = _credentials[certId];
        if (c.issuedAt == 0) revert NotIssued(certId);
        if (c.isRevoked) revert AlreadyRevoked(certId);
        c.isRevoked = true;
        c.revokedAt = uint64(block.timestamp);
        emit CertificateRevoked(certId, msg.sender, c.revokedAt, reasonCode);
    }

    function getCertificate(bytes32 certId) external view returns (Credential memory) {
        return _credentials[certId];
    }

    function exists(bytes32 certId) external view returns (bool) {
        return _credentials[certId].issuedAt != 0;
    }
}
```

Design notes:
- No `receive` or `fallback`, so plain ETH transfers revert.
- No loops, no unbounded storage, no external calls, so no reentrancy surface.
- No update or delete. Revocation is a one way flag.
- Only role holders can write, so front running of `issueCertificate` is not a concern.
- The deployer is `DEFAULT_ADMIN_ROLE`. The deploy script grants `ISSUER_ROLE` to the issuer wallet. Warn in the README that renouncing the admin role freezes role management.
- Revoke reason codes are `bytes32`. The API maps an enum to `ethers.encodeBytes32String`: `DATA_ERROR`, `FRAUD`, `GRADUATE_REQUEST`, `OTHER`.

### 6.5 Database (Prisma and PostgreSQL)

```prisma
enum Role { ADMIN REGISTRAR }
enum CertStatus { ANCHORING ACTIVE REVOKED FAILED }
enum VerifyMethod { CODE LINK PDF }

model User {
  id           String   @id @default(uuid())
  email        String   @unique
  passwordHash String
  role         Role
  isActive     Boolean  @default(true)
  createdAt    DateTime @default(now())
  issued       Certificate[]
}

model Certificate {
  id               String     @id @default(uuid())
  verificationCode String     @unique          // 10 chars, normalized, no spaces
  certIdHash       String     @unique          // keccak256(code), 0x plus 64 hex
  studentId        String
  graduateName     String
  degreeTitle      String
  department       String
  classification   String
  graduationDate   String                       // YYYY-MM-DD string, never DateTime
  schemaVersion    Int        @default(1)
  salt             String                       // 64 lowercase hex, never exposed
  dataHash         String
  pdfHash          String     @unique
  pdfPath          String
  txHash           String?
  chainId          Int
  contractAddress  String
  status           CertStatus
  failureReason    String?
  revokeReason     String?
  issuedAt         DateTime?                    // from chain block timestamp
  revokedAt        DateTime?
  replacesId       String?    @unique
  replaces         Certificate? @relation("Reissue", fields: [replacesId], references: [id])
  replacedBy       Certificate? @relation("Reissue")
  issuedById       String
  issuedBy         User       @relation(fields: [issuedById], references: [id])
  createdAt        DateTime   @default(now())
  updatedAt        DateTime   @updatedAt
  logs             VerificationLog[]
}

model VerificationLog {
  id            String   @id @default(uuid())
  certificateId String?
  method        VerifyMethod
  verdict       String
  integrityOk   Boolean?
  latencyMs     Int
  createdAt     DateTime @default(now())
  certificate   Certificate? @relation(fields: [certificateId], references: [id])
}
```

Raw SQL in the first migration (Prisma cannot express partial indexes):
```sql
CREATE UNIQUE INDEX one_open_cert_per_student_degree
  ON "Certificate" ("studentId", "degreeTitle")
  WHERE status IN ('ANCHORING', 'ACTIVE');
```
This allows a reissue after REVOKED and a retry after FAILED, but blocks double submits at the database level.

Wrap multi step writes in a database transaction. Never store the uploaded image or PDF upload.

### 6.6 Ledger gateway

`LedgerGateway` is the only code that talks to the contract. Methods:
- `anchor(certId, dataHash, pdfHash): Promise<{ txHash, wait(): Promise<Receipt> }>`
- `revoke(certId, reasonCode): Promise<{ txHash, wait() }>`
- `get(certId, contractAddress?): Promise<OnChainCredential | null>` returns `null` when `issuedAt == 0`.
- `getReceipt(txHash)`.

Rules:
- **Nonce safety.** All sends go through a single async queue with concurrency 1 (`nonce-queue.ts`). Before each send, read `getTransactionCount(address, "pending")`. Never rely on a cached nonce.
- **Error classes.** Map ethers errors to:
  - `LedgerUnavailableError`: `NETWORK_ERROR`, `TIMEOUT`, `SERVER_ERROR`, rate limit, connection refused.
  - `LedgerMisconfiguredError`: no contract code at the address, `BAD_DATA` on a view call, wrong chain id.
  - `ChainRevertError(reason)`: `CALL_EXCEPTION` with a decoded custom error (`AlreadyIssued`, `NotIssued`, `AlreadyRevoked`, `ZeroValue`, access control).
  - `InsufficientFundsError`.
- **Retries.** Read calls retry up to 3 times with backoff. Write calls are never blindly retried. After an unknown outcome, check the chain for the `certId` first.
- **Startup checks** (also exposed at `GET /api/health`): `chainId` equals config, `getCode(contractAddress) != "0x"`, `hasRole(ISSUER_ROLE, wallet)`, wallet balance above `MIN_BALANCE_WEI` (warn only).

### 6.7 Issue flow (`IssuanceService.issue`)

1. Validate and canonicalize fields (400 on failure).
2. Check for an existing ANCHORING or ACTIVE certificate for the same (`studentId`, `degreeTitle`). If found, 409 `DUPLICATE_ACTIVE_CERTIFICATE`. No transaction is sent.
3. Generate code, `certIdHash`, salt, `dataHash`.
4. Build the PDF, write and read it back, compute `pdfHash`. A failure here stops everything with no row and no transaction.
5. Insert the row with status ANCHORING (all fields, salt, hashes, `pdfPath`, `chainId`, `contractAddress`). On a unique violation of the code, go back to step 3 (max 5 times). On a violation of the partial index, return 409.
6. Enqueue `gateway.anchor(certIdHash, dataHash, pdfHash)`. Save `txHash` on the row immediately after the send returns, before waiting.
7. Wait for the receipt with `CONFIRMATIONS` and a 90 second timeout.
   - Success: read `getCertificate`, set status ACTIVE and `issuedAt` from the block timestamp.
   - Revert: status FAILED with `failureReason`.
   - Timeout: leave ANCHORING, return HTTP 202. The reconciler finishes it.
8. Return `{ certificateId, verificationCode (display form), status, txHash }`.

Release rule: `GET /api/certificates/:id/pdf` returns the file only when status is ACTIVE.

`retryAnchor(id)` for FAILED rows: first call `gateway.get`. If the record already exists on chain with matching hashes, set ACTIVE and send nothing. Only if it does not exist, send a new transaction.

### 6.8 Revoke and reissue

**Revoke** `POST /api/certificates/:id/revoke { reasonCode }`:
- Row must be ACTIVE, otherwise 409 `NOT_REVOCABLE`.
- Send the revoke transaction and wait. On success set REVOKED and `revokedAt`. If the chain reverts with `AlreadyRevoked`, treat it as success and sync the database (idempotent). `NotIssued` gives 409.
- A crash between the chain write and the database write is repaired by the reconciler.

**Reissue** `POST /api/certificates/:id/reissue { fields }`:
- The old certificate must be REVOKED, otherwise 409 `NOT_REISSUABLE`.
- Runs the normal issue flow and sets `replacesId`. The partial index allows it because the old row is no longer ANCHORING or ACTIVE.

### 6.9 Reconciler (`ReconcilerService`)

Runs at startup and every 30 seconds in the same process, single instance.
- **ANCHORING rows older than 2 minutes:** read the chain by `certIdHash`.
  - Exists and hashes match: set ACTIVE and `issuedAt`.
  - Exists but hashes differ: set FAILED and log an alert. This should never happen.
  - Does not exist: check `txHash`. Mined with failed status: FAILED. No `txHash`, or the transaction is unknown and the row is older than 10 minutes: FAILED (retryable with `retryAnchor`).
- **ACTIVE rows:** in batches, read the chain. If the chain shows revoked, set REVOKED.
- Every transition is idempotent. The reconciler must be safe to run twice at once.

### 6.10 Verification logic (`VerificationService`)

```ts
async verifyCode(raw: string): Promise<VerificationResult> {
  const code = normalizeCode(raw);                       // throws -> UNREADABLE
  const certId = keccak256(utf8(code));
  const row = await db.findByCode(code);
  const chain = await gateway.get(certId, row?.contractAddress); // may throw Ledger*Error
  return decide(row, chain);
}

async verifyPdf(bytes: Buffer): Promise<VerificationResult> {
  const pdfHash = '0x' + sha256Hex(bytes);
  const row = await db.findByPdfHash(pdfHash);
  if (!row) return result(FILE_CHANGED);
  const chain = await gateway.get(row.certIdHash, row.contractAddress);
  return decide(row, chain, { uploadedPdfHash: pdfHash });
}

function decide(row, chain, ctx?) {
  if (!chain) return result(NOT_FOUND);                   // never on chain
  if (!row) return chain.isRevoked ? result(REVOKED, noDetails) : result(RECORD_ALTERED);
  const integrityOk =
       hashesEqual(computeDataHash(row), chain.dataHash)
    && hashesEqual(row.pdfHash, chain.pdfHash)
    && (!ctx?.uploadedPdfHash || hashesEqual(ctx.uploadedPdfHash, chain.pdfHash));
  if (chain.isRevoked) return result(REVOKED, integrityOk ? details(row) : noDetails, { integrityOk });
  if (!integrityOk) return result(RECORD_ALTERED, noDetails, { integrityOk });
  return result(VERIFIED, details(row), { integrityOk });
}
```

Rules:
- The database `status` field is never used to decide a verdict. The chain decides existence and revocation. A row in ANCHORING whose chain record exists and matches is VERIFIED (the reconciler fixes the status later).
- A row that exists but has no chain record (ANCHORING or FAILED) gives NOT FOUND.
- `Ledger*Error` is never converted to a verdict. It becomes HTTP 502 `LEDGER_UNAVAILABLE` or HTTP 500 `LEDGER_MISCONFIGURED`.
- Details returned for VERIFIED and for REVOKED with intact integrity: `graduateName`, `studentId`, `degreeTitle`, `department`, `classification`, `graduationDate`, plus `issuedAt`, `revokedAt`, `txHash`, `chainId`, `contractAddress`. Never return `salt`, hashes of the data, or `pdfPath`.
- Write one `VerificationLog` row per call (method, verdict, `integrityOk`, `latencyMs`). The log write must never change or block the response (catch and ignore its errors).

### 6.11 HTTP API

Base path `/api`. JSON responses. Verification outcomes are HTTP 200 with a verdict, not errors.

| Method and path | Auth | Body or input | Success response |
|---|---|---|---|
| `POST /auth/login` | none | `{ email, password }` | `{ token }` |
| `POST /certificates` | registrar | the six fields | 201 `{ certificateId, verificationCode, status, txHash }` or 202 with status ANCHORING |
| `GET /certificates` | registrar | none | list with status, code, txHash |
| `POST /certificates/:id/revoke` | registrar | `{ reasonCode }` | updated certificate |
| `POST /certificates/:id/reissue` | registrar | the six fields | like issue |
| `POST /certificates/:id/retry-anchor` | registrar | none | updated certificate |
| `GET /certificates/:id/pdf` | registrar | none | `application/pdf`, ACTIVE only |
| `GET /verify/code/:code` | public | none | `VerificationResult` |
| `POST /verify/pdf` | public | multipart `file` | `VerificationResult` |
| `GET /health` | public | none | `{ ok, chainId, contractAddress, contractCodePresent, issuerRoleOk, dbOk }` |

Error codes: `VALIDATION_ERROR` 400, `UNSUPPORTED_CHARACTERS` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `DUPLICATE_ACTIVE_CERTIFICATE` 409, `NOT_REVOCABLE` 409, `NOT_REISSUABLE` 409, `PAYLOAD_TOO_LARGE` 413, `LEDGER_MISCONFIGURED` 500, `LEDGER_UNAVAILABLE` 502.

`VerificationResult`:
```ts
{ verdict: Verdict,
  details?: { graduateName, studentId, degreeTitle, department, classification, graduationDate },
  chain?: { certId, issuedAt, revokedAt?, txHash?, contractAddress, chainId },
  message: string }          // plain language, always reminds the user to compare details with the paper for VERIFIED
```

### 6.12 Configuration (`.env.example`)

```
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/certverify
RPC_URL=http://127.0.0.1:8545
CHAIN_ID=31337
CONTRACT_ADDRESS=
ISSUER_PRIVATE_KEY=
CONFIRMATIONS=1
JWT_SECRET=change-me
PDF_DIR=./storage/pdfs
VERIFY_BASE_URL=http://localhost:3000
MAX_PDF_BYTES=5242880
SEED_REGISTRAR_EMAIL=registrar@example.test
SEED_REGISTRAR_PASSWORD=change-me
```
For Sepolia use `CHAIN_ID=11155111`, `CONFIRMATIONS=2`, and an RPC URL from a free tier provider. Redeploying the contract starts an empty registry, so certificates issued against an old contract are no longer on chain. Re seed the demo data after a redeploy.

Local run: `docker compose up -d`, `pnpm --filter contracts hardhat node`, deploy with the deploy script, copy the address into `.env`, `pnpm --filter api prisma migrate deploy`, `pnpm --filter api seed`, start the API.

---

## 7. Edge case register and required tests

Each row needs at least one automated test named with its ID.

### Contract (C)
| ID | Case | Expected |
|---|---|---|
| C1 | Issue the same `certId` twice | reverts `AlreadyIssued` |
| C2 | `certId` is zero | reverts `ZeroValue` |
| C3 | `dataHash` is zero | reverts `ZeroValue` |
| C4 | `pdfHash` is zero | reverts `ZeroValue` |
| C5 | Non issuer calls issue | reverts with the AccessControl error |
| C6 | Non issuer calls revoke | reverts with the AccessControl error |
| C7 | Revoke an unknown `certId` | reverts `NotIssued` |
| C8 | Revoke twice | second call reverts `AlreadyRevoked` |
| C9 | Issue again after revoke, same `certId` | reverts `AlreadyIssued` |
| C10 | `getCertificate` for an unknown id | zero struct, `exists` is false |
| C11 | Events | correct indexed fields, `issuedAt` equals block timestamp, `reasonCode` echoed |
| C12 | Admin grants then revokes issuer role | after removal the old issuer cannot write, its earlier certificates stay readable and revocable by another issuer |
| C13 | Send plain ETH to the contract | reverts |
| C14 | Stored values after issue | equal the inputs, `issuer` equals `msg.sender`, `isRevoked` false |
| C15 | Issuer B revokes issuer A's certificate | succeeds (policy) |
| C16 | Coverage | 100 percent branch coverage with solidity-coverage |

### Hashing and code (H, K)
| ID | Case | Expected |
|---|---|---|
| H1 | Input object keys in different orders | identical canonical JSON and hash |
| H2 | Composed versus decomposed Unicode (vector E1, E2) | identical hash |
| H3 | Leading, trailing and repeated spaces (vector B) | identical to A |
| H4 | Quotes, backslash, Ge'ez script (vectors C, D) | match the golden hashes |
| H5 | Dates | `2027-02-30`, `2027-7-15`, `15/07/2027`, empty are rejected. Run the suite with `TZ=Africa/Addis_Ababa` and `TZ=UTC`, results identical |
| H6 | Missing, empty or over length field | rejected |
| H7 | Property: change any single field | hash changes |
| H8 | Different salt | different hash. A salt that is not 64 lowercase hex is rejected |
| H9 | `v` is part of the payload | a payload with `v` 2 hashes differently |
| H10 | Golden vectors | all match, and match an independent Python `hashlib` run in CI or a documented script |
| H11 | Hex format | `0x` plus 64 lowercase. `hashesEqual` ignores case |
| H12 | `certId` versus `sha256(code)` | not equal. `keccak256` vectors match |
| H13 | PDF round trip | download then upload gives identical hash. One flipped byte gives a different hash. Oversize upload is rejected |
| H14 | Two downloads of the same certificate | byte identical to the stored file |
| H15 | Control and invisible characters in a field | rejected |
| H16 | `TZ` independence of the whole hashing module | no use of local time anywhere |
| K1 | `generateCode` | 10 characters, passes validation, uses `crypto.randomInt` |
| K2 | Property: every single character substitution in a valid code | detected as invalid |
| K3 | Normalize | lowercase, spaces, hyphens, trailing newline, `O`, `I`, `L` handled. Idempotent |
| K4 | Invalid inputs | length 9 or 11, characters outside the alphabet, `U`, any non ASCII (including `ı`) are all invalid |
| K5 | Collision on insert | retries with a new code, max 5 |
| K6 | Check vector | body `7K4M9QXD2` gives `C` |

### Issue and revoke (I, R)
| ID | Case | Expected |
|---|---|---|
| I1 | Happy path | status ACTIVE, chain record matches the row, PDF downloadable |
| I2 | Duplicate open certificate for the same student and degree | 409, no transaction sent |
| I3 | Two identical requests in parallel | exactly one succeeds |
| I4 | Five concurrent issues for different students | all ACTIVE, no nonce errors |
| I5 | Chain reverts (issuer role removed) | status FAILED with reason, PDF not downloadable |
| I6 | RPC down at send time | request fails with 502, no orphan ACTIVE row, reconciler resolves any ANCHORING row |
| I7 | Kill the API after the transaction is mined but before the database update | after restart the reconciler sets ACTIVE |
| I8 | Receipt wait times out | 202 ANCHORING, later ACTIVE |
| I9 | `retryAnchor` when the chain already has the record | no second transaction, status ACTIVE |
| I10 | PDF download before ACTIVE | refused |
| I11 | Issuer wallet has no funds | FAILED with `INSUFFICIENT_FUNDS`, clear message |
| I12 | PDF build or write fails | no row, no transaction |
| I13 | Crash between row insert and send | reconciler marks FAILED after the timeout, `retryAnchor` works |
| I14 | Name with unsupported PDF characters | 400 `UNSUPPORTED_CHARACTERS`, nothing stored |
| R1 | Revoke an ACTIVE certificate | chain revoked, row REVOKED |
| R2 | Chain already revoked but row ACTIVE | revoke call syncs idempotently |
| R3 | Revoke ANCHORING or FAILED | 409 |
| R4 | Reissue | old must be REVOKED, new code and row, `replacesId` set, old stays REVOKED |
| R5 | Verify immediately after revoke | REVOKED, no caching |

### Verification (V)
| ID | Case | Expected |
|---|---|---|
| V1 | Valid active certificate by code | VERIFIED with details |
| V2 | Bad check character | UNREADABLE |
| V3 | Well formed code, not on chain | NOT FOUND |
| V4 | Row in ANCHORING, nothing on chain | NOT FOUND |
| V5 | On chain and matching, row still ANCHORING | VERIFIED |
| V6 | On chain, database row deleted | RECORD ALTERED |
| V7 | Mutate a certificate field in the row | RECORD ALTERED |
| V8 | Mutate the salt in the row | RECORD ALTERED |
| V9 | Mutate `pdfHash` in the row | RECORD ALTERED |
| V10 | Revoked with intact integrity | REVOKED with details |
| V11 | Revoked and row mutated | REVOKED, no details, log has `integrityOk` false |
| V12 | RPC timeout or node stopped | HTTP 502 `LEDGER_UNAVAILABLE`, never NOT FOUND |
| V13 | Wrong contract address (no code) | health fails, verify returns 500 `LEDGER_MISCONFIGURED`, never NOT FOUND |
| V14 | Wrong chain id at startup | startup check fails |
| V15 | Exact PDF upload | VERIFIED |
| V16 | PDF with one flipped byte | FILE CHANGED |
| V17 | PDF re saved by another tool (for example `qpdf`) | FILE CHANGED |
| V18 | PDF hash in the database differs from the chain `pdfHash` | RECORD ALTERED |
| V19 | Empty file, wrong type, oversize | 400 or 413, no verdict |
| V20 | Schema test on every response | `salt`, `pdfPath` and data hashes never appear |
| V21 | Lowercase code with spaces | same result as the normalized code |
| V22 | Verification log failure | response unaffected |

### End to end (E)
| ID | Case | Expected |
|---|---|---|
| E1 | Issue, download PDF, upload it | VERIFIED |
| E2 | Flip one byte of that PDF, upload | FILE CHANGED |
| E3 | Revoke, then verify by code and by PDF | REVOKED both times |
| E4 | Run the whole integration and end to end suite on Sepolia | all pass |

---

## 8. Build order with checkpoints

**Phase 0: scaffold.** Monorepo, TypeScript config, Jest, `.gitattributes`, `docker-compose.yml`, CI script that runs all tests.
Checkpoint: `pnpm test` runs and passes an empty suite.

**Phase 1: pure core library** (`packages/core`). Verification code, canonical hashing, PDF hash helper, golden vectors file, property tests.
Checkpoint: K1 to K6 and H1 to H12, H15, H16 pass. Golden vectors match. Report the output of the independent Python cross check.

**Phase 2: contract** (`packages/contracts`). Contract, tests, deploy script, coverage.
Checkpoint: C1 to C16 pass with 100 percent branch coverage.

**Phase 3: ledger gateway.** Gateway, error classes, nonce queue, health check, tests against a local node.
Checkpoint: V12 to V14 pass. Concurrent sends do not collide.

**Phase 4: database, PDF and issue flow.** Prisma schema and migration (with the partial index), PDF builder and storage, issuance service, reconciler.
Checkpoint: I1 to I14, H13, H14 pass, including the kill and restart test (I7).

**Phase 5: verification, revoke, reissue.** Verification service, controllers, auth guard, seed script.
Checkpoint: V1 to V22, R1 to R5 pass.

**Phase 6: minimal web pages.** Login, registrar page (issue form, list, revoke, reissue, download), verify page (code box and PDF upload), `/verify/[code]` page.
Checkpoint: E1 to E3 pass by hand and as automated tests.

**Phase 7: Sepolia.** Deploy to Sepolia, set `CHAIN_ID` and `CONFIRMATIONS`, rerun everything.
Checkpoint: E4 passes. Record timings for the report: 95th percentile of verify by code and by PDF over 50 runs, plus the hardware and network used.

---

## 9. Definition of done

- Every row in Section 7 has a passing, named test.
- Golden vectors reproduce in two languages.
- The full suite is green on a local node and on Sepolia.
- Killing the API, the database or the RPC at any step never produces a wrong VERIFIED, never loses an issued certificate, and never leaves a row stuck forever.
- `GET /api/health` reports a misconfigured contract address or chain id clearly.
- README documents local run, Sepolia run, environment variables, and the policy decisions in Section 4.

---

## 10. Extension points and post MVP roadmap

Design the MVP so these can be added without rewrites:

1. **Graduate portal and account creation at issuance.** Easy. Add a `GRADUATE` role and `ownerUserId` on `Certificate`.
2. **Image upload with QR decoding and OCR reading of the printed code.** Medium. Keep it behind an interface `CodeReader { readCode(image: Buffer): Promise<string | null> }` that returns a code or nothing, implemented later by a small Python FastAPI service (OpenCV QR decode, then Tesseract on the printed code). All verdict logic stays in `VerificationService`. The check character already turns misreads into UNREADABLE instead of wrong answers.
3. **Hardening.** Rate limiting, CSRF, cookie sessions, upload limits for images.
4. **Optional name hint from OCR text.** Informational only, not part of pass or fail.
5. **Batch issuance.** Needs a new contract version (Merkle root). This is why each row stores `contractAddress` and `chainId`, and why the gateway accepts an optional contract address.
6. **Automatic comparison of printed name, degree and date in photos.** Hard, accuracy uncertain.
7. **Verifiable Credential export, student information system integration, mainnet or Layer 2 or permissioned chain.**

---

## 11. Differences from proposal document v3 (reconcile later)

| Topic | Document v3 says | This plan |
|---|---|---|
| Chain record present but database row missing | NOT FOUND | RECORD ALTERED |
| Hash format | `SHA256` of canonical fields plus salt | adds `schemaVersion` inside the payload and a `UOGCERT:v1|` domain tag |
| Open certificates per student and degree | not specified | at most one ANCHORING or ACTIVE (partial unique index) |
| Reconciliation of database and chain | not described | reconciler job plus `retryAnchor` |
| Contract address per certificate | not stored | `contractAddress` and `chainId` stored per row |
| Graduation date | `DATE` column | string `YYYY-MM-DD` to avoid timezone shifts |
| Graduate portal, image upload, OCR | in the proposal | deferred past the MVP |
| Verification log | planned | written best effort, includes `integrityOk` |
| PDF names | not specified | Latin script only in the MVP PDF, full Unicode in hashing |

---

## 12. Quick reference

- Six verdicts: VERIFIED, REVOKED, NOT FOUND, FILE CHANGED, RECORD ALTERED, UNREADABLE.
- Statuses: ANCHORING, ACTIVE, REVOKED, FAILED.
- Hash prefix and format: `UOGCERT:v1|`, `0x` plus 64 lowercase hex.
- Never: treat RPC errors as not found, cache revocation, regenerate PDFs, use local time in hashing, expose the salt, put personal data on chain.
