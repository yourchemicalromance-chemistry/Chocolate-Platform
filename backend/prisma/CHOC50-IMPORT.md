# CHOCOLATE `choc50-v1` import

This importer maps the reviewed 50-profile manifest and its 100 JPEGs to the existing `User`, `Profile`, discovery preference, `MediaAsset`, and `ProfilePhoto` records. It uses the existing `photos/<userId>/<assetId>.jpg` media-storage layout and does not define a new media service.

The manifest's descriptive dating goals map to the API's existing allowed intent values: `Long-term relationship` and `Meaningful connection` to `serious`, `Companionship` to `casual`, and `Taking it slowly` to `exploring`. The original manifest is not modified.

## Local dry run

From `backend/`:

```sh
npm run import:choc50:dry-run
```

The default manifest is `../profiles-choc50-v1.json`; each manifest photo `relativePath` is resolved from the project root. The dry run makes no database connection and no writes. It validates the batch ID, exact profile/gender/city counts, IDs and contact uniqueness, ages, profile fields, discovery preferences, safe photo paths, JPEG signatures/dimensions, image hashes, and two-photo ordering/main-photo mapping.

For another extracted source tree, pass `--manifest=... --photos-root=...` directly to the script. `photos-root` is the directory beneath which the manifest's `relativePath` values resolve.

## Guarded imports

The isolated-test path remains restricted to `CHOCOLATE_IMPORT_TARGET=isolated-test` plus `CHOCOLATE_TEST_DATABASE_URL`; only local test hosts and test-named databases are accepted. It never falls back to `DATABASE_URL`.

The separate production path requires `CHOCOLATE_IMPORT_TARGET=production` and the exact confirmation `CHOCOLATE_PRODUCTION_CONFIRMATION=choc50-v1@chocolate-postgres-chemicalromance2026.i.aivencloud.com/defaultdb`. It loads `DATABASE_URL` privately from `backend/.env`, pins the exact Aiven hostname and `defaultdb`, and connects using `backend/ca.pem` with certificate verification enabled. It drops root to the media owner UID 1000 before connecting or writing. The isolated-test host checks are unchanged. Neither path runs migrations.

The import is one transaction, rejects account, media, and verification identity collisions and partial existing batches, writes no credentials for synthetic accounts, and compares a before/after fingerprint of genuine accounts. Repeating a complete matching import is a read-only no-op. Existing media files are never overwritten or permission-adjusted; deterministic storage paths containing different bytes cause a refusal. The importer checks media quota, final counts, discovery eligibility and file hashes, and rolls back database work and only files created by this import on failure.

Synthetic age-review eligibility uses the existing explicitly marked `synthetic-fixture-v1` record convention. It creates no video file, sends nothing to a provider, and exposes synthetic profiles as unverified through the existing API. The discovery SQL, eligibility gates, privacy filters, reaction behavior, and access tiers are unchanged. Only the feed's existing `cardMarker: "Ⓢ"` identifies these accounts publicly; batch/reference markers remain internal.

## Production procedure

From `backend/`, check status first with `npx prisma migrate status`. If the synthetic-marker migration is the only pending migration, deploy it with `npx prisma migrate deploy`; if anything else is pending, stop and review. Then run the import with the pinned production confirmation above. The importer itself refuses to start if the marker migration is absent.

The production import requires the existing `/srv/chocolate-media` volume to be mounted and writable by UID 1000. It never deploys or restarts the API service.
