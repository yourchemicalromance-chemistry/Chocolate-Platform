-- Keep existing reaction, match, and notification rows unchanged. CHOCOLATE is
-- a new action; legacy SUPER_LIKE rows remain historical records.
ALTER TYPE "ProfileReactionType" ADD VALUE IF NOT EXISTS 'CHOCOLATE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CHOCOLATE';
