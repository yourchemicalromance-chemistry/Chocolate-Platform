ALTER TABLE "User"
  ADD COLUMN "isSynthetic" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "syntheticBatchId" VARCHAR(80),
  ADD COLUMN "syntheticRefId" VARCHAR(120);

CREATE UNIQUE INDEX "User_syntheticRefId_key" ON "User"("syntheticRefId");
CREATE INDEX "User_syntheticBatchId_idx" ON "User"("syntheticBatchId");

ALTER TABLE "User"
  ADD CONSTRAINT "User_synthetic_marker_consistency_check"
  CHECK (
    ("isSynthetic" = false AND "syntheticBatchId" IS NULL AND "syntheticRefId" IS NULL)
    OR
    ("isSynthetic" = true AND "syntheticBatchId" IS NOT NULL AND "syntheticRefId" IS NOT NULL)
  );
