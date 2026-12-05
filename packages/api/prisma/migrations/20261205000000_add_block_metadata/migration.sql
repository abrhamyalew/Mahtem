ALTER TABLE "Certificate"
  ADD COLUMN "blockNumber" INTEGER,
  ADD COLUMN "blockHash" TEXT,
  ADD COLUMN "revokeTxHash" TEXT,
  ADD COLUMN "revokeBlockNumber" INTEGER;
