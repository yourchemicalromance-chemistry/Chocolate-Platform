CREATE INDEX "Profile_displayName_normalized_prefix_idx"
ON "Profile" (
  lower(btrim(regexp_replace("displayName", '[[:space:]]+', ' ', 'g'))) text_pattern_ops
)
WHERE "displayName" IS NOT NULL AND "completedAt" IS NOT NULL;
