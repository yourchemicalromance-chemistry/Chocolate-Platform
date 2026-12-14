CREATE TYPE "SexualOrientation" AS ENUM (
  'HETEROSEXUAL',
  'GAY',
  'LESBIAN',
  'BISEXUAL',
  'PANSEXUAL',
  'ASEXUAL',
  'QUEER',
  'QUESTIONING',
  'ANOTHER',
  'PREFER_NOT_TO_SAY'
);

ALTER TABLE "Profile"
ADD COLUMN "sexualOrientation" "SexualOrientation";

ALTER TABLE "ProfilePrivacySetting"
ADD COLUMN "showSexualOrientation" BOOLEAN NOT NULL DEFAULT false;
