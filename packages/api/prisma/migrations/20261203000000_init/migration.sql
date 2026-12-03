CREATE TYPE "Role" AS ENUM ('REGISTRAR');
CREATE TYPE "CertStatus" AS ENUM ('ANCHORING', 'ACTIVE', 'REVOKED', 'FAILED');
CREATE TYPE "VerifyMethod" AS ENUM ('CODE', 'LINK', 'PDF');

CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'REGISTRAR',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL,
    "verificationCode" TEXT NOT NULL,
    "certIdHash" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "graduateName" TEXT NOT NULL,
    "degreeTitle" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "graduationDate" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "salt" TEXT NOT NULL,
    "dataHash" TEXT NOT NULL,
    "pdfHash" TEXT NOT NULL,
    "pdfPath" TEXT NOT NULL,
    "txHash" TEXT,
    "chainId" INTEGER NOT NULL,
    "contractAddress" TEXT NOT NULL,
    "status" "CertStatus" NOT NULL,
    "failureReason" TEXT,
    "revokeReason" TEXT,
    "issuedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "replacesId" TEXT,
    "issuedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Certificate_verificationCode_key" ON "Certificate"("verificationCode");
CREATE UNIQUE INDEX "Certificate_certIdHash_key" ON "Certificate"("certIdHash");
CREATE UNIQUE INDEX "Certificate_pdfHash_key" ON "Certificate"("pdfHash");
CREATE UNIQUE INDEX "Certificate_replacesId_key" ON "Certificate"("replacesId");

CREATE UNIQUE INDEX "one_open_cert_per_student_degree"
  ON "Certificate" ("studentId", "degreeTitle")
  WHERE status IN ('ANCHORING', 'ACTIVE');

ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_replacesId_fkey"
  FOREIGN KEY ("replacesId") REFERENCES "Certificate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_issuedById_fkey"
  FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "VerificationLog" (
    "id" TEXT NOT NULL,
    "certificateId" TEXT,
    "method" "VerifyMethod" NOT NULL,
    "verdict" TEXT NOT NULL,
    "integrityOk" BOOLEAN,
    "latencyMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VerificationLog_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "VerificationLog" ADD CONSTRAINT "VerificationLog_certificateId_fkey"
  FOREIGN KEY ("certificateId") REFERENCES "Certificate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
