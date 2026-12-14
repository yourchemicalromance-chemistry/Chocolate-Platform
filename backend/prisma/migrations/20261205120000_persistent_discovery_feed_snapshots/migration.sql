CREATE TABLE "DiscoveryFeedSnapshot" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "mode" VARCHAR(20) NOT NULL,
    "filterFingerprint" VARCHAR(64) NOT NULL,
    "scoreVersion" VARCHAR(40) NOT NULL,
    "orderedItems" JSONB NOT NULL,
    "filterInputs" JSONB NOT NULL,
    "pageSize" INTEGER NOT NULL,
    "positionOrdinal" INTEGER NOT NULL DEFAULT 0,
    "positionRevision" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "idempotencyKey" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DiscoveryFeedSnapshot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DiscoveryFeedSnapshot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DiscoveryFeedSnapshot_userId_idempotencyKey_key"
    ON "DiscoveryFeedSnapshot"("userId", "idempotencyKey");
CREATE INDEX "DiscoveryFeedSnapshot_userId_mode_active_updatedAt_idx"
    ON "DiscoveryFeedSnapshot"("userId", "mode", "active", "updatedAt");

CREATE TABLE "DiscoveryFeedSnapshotPage" (
    "id" UUID NOT NULL,
    "snapshotId" UUID NOT NULL,
    "requestKey" VARCHAR(64) NOT NULL,
    "startOrdinal" INTEGER NOT NULL,
    "nextOrdinal" INTEGER NOT NULL,
    "profileIds" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscoveryFeedSnapshotPage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DiscoveryFeedSnapshotPage_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "DiscoveryFeedSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DiscoveryFeedSnapshotPage_snapshotId_requestKey_key"
    ON "DiscoveryFeedSnapshotPage"("snapshotId", "requestKey");
CREATE INDEX "DiscoveryFeedSnapshotPage_snapshotId_startOrdinal_idx"
    ON "DiscoveryFeedSnapshotPage"("snapshotId", "startOrdinal");

CREATE TABLE "DiscoveryFeedSnapshotCursor" (
    "snapshotId" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "nextOrdinal" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscoveryFeedSnapshotCursor_pkey" PRIMARY KEY ("snapshotId", "tokenHash"),
    CONSTRAINT "DiscoveryFeedSnapshotCursor_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "DiscoveryFeedSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "DiscoveryFeedSnapshotCursor_snapshotId_nextOrdinal_idx"
    ON "DiscoveryFeedSnapshotCursor"("snapshotId", "nextOrdinal");
