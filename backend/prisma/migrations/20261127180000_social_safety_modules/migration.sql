ALTER TYPE "AccountStatus" ADD VALUE IF NOT EXISTS 'SUSPENDED';
ALTER TABLE "Profile" ADD COLUMN "promptAnswer" VARCHAR(300);

CREATE TYPE "MatchStatus" AS ENUM ('ACTIVE', 'UNMATCHED');
CREATE TYPE "NotificationType" AS ENUM ('LIKE', 'SUPER_LIKE', 'MATCH');
CREATE TYPE "UserReportCategory" AS ENUM ('HARASSMENT', 'FAKE_PROFILE', 'INAPPROPRIATE_CONTENT', 'UNDERAGE', 'SPAM', 'SAFETY_CONCERN', 'OTHER');
CREATE TYPE "UserReportStatus" AS ENUM ('PENDING', 'REVIEWING', 'RESOLVED', 'DISMISSED');
CREATE TYPE "ModerationActionType" AS ENUM ('SUSPEND', 'RESTORE');

CREATE TABLE "Match" (
  "id" UUID NOT NULL,
  "firstUserId" UUID NOT NULL,
  "secondUserId" UUID NOT NULL,
  "status" "MatchStatus" NOT NULL DEFAULT 'ACTIVE',
  "generation" INTEGER NOT NULL DEFAULT 1,
  "unmatchedBy" UUID,
  "unmatchedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Match_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Match_pair_order_check" CHECK ("firstUserId" < "secondUserId"),
  CONSTRAINT "Match_generation_positive_check" CHECK ("generation" > 0),
  CONSTRAINT "Match_firstUserId_fkey" FOREIGN KEY ("firstUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Match_secondUserId_fkey" FOREIGN KEY ("secondUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Match_unmatchedBy_fkey" FOREIGN KEY ("unmatchedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Match_firstUserId_secondUserId_generation_key" ON "Match"("firstUserId", "secondUserId", "generation");
CREATE INDEX "Match_firstUserId_status_updatedAt_idx" ON "Match"("firstUserId", "status", "updatedAt");
CREATE INDEX "Match_secondUserId_status_updatedAt_idx" ON "Match"("secondUserId", "status", "updatedAt");

CREATE TABLE "ProfileReactionHistory" (
  "id" UUID NOT NULL,
  "actorId" UUID NOT NULL,
  "targetId" UUID NOT NULL,
  "action" "ProfileReactionType" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProfileReactionHistory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProfileReactionHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProfileReactionHistory_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ProfileReactionHistory_actorId_targetId_createdAt_idx" ON "ProfileReactionHistory"("actorId", "targetId", "createdAt");
CREATE INDEX "ProfileReactionHistory_targetId_action_createdAt_idx" ON "ProfileReactionHistory"("targetId", "action", "createdAt");

CREATE TABLE "Notification" (
  "id" UUID NOT NULL,
  "recipientId" UUID NOT NULL,
  "actorId" UUID,
  "matchId" UUID,
  "type" "NotificationType" NOT NULL,
  "dedupeKey" VARCHAR(180) NOT NULL,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Notification_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "Notification_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Notification_recipientId_dedupeKey_key" ON "Notification"("recipientId", "dedupeKey");
CREATE INDEX "Notification_recipientId_readAt_createdAt_idx" ON "Notification"("recipientId", "readAt", "createdAt");

CREATE TABLE "UserBlock" (
  "blockerId" UUID NOT NULL,
  "blockedId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserBlock_pkey" PRIMARY KEY ("blockerId", "blockedId"),
  CONSTRAINT "UserBlock_not_self_check" CHECK ("blockerId" <> "blockedId"),
  CONSTRAINT "UserBlock_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "UserBlock_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "UserBlock_blockedId_blockerId_idx" ON "UserBlock"("blockedId", "blockerId");

CREATE TABLE "UserReport" (
  "id" UUID NOT NULL,
  "reporterId" UUID NOT NULL,
  "reportedId" UUID NOT NULL,
  "reviewerId" UUID,
  "category" "UserReportCategory" NOT NULL,
  "description" VARCHAR(1000),
  "status" "UserReportStatus" NOT NULL DEFAULT 'PENDING',
  "moderationNote" VARCHAR(2000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UserReport_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UserReport_not_self_check" CHECK ("reporterId" <> "reportedId"),
  CONSTRAINT "UserReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "UserReport_reportedId_fkey" FOREIGN KEY ("reportedId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "UserReport_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "UserReport_reporterId_createdAt_idx" ON "UserReport"("reporterId", "createdAt");
CREATE INDEX "UserReport_reportedId_status_createdAt_idx" ON "UserReport"("reportedId", "status", "createdAt");

CREATE TABLE "ModerationAction" (
  "id" UUID NOT NULL,
  "actorId" UUID,
  "targetId" UUID NOT NULL,
  "reportId" UUID,
  "action" "ModerationActionType" NOT NULL,
  "reason" VARCHAR(1000) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ModerationAction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ModerationAction_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ModerationAction_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ModerationAction_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "UserReport"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ModerationAction_targetId_createdAt_idx" ON "ModerationAction"("targetId", "createdAt");
CREATE INDEX "ModerationAction_actorId_createdAt_idx" ON "ModerationAction"("actorId", "createdAt");

-- Retain the current reaction state as the initial immutable history entry.
INSERT INTO "ProfileReactionHistory" ("id", "actorId", "targetId", "action", "createdAt")
SELECT gen_random_uuid(), "actorId", "targetId", "action", "createdAt"
FROM "ProfileReaction";

-- Preserve legacy mutual Likes as real matches, while excluding every synthetic account.
INSERT INTO "Match" ("id", "firstUserId", "secondUserId", "status", "generation", "createdAt", "updatedAt")
SELECT gen_random_uuid(), LEAST(a."actorId", a."targetId"), GREATEST(a."actorId", a."targetId"), 'ACTIVE', 1,
       MAX(GREATEST(a."createdAt", b."createdAt")), MAX(GREATEST(a."createdAt", b."createdAt"))
FROM "ProfileReaction" a
JOIN "ProfileReaction" b ON b."actorId" = a."targetId" AND b."targetId" = a."actorId"
JOIN "User" first_user ON first_user."id" = a."actorId"
JOIN "User" second_user ON second_user."id" = a."targetId"
WHERE a."action" IN ('LIKE', 'SUPER_LIKE') AND b."action" IN ('LIKE', 'SUPER_LIKE')
  AND first_user."isSynthetic" = false AND second_user."isSynthetic" = false
  AND NOT EXISTS (SELECT 1 FROM "ProfileReaction" p WHERE p."actorId" = a."actorId" AND p."targetId" = a."targetId" AND p."action" = 'PASS')
  AND NOT EXISTS (SELECT 1 FROM "ProfileReaction" p WHERE p."actorId" = a."targetId" AND p."targetId" = a."actorId" AND p."action" = 'PASS')
GROUP BY LEAST(a."actorId", a."targetId"), GREATEST(a."actorId", a."targetId")
ON CONFLICT ("firstUserId", "secondUserId", "generation") DO NOTHING;
