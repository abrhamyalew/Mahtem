# Blockchain Based Academic Certificate Verification System (`cert-verify`)

Final year project at the University of Gondar (Faculty of Informatics, Department of Information Technology).

This system issues tamper-evident academic certificates as deterministic A4 PDFs, anchors a salted canonical field fingerprint (`dataHash`) and raw PDF byte fingerprint (`pdfHash`) on an EVM blockchain (`CertificateRegistry.sol`) keyed by `certId = keccak256(utf8(normalizedCode))`, and verifies certificates via verification code, QR URL, or raw PDF upload.

> **Architecture tradeoff:** No personal data is stored on chain. The blockchain guarantees integrity and permanent revocation status, while readable graduate details reside off chain in PostgreSQL.

---

## Repository Structure

* `packages/shared`: `Verdict`, `RevokeReasonCode`, `CertStatus`, `ErrorCode`, and `VerificationResult` types.
* `packages/core`: Pure zero-I/O verification code generator/normalizer, canonical field validator, domain-tagged SHA256 hashing (`UOGCERT:v1|`), and golden vectors.
* `packages/contracts`: `CertificateRegistry.sol` (OpenZeppelin v5 `AccessControl`), Hardhat tests, `solidity-coverage`, and deploy script.
* `packages/api`: NestJS API, Prisma + PostgreSQL 16 schema and partial unique index migration, `LedgerGateway` with `NonceQueue`, `PdfBuilder`, `PdfStorage`, `IssuanceService`, `ReconcilerService`, `VerificationService`, and JWT auth.
* `packages/web`: Minimal Next.js App Router UI (`/verify`, `/verify/[code]`, `/login`, `/registrar`) proxying `/api/*` to the NestJS API.
* `scripts/cross-check-vectors.py`: Independent Python `hashlib` verification of all golden vectors.
* `scripts/smoke-kill.ps1`: Helper checklist for manual process-kill recovery verification.

---

## Policy Decisions

* **Verification code:** 10-character Crockford Base32 (`0-9`, `A-Z` excluding `I`, `L`, `O`, `U`), 9 random symbols + 1 odd-weighted mod 32 check symbol.
* **Revocation authority:** Any `ISSUER_ROLE` holder can permanently revoke any issued certificate. Certificates issued by a later-removed issuer remain readable and revocable by active issuers.
* **Admin role warning:** `DEFAULT_ADMIN_ROLE` manages `ISSUER_ROLE`. Renouncing `DEFAULT_ADMIN_ROLE` permanently freezes role management.
* **Verdict precedence:** On-chain `isRevoked` always yields `REVOKED`. Off-chain integrity mismatches yield `RECORD ALTERED` (or `REVOKED` without details when already revoked, logging `integrityOk = false`).
* **Duplicate & reissue rules:** PostgreSQL partial unique index enforces at most one `ANCHORING` or `ACTIVE` certificate per (`studentId`, `degreeTitle`). A `REVOKED` certificate can be reissued at most once (`replacesId` unique).
* **PDF policy:** Latin WinAnsi fonts only in MVP PDFs (full Unicode hashing is tested in `packages/core`). Stored PDFs are served byte-identical and never regenerated after issuance.

---

## Environment Variables (`.env`)

Copy `.env.example` to `.env`:

| Variable | Default / Example | Purpose |
|---|---|---|
| `API_PORT` | `3001` | NestJS listen port |
| `API_INTERNAL_URL` | `http://127.0.0.1:3001` | Next.js `/api/*` rewrite target |
| `CORS_ORIGIN` | `http://localhost:3000` | Allowed browser origin |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/certverify` | PostgreSQL connection string |
| `RPC_URL` | `http://127.0.0.1:8545` | JSON-RPC endpoint (Hardhat or Sepolia) |
| `CHAIN_ID` | `31337` | `31337` local Hardhat, `11155111` Sepolia |
| `CONTRACT_ADDRESS` | *(from deploy output)* | Deployed `CertificateRegistry` address |
| `ISSUER_PRIVATE_KEY` | *(wallet private key)* | Signer wallet holding `ISSUER_ROLE` |
| `CONFIRMATIONS` | `1` | `1` for local Hardhat automining, `2` for Sepolia |
| `MIN_BALANCE_WEI` | `10000000000000000` | Low-balance startup/health warning threshold |
| `JWT_SECRET` | `change-me` | JWT signing secret (change outside local dev) |
| `PDF_DIR` | `./storage/pdfs` | Directory for generated PDF files |
| `VERIFY_BASE_URL` | `http://localhost:3000` | Base URL encoded into QR codes |
| `MAX_PDF_BYTES` | `5242880` | Maximum uploaded PDF size (5 MB) |
| `SEED_REGISTRAR_EMAIL` | `registrar@example.test` | Seeded registrar login email |
| `SEED_REGISTRAR_PASSWORD` | `change-me` | Seeded registrar login password |

---

## Local Run

1. Install dependencies and build shared/core/contracts:
   ```bash
   pnpm install
   pnpm build
   ```
2. Start PostgreSQL and local Hardhat node (in separate terminals):
   ```bash
   docker compose up -d
   pnpm --filter @cert-verify/contracts node
   ```
3. Deploy the contract to localhost and copy the printed `contractAddress` into `.env`:
   ```bash
   pnpm --filter @cert-verify/contracts deploy:local
   ```
4. Set `ISSUER_PRIVATE_KEY` in `.env` (use Hardhat Account #0 or Account #1 matching `deploy.ts` `ISSUER_ADDRESS`), then run migrations and seed the registrar user:
   ```bash
   pnpm --filter @cert-verify/api prisma:migrate
   pnpm --filter @cert-verify/api seed
   ```
5. Start API (`:3001`) and Web UI (`:3000`):
   ```bash
   pnpm --filter @cert-verify/api start:dev
   pnpm --filter @cert-verify/web dev
   ```
6. Open `http://localhost:3000/verify` for public verification or `http://localhost:3000/login` for the registrar workspace.

---

## Sepolia Run

1. Configure `.env` with `RPC_URL`, `ISSUER_PRIVATE_KEY` (funded with Sepolia ETH), `CHAIN_ID=11155111`, and `CONFIRMATIONS=2`.
2. Deploy to Sepolia:
   ```bash
   pnpm --filter @cert-verify/contracts deploy:sepolia
   ```
3. Copy `contractAddress` from `packages/contracts/deployments/sepolia.json` into `.env` as `CONTRACT_ADDRESS`.
4. Run `prisma:migrate` and `seed` against your database, then start the API and web app.
5. **Redeploy warning:** Deploying a new contract creates an empty on-chain registry. Re-seed demo certificates after changing `CONTRACT_ADDRESS`.
6. **Stuck transaction recovery:** If a Sepolia transaction remains pending past 15 minutes (`STUCK_PENDING_TX`), clear or replace the stuck nonce `N` with a higher-fee transaction at the same nonce before calling `retry-anchor`, otherwise subsequent nonces (`N+1`) wait behind nonce `N`.

---

## Running Tests

* Pure core unit & property tests (under both `UTC` and `Africa/Addis_Ababa`):
  ```bash
  pnpm --filter @cert-verify/core test
  python scripts/cross-check-vectors.py
  ```
* Smart contract tests and 100% branch coverage:
  ```bash
  pnpm --filter @cert-verify/contracts test
  pnpm --filter @cert-verify/contracts coverage
  ```
* API integration & E2E tests (requires PostgreSQL reachable via `DATABASE_URL` with migrations applied):
  ```bash
  pnpm --filter @cert-verify/api test
  ```
