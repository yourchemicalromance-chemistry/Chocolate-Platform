-- Add independent Area Exclusion zones while preserving the legacy single-zone
-- columns. Existing settings, including disabled/incomplete legacy entries,
-- are copied as a 5 km zone and remain available in ProfilePrivacySetting.
CREATE TABLE "AreaExclusionZone" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "areaLabel" VARCHAR(120),
  "location" geography(Point, 4326),
  "radiusKm" INTEGER NOT NULL DEFAULT 5,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AreaExclusionZone_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AreaExclusionZone_radiusKm_check" CHECK ("radiusKm" BETWEEN 1 AND 25),
  CONSTRAINT "AreaExclusionZone_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AreaExclusionZone_userId_idx" ON "AreaExclusionZone"("userId");
CREATE INDEX "AreaExclusionZone_location_gix" ON "AreaExclusionZone" USING GIST ("location");

INSERT INTO "AreaExclusionZone" ("id", "userId", "areaLabel", "location", "radiusKm", "createdAt", "updatedAt")
SELECT gen_random_uuid(), "userId", "excludedArea", "excludedLocation", 5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "ProfilePrivacySetting"
WHERE "areaExclusionEnabled" = true
   OR "excludedArea" IS NOT NULL
   OR "excludedLocation" IS NOT NULL;
