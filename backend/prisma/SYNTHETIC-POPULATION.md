# CHOCOLATE MVP population v1

`seed-choc500-v1.mjs` deterministically produces 500 profiles under the internal batch ID `choc500-v1`: 280 `Woman`, 220 `Man`, ages 18–45, and locations in Delhi and Ghaziabad. Names, biographies, prompts, profile attributes, meeting preferences, and discovery modes are generated locally from curated data. IDs and `syntheticRefId` values are stable for the batch.

`npm run seed:choc500:export` writes the profile source manifest to `prisma/generated-data/choc500-v1/profiles.json` without loading database credentials or connecting to the database. It records all profile fields and three pending photo slots for each account. The profile fields are onboarding-valid; `completedAt` remains null until the required photos are generated and attached.

## Portrait inputs

The seeder requires 1,500 distinct, licensed or generated WebP portraits in `prisma/seed-assets/choc500-v1/`, with one folder per reference and three files per folder. For example, `prisma/seed-assets/choc500-v1/choc500-v1-001/choc500-v1-001_01.webp`. Each must be between 300 and 2048 pixels per side and under 12 MB. Add `manifest.json` with one entry per image:

```json
{
  "batch": "choc500-v1",
  "version": 1,
  "photos": [
    {
      "ref": "choc500-v1-001",
      "slot": 1,
      "file": "choc500-v1-001/choc500-v1-001_01.webp",
      "sha256": "<sha256 of the exact file>",
      "provenance": "generated",
      "generator": "<generation tool and model>"
    }
  ]
}
```

Licensed entries use `"provenance":"licensed"` and must also include `license`, `source`, and `attribution`. The seeder checks all 1,500 reference/slot pairs, file paths, checksums, provenance records, and unique image hashes before database writes.

## Safe commands

From `backend/`:

- `npm run seed:choc500:check` validates the deterministic population generator without a database connection.
- `npm run seed:choc500:dry-run` checks portrait inputs and collisions against Aiven without changing data.
- `npm run seed:choc500` performs the idempotent seed. It refuses non-Aiven hosts and any collision with an account outside this exact batch.

The seeder writes only deterministic accounts tagged with this batch. It does not delete rows, send emails or OTPs, create payments, contact a verification provider, or change existing genuine users. Age-verification rows are marked as eligibility fixtures with `provider=synthetic-fixture-v1`; public profile details report these accounts as unverified. The discovery query still requires the normal `VERIFIED` + ready interview fixture and ready profile photo conditions.

The discovery feed returns only the literal `cardMarker: "Ⓢ"` for these accounts. Internal marker fields and provenance remain in the database and are not included in public API payloads. The marker is omitted from profile-detail responses.
