// Import the reviewed CHOCOLATE choc50-v1 profile batch.
// Safe default: local-only validation, no database connection.
// Apply requires an explicit isolated-test or production target.
//   node prisma/import-choc50-v1.mjs --dry-run
//   CHOCOLATE_IMPORT_TARGET=isolated-test CHOCOLATE_TEST_DATABASE_URL=... node prisma/import-choc50-v1.mjs --apply
//   CHOCOLATE_IMPORT_TARGET=production CHOCOLATE_PRODUCTION_CONFIRMATION=choc50-v1@chocolate-postgres-chemicalromance2026.i.aivencloud.com/defaultdb node prisma/import-choc50-v1.mjs --apply
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const { Pool } = pg;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BATCH = 'choc50-v1';
const TOTAL = 50;
const PHOTO_COUNT = 100;
const DATABASE_DATING_INTENT = Object.freeze({
  'Long-term relationship': 'serious',
  'Meaningful connection': 'serious',
  Companionship: 'casual',
  'Taking it slowly': 'exploring',
});
const AGE_REFERENCE = '2026-11-27';
const PRODUCTION_HOST = 'chocolate-postgres-chemicalromance2026.i.aivencloud.com';
const PRODUCTION_DATABASE = 'defaultdb';
const PRODUCTION_CONFIRMATION = `${BATCH}@${PRODUCTION_HOST}/${PRODUCTION_DATABASE}`;
const DEFAULT_MANIFEST = resolve(ROOT, 'profiles-choc50-v1.json');
const DEFAULT_PHOTO_ROOT = ROOT;
const ALLOWED_MODES = new Set(['algorithmic', 'browse', 'kismat']);
const ALLOWED_RADII = new Set([5, 10, 25, 50, 100]);
const ALLOWED_CITIES = new Set(['Delhi', 'Ghaziabad']);

function fail(message) { throw new Error(message); }
function sha256(value) { return createHash('sha256').update(value).digest('hex'); }
function deterministicUuid(key) {
  const bytes = createHash('sha256').update(`${BATCH}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function calculateAge(dob, reference = AGE_REFERENCE) {
  const [year, month, day] = dob.split('-').map(Number);
  const [refYear, refMonth, refDay] = reference.split('-').map(Number);
  let age = refYear - year;
  if (refMonth < month || (refMonth === month && refDay < day)) age -= 1;
  return age;
}
function photoDimensionsJpeg(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) {
    fail('A mapped photo is not a complete JPEG file.');
  }
  const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if (sof.has(marker)) {
      if (length < 7) break;
      return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
    }
    offset += length;
  }
  fail('A mapped JPEG has no valid frame dimensions.');
}
function requiredString(value, label) {
  if (typeof value !== 'string' || !value.trim()) fail(`${label} is required.`);
  return value.trim();
}
function validateManifest(document) {
  if (document.syntheticBatchId !== BATCH || document.manifestVersion !== 1) fail('Manifest batch/version does not match choc50-v1.');
  if (document.ageReferenceDate !== AGE_REFERENCE) fail(`Manifest age reference must be ${AGE_REFERENCE}.`);
  if (!Array.isArray(document.profiles) || document.profiles.length !== TOTAL) fail('Manifest must contain exactly 50 profiles.');
  const expectedDistribution = { total: TOTAL, women: 28, men: 22 };
  if (JSON.stringify(document.distribution) !== JSON.stringify(expectedDistribution)) fail('Manifest gender distribution must be 28 women and 22 men.');

  const seen = { ids: new Set(), refs: new Set(), emails: new Set(), mobiles: new Set(), photoHashes: new Set(), photoPaths: new Set() };
  const counts = { women: 0, men: 0, Delhi: 0, Ghaziabad: 0 };
  const profiles = [];
  for (const [index, item] of document.profiles.entries()) {
    const ref = requiredString(item.syntheticRefId, `profiles[${index}].syntheticRefId`);
    const user = item.user;
    const profile = item.profile;
    const discovery = item.discovery;
    const location = item.location;
    if (item.syntheticBatchId !== BATCH || user?.isSynthetic !== true || user.id !== item.userId || profile?.userId !== item.userId) fail(`${ref}: account/profile identity mapping is inconsistent.`);
    for (const [field, value] of [['user ID', item.userId], ['reference ID', ref], ['email', user.email], ['mobile', user.mobileNumber]]) {
      const set = field === 'user ID' ? seen.ids : field === 'reference ID' ? seen.refs : field === 'email' ? seen.emails : seen.mobiles;
      if (set.has(value)) fail(`${ref}: duplicate ${field}.`);
      set.add(value);
    }
    if (user.accountStatus !== 'ACTIVE' || user.emailVerified !== false || user.mobileVerified !== false || user.passwordHash) fail(`${ref}: synthetic account must remain active, unverified and non-loginable.`);
    const dob = requiredString(user.dateOfBirth, `${ref}.dateOfBirth`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || calculateAge(dob) < 18 || calculateAge(dob) > 45 || user.age !== calculateAge(dob)) fail(`${ref}: age/date-of-birth is inconsistent or outside 18–45.`);
    if (profile.dateOfBirth !== dob || profile.age !== user.age) fail(`${ref}: user and profile age fields do not match.`);
    if (profile.genderIdentity === 'Woman') counts.women += 1;
    else if (profile.genderIdentity === 'Man') counts.men += 1;
    else fail(`${ref}: gender identity must be Woman or Man for the declared batch distribution.`);
    if (!ALLOWED_CITIES.has(location?.city) || location.country !== 'India') fail(`${ref}: location must be Delhi or Ghaziabad, India.`);
    counts[location.city] += 1;
    const lat = Number(location.latitude);
    const lon = Number(location.longitude);
    const inDelhi = lat >= 28.4 && lat <= 28.9 && lon >= 76.8 && lon <= 77.4;
    const inGhaziabad = lat >= 28.5 && lat <= 28.9 && lon >= 77.2 && lon <= 77.6;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(location.city === 'Delhi' ? inDelhi : inGhaziabad)) fail(`${ref}: coordinates are outside the declared city bounds.`);
    requiredString(location.neighborhood, `${ref}.neighborhood`);
    for (const field of ['displayName', 'genderIdentity', 'bio', 'selectedPrompt']) requiredString(profile[field], `${ref}.profile.${field}`);
    if (profile.displayName.length > 30 || profile.bio.length > 300) fail(`${ref}: profile text exceeds existing schema limits.`);
    if (!profile.promptAnswer || !profile.bio.includes(profile.promptAnswer)) fail(`${ref}: prompt answer is not preserved in the existing bio field.`);
    for (const field of ['interestedIn', 'languages', 'interests', 'lifestyles', 'values', 'conversationStyles']) {
      if (!Array.isArray(profile[field]) || profile[field].length === 0 || profile[field].some(value => typeof value !== 'string' || !value.trim())) fail(`${ref}: ${field} must be a non-empty list of strings.`);
    }
    if (!discovery || !ALLOWED_MODES.has(discovery.mode) || !DATABASE_DATING_INTENT[discovery.intent] || !ALLOWED_RADII.has(discovery.nearbyRadiusKm) || !ALLOWED_RADII.has(discovery.searchRadiusKm) || discovery.discoverable !== true) fail(`${ref}: discovery preferences are incomplete or have an unsupported dating intent.`);
    const photos = item.photos?.items;
    if (!Array.isArray(photos) || photos.length !== 2) fail(`${ref}: exactly two photos are required.`);
    const validatedPhotos = [];
    for (const [slotIndex, photo] of photos.entries()) {
      const slot = slotIndex + 1;
      const expectedName = `${ref}__photo-0${slot}.jpg`;
      if (photo.slot !== slot || photo.position !== slotIndex || photo.isMain !== (slot === 1) || photo.filename !== expectedName || photo.format !== 'jpeg' || photo.mimeType !== 'image/jpeg' || photo.status !== 'generated') fail(`${ref}: photo slot/order/format metadata is invalid.`);
      const relativePath = requiredString(photo.relativePath, `${ref}.photoPath`);
      if (isAbsolute(relativePath) || relativePath.split(/[\\/]/).includes('..') || seen.photoPaths.has(relativePath)) fail(`${ref}: photo path is unsafe or duplicated.`);
      seen.photoPaths.add(relativePath);
      if (!/^[a-f0-9]{64}$/.test(photo.sha256 || '') || seen.photoHashes.has(photo.sha256)) fail(`${ref}: image hash is invalid or duplicated.`);
      seen.photoHashes.add(photo.sha256);
      validatedPhotos.push({ ...photo, sourcePath: resolve(ROOT, relativePath) });
    }
    profiles.push({ ref, user, profile, discovery, location: { ...location, latitude: lat, longitude: lon }, photos: validatedPhotos });
  }
  if (counts.women !== 28 || counts.men !== 22 || counts.Delhi !== 25 || counts.Ghaziabad !== 25 || seen.photoHashes.size !== PHOTO_COUNT) fail('Manifest distribution, locations or photograph uniqueness does not match the approved batch.');
  return { profiles, counts };
}
function parseArgs() {
  const args = process.argv.slice(2);
  if (args.includes('--apply') && args.includes('--dry-run')) fail('Choose either --apply or --dry-run.');
  const value = (name, fallback) => {
    const prefix = `--${name}=`;
    const entry = args.find(arg => arg.startsWith(prefix));
    return entry ? resolve(ROOT, entry.slice(prefix.length)) : fallback;
  };
  return { apply: args.includes('--apply'), manifestPath: value('manifest', DEFAULT_MANIFEST), photoRoot: value('photos-root', DEFAULT_PHOTO_ROOT) };
}
async function readPhotos(profiles) {
  const all = [];
  for (const profile of profiles) {
    for (const photo of profile.photos) {
      const source = resolve(photo.sourcePath);
      const rel = relative(resolve(ROOT), source);
      if (rel.startsWith(`..${sep}`) || rel === '..') fail(`${profile.ref}: photo path escapes the project root.`);
      const bytes = await readFile(source);
      const dimensions = photoDimensionsJpeg(bytes);
      const hash = sha256(bytes);
      if (dimensions.width !== 512 || dimensions.height !== 512 || hash !== photo.sha256 || bytes.length !== photo.sizeBytes) fail(`${profile.ref}: image bytes, dimensions or manifest checksum do not match.`);
      all.push({ profile, photo, bytes, dimensions, hash });
    }
  }
  return all;
}
function summarize(profiles, files, counts, apply) {
  return {
    mode: apply ? 'apply' : 'local-dry-run',
    databaseConnection: apply ? 'guarded isolated-test or pinned production target' : 'none',
    batch: BATCH,
    profiles: profiles.length,
    gender: { women: counts.women, men: counts.men },
    locations: { Delhi: counts.Delhi, Ghaziabad: counts.Ghaziabad },
    photographs: files.length,
    dimensions: '512x512',
    format: 'JPEG',
    uniqueImageHashes: new Set(files.map(file => file.hash)).size,
    totalPhotoBytes: files.reduce((sum, file) => sum + file.bytes.length, 0),
    mappedDatingIntents: Object.fromEntries(Object.entries(DATABASE_DATING_INTENT).map(([source, target]) => [source, target])),
    profileRelationsMapped: ['meeting preferences', 'languages', 'interests', 'lifestyles', 'values', 'conversation styles', 'dating intent', 'discovery mode', 'geolocation', 'search preference', 'two ordered ready photo assets'],
    verification: 'uses the existing explicitly marked synthetic eligibility fixture; public profile verification remains false',
    discoveryFilters: 'unchanged; production query still enforces adult, account, meeting, age-verification-fixture, ready-photo, privacy and location rules',
  };
}
function rows(values, columns) {
  const params = [];
  const sql = values.map(row => `(${columns.map(column => { params.push(row[column]); return `$${params.length}`; }).join(',')})`).join(',');
  return { params, sql };
}
async function insertMany(client, table, columns, values) {
  if (!values.length) return;
  const batch = rows(values, columns);
  const names = columns.map(name => `"${name}"`).join(',');
  await client.query(`INSERT INTO "${table}" (${names}) VALUES ${batch.sql}`, batch.params);
}
function assertIsolatedTarget() {
  if (process.env.CHOCOLATE_IMPORT_TARGET !== 'isolated-test') fail('Set CHOCOLATE_IMPORT_TARGET=isolated-test to enable the guarded test-database importer.');
  const raw = process.env.CHOCOLATE_TEST_DATABASE_URL;
  if (!raw) fail('CHOCOLATE_TEST_DATABASE_URL is required; DATABASE_URL is never used by this importer.');
  if (raw === process.env.DATABASE_URL) fail('Refusing a URL that matches DATABASE_URL.');
  const url = new URL(raw);
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', 'postgres-test']);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, '')).toLowerCase();
  if (!localHosts.has(url.hostname.toLowerCase()) || !databaseName.includes('test') || url.hostname.endsWith('.aivencloud.com')) {
    fail('Apply is restricted to a local isolated test host and a database name containing "test".');
  }
  return { raw, host: url.hostname, databaseName, ssl: undefined, target: 'isolated-test' };
}
async function assertProductionTarget() {
  if (process.env.CHOCOLATE_IMPORT_TARGET !== 'production') fail('Set CHOCOLATE_IMPORT_TARGET=production to enable the pinned Aiven importer.');
  if (process.env.CHOCOLATE_PRODUCTION_CONFIRMATION !== PRODUCTION_CONFIRMATION) fail('Production confirmation does not match the pinned batch and database target.');
  dotenv.config({ path: resolve(ROOT, 'backend/.env'), quiet: true });
  const raw = process.env.DATABASE_URL;
  if (!raw) fail('DATABASE_URL is unavailable; the production importer never prints or requests credentials.');
  const url = new URL(raw);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') fail('Production target must use PostgreSQL.');
  if (url.hostname !== PRODUCTION_HOST || databaseName !== PRODUCTION_DATABASE) fail('Production database does not match the pinned Aiven host and database.');
  const caPath = resolve(ROOT, 'backend/ca.pem');
  const ca = await readFile(caPath);
  // Avoid libpq URL SSL options weakening/overriding the explicit CA-verified pg TLS config.
  url.searchParams.delete('sslmode');
  url.searchParams.delete('ssl');
  return { raw: url.toString(), host: PRODUCTION_HOST, databaseName, ssl: { ca, rejectUnauthorized: true }, target: 'production' };
}
function dropToMediaOwner() {
  const uid = process.getuid?.();
  if (uid === 1000) return;
  if (uid !== 0 || typeof process.setuid !== 'function' || typeof process.setgid !== 'function') {
    fail('Apply must run as the backend media owner (UID 1000), or root so the importer can drop privileges to UID 1000.');
  }
  process.setgid(1000);
  process.setuid(1000);
}
async function verifySchema(client) {
  await client.query('SELECT PostGIS_Full_Version()');
  const migration = await client.query(`SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = $1 AND "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL LIMIT 1`, ['20261127120000_synthetic_user_markers']);
  if (!migration.rowCount) fail('Synthetic marker migration is not applied; the importer never runs migrations.');
  const requiredTables = ['User', 'Profile', 'ProfileMeetingPreference', 'ProfileLanguage', 'ProfileInterest', 'ProfileLifestyle', 'ProfileValue', 'ProfileConversationStyle', 'DatingIntentSelection', 'DiscoveryModeSelection', 'ProfileGeoLocation', 'DiscoverySearchPreference', 'MediaAsset', 'ProfilePhoto', 'VerificationSession', 'HumanVerification', 'MediaStorageQuota'];
  const result = await client.query(`SELECT count(*)::int AS count FROM pg_class WHERE relkind IN ('r','p') AND relname = ANY($1::text[])`, [requiredTables]);
  if (result.rows[0].count !== requiredTables.length) fail('Target database is missing required CHOCOLATE tables; no migration is run by this tool.');
}
async function findBatchState(client, profiles) {
  const ids = profiles.map(item => item.user.id);
  const emails = profiles.map(item => item.user.email);
  const mobiles = profiles.map(item => item.user.mobileNumber);
  const refs = profiles.map(item => item.ref);
  const collisions = await client.query(`SELECT "id","fullName","email","mobileNumber","dateOfBirth","isSynthetic","syntheticBatchId","syntheticRefId" FROM "User" WHERE "id" = ANY($1::uuid[]) OR "email" = ANY($2::text[]) OR "mobileNumber" = ANY($3::text[]) OR "syntheticRefId" = ANY($4::text[])`, [ids, emails, mobiles, refs]);
  const batch = await client.query(`SELECT "id","fullName","email","mobileNumber","dateOfBirth","isSynthetic","syntheticBatchId","syntheticRefId" FROM "User" WHERE "isSynthetic"=true AND "syntheticBatchId"=$1`, [BATCH]);
  return { collisions: collisions.rows, batchRows: batch.rows };
}
async function assertNoAssetCollision(client, profiles, files) {
  const photoAssetIds = files.map(file => deterministicUuid(`${file.profile.ref}:photo:${file.photo.slot}`));
  const verificationAssetIds = profiles.map(item => deterministicUuid(`${item.ref}:verification-asset`));
  const storageKeys = [
    ...files.map(file => `photos/${file.profile.user.id}/${deterministicUuid(`${file.profile.ref}:photo:${file.photo.slot}`)}.jpg`),
    ...profiles.map(item => `age-interviews/${item.user.id}/${deterministicUuid(`${item.ref}:verification-asset`)}.mp4`),
  ];
  const media = await client.query(`SELECT "id" FROM "MediaAsset" WHERE "id"=ANY($1::uuid[]) OR "id"=ANY($2::uuid[]) OR "storageKey"=ANY($3::text[])`, [photoAssetIds, verificationAssetIds, storageKeys]);
  const photoIds = files.map(file => deterministicUuid(`${file.profile.ref}:profile-photo:${file.photo.slot}`));
  const profilePhotos = await client.query(`SELECT "id" FROM "ProfilePhoto" WHERE "id"=ANY($1::uuid[])`, [photoIds]);
  const sessionIds = profiles.map(item => deterministicUuid(`${item.ref}:verification-session`));
  const sessions = await client.query(`SELECT "id" FROM "VerificationSession" WHERE "id"=ANY($1::uuid[])`, [sessionIds]);
  const verificationIds = profiles.map(item => deterministicUuid(`${item.ref}:verification`));
  const verifications = await client.query(`SELECT "id" FROM "HumanVerification" WHERE "id"=ANY($1::uuid[])`, [verificationIds]);
  if (media.rowCount || profilePhotos.rowCount || sessions.rowCount || verifications.rowCount) fail('A deterministic media or verification identifier already exists; refusing to modify it.');
}
function assertNoCollision(state, profiles) {
  if (!state.collisions.length && !state.batchRows.length) return;
  if (state.batchRows.length !== TOTAL) fail('Existing partial choc50-v1 batch or identity collision found; refusing to modify accounts.');
  const expected = new Map(profiles.map(item => [item.user.id, item]));
  for (const row of state.batchRows) {
    const item = expected.get(row.id);
    const existingDob = row.dateOfBirth instanceof Date ? row.dateOfBirth.toISOString().slice(0, 10) : String(row.dateOfBirth).slice(0, 10);
    if (!item || row.isSynthetic !== true || row.syntheticBatchId !== BATCH || row.syntheticRefId !== item.ref || row.email !== item.user.email || row.mobileNumber !== item.user.mobileNumber || row.fullName !== item.user.fullName || existingDob !== item.user.dateOfBirth) {
      fail('Existing choc50-v1 batch identity differs from this manifest; refusing to modify accounts.');
    }
  }
  if (state.collisions.length !== TOTAL) fail('Existing batch does not match every expected identity; refusing partial or conflicting import.');
}
async function checkCompletedImport(client, profiles, files) {
  const ids = profiles.map(item => item.user.id);
  const result = await client.query(`
    SELECT
      (SELECT count(*)::int FROM "Profile" WHERE "userId"=ANY($1::uuid[]) AND "completedAt" IS NOT NULL) AS profiles,
      (SELECT count(*)::int FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id"=pp."assetId" AND ma."userId"=pp."userId" AND ma."type"='PROFILE_PHOTO' AND ma."processingStatus"='READY' WHERE pp."userId"=ANY($1::uuid[])) AS photos,
      (SELECT count(*)::int FROM "ProfileGeoLocation" WHERE "userId"=ANY($1::uuid[]) AND "location" IS NOT NULL) AS locations,
      (SELECT count(*)::int FROM "DiscoverySearchPreference" WHERE "userId"=ANY($1::uuid[]) AND "location" IS NOT NULL) AS search_preferences,
      (SELECT count(*)::int FROM "HumanVerification" WHERE "userId"=ANY($1::uuid[]) AND "provider"='synthetic-fixture-v1' AND "status"='VERIFIED' AND "mediaProcessingStatus"='READY') AS fixtures`, [ids]);
  const state = result.rows[0];
  if (state.profiles !== TOTAL || state.photos !== PHOTO_COUNT || state.locations !== TOTAL || state.search_preferences !== TOTAL || state.fixtures !== TOTAL) fail('Existing choc50-v1 records are incomplete; refusing to repair or overwrite them automatically.');
  for (const file of files) {
    const asset = await client.query(`SELECT pp."id" AS "profilePhotoId",pp."isMain",ma."id" AS "assetId",ma."storageKey",ma."storedSizeBytes",ma."mimeType",ma."format" FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id"=pp."assetId" WHERE pp."userId"=$1::uuid AND pp."position"=$2`, [file.profile.user.id, file.photo.position]);
    const expectedAssetId = deterministicUuid(`${file.profile.ref}:photo:${file.photo.slot}`);
    const expectedPhotoId = deterministicUuid(`${file.profile.ref}:profile-photo:${file.photo.slot}`);
    const expectedStorageKey = `photos/${file.profile.user.id}/${expectedAssetId}.jpg`;
    if (asset.rowCount !== 1 || asset.rows[0].profilePhotoId !== expectedPhotoId || asset.rows[0].assetId !== expectedAssetId || asset.rows[0].storageKey !== expectedStorageKey || asset.rows[0].isMain !== file.photo.isMain || asset.rows[0].mimeType !== 'image/jpeg' || asset.rows[0].format !== 'jpeg' || BigInt(asset.rows[0].storedSizeBytes) !== BigInt(file.bytes.length)) fail('Existing photo mapping differs from this manifest; refusing overwrite.');
    const storedPath = safeStoragePath(process.env.MEDIA_STORAGE_ROOT || '/srv/chocolate-media', asset.rows[0].storageKey);
    const stored = await readFile(storedPath);
    if (sha256(stored) !== file.hash) fail('Existing stored image hash differs; refusing overwrite.');
  }
}
function safeStoragePath(mediaRoot, key) {
  if (typeof key !== 'string' || !/^photos\/[0-9a-f-]+\/[0-9a-f-]+\.jpg$/.test(key)) fail('Existing media storage key is outside the expected photo layout.');
  const root = resolve(mediaRoot);
  const path = resolve(root, key);
  if (!path.startsWith(`${root}${sep}`)) fail('Media storage path escapes its configured root.');
  return path;
}
async function writePhotos(mediaRoot, files) {
  const root = resolve(mediaRoot);
  const rootStat = await lstat(root).catch(() => null);
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) fail('MEDIA_STORAGE_ROOT must exist as a real directory before import.');
  const photoRoot = resolve(root, 'photos');
  await mkdir(photoRoot, { recursive: true, mode: 0o750 });
  const photoRootStat = await lstat(photoRoot);
  if (!photoRootStat.isDirectory() || photoRootStat.isSymbolicLink() || (photoRootStat.mode & 0o027) !== 0) fail('Photo storage root permissions or type are unsafe.');
  const made = [];
  try {
    for (const file of files) {
      const assetId = deterministicUuid(`${file.profile.ref}:photo:${file.photo.slot}`);
      const storageKey = `photos/${file.profile.user.id}/${assetId}.jpg`;
      const target = safeStoragePath(root, storageKey);
      await mkdir(dirname(target), { recursive: true, mode: 0o750 });
      const directoryStat = await lstat(dirname(target));
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink() || (directoryStat.mode & 0o027) !== 0 || directoryStat.uid !== 1000) fail('Photo storage directory ownership, permissions or type are unsafe.');
      const current = await lstat(target).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
      if (current) {
        if (!current.isFile() || current.isSymbolicLink() || sha256(await readFile(target)) !== file.hash) fail('A deterministic media path already contains different data; no file is overwritten.');
        if (current.uid !== 1000 || (current.mode & 0o777) !== 0o640) fail('An identical existing file has unsafe ownership or permissions; it will not be changed.');
      } else {
        await writeFile(target, file.bytes, { flag: 'wx', mode: 0o600 });
        made.push(target);
        await chmod(target, 0o640);
      }
      const targetStat = await stat(target);
      if (targetStat.size !== file.bytes.length || targetStat.uid !== 1000 || sha256(await readFile(target)) !== file.hash) fail('Stored photo size, owner or checksum changed during copy.');
      file.storageKey = storageKey;
      file.assetId = assetId;
      file.profilePhotoId = deterministicUuid(`${file.profile.ref}:profile-photo:${file.photo.slot}`);
    }
    return made;
  } catch (error) {
    await Promise.all(made.map(path => rm(path, { force: true }).catch(() => {})));
    throw error;
  }
}
async function applyImport(profiles, files, target) {
  const pool = new Pool({ connectionString: target.raw, ...(target.ssl ? { ssl: target.ssl } : {}), max: 1, application_name: 'choc50-v1-importer' });
  let client;
  let madeFiles = [];
  try {
    client = await pool.connect();
    await verifySchema(client);
    const current = await client.query('SELECT current_database() AS name, inet_server_addr()::text AS address');
    if (target.target === 'production' && current.rows[0].name !== PRODUCTION_DATABASE) fail('Connected database name does not match the pinned production target.');
    if (target.target === 'isolated-test' && !current.rows[0].name.toLowerCase().includes('test')) fail('Connected database name is not a test database.');
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [`${BATCH}:import`]);
    const state = await findBatchState(client, profiles);
    if (state.batchRows.length) {
      assertNoCollision(state, profiles);
      await checkCompletedImport(client, profiles, files);
      await client.query('ROLLBACK');
      console.log(JSON.stringify({ mode: 'apply', batch: BATCH, result: 'already-imported-no-changes', profiles: TOTAL, photos: PHOTO_COUNT, database: current.rows[0].name }, null, 2));
      return;
    }
    assertNoCollision(state, profiles);
    await assertNoAssetCollision(client, profiles, files);
    const genuineBefore = await client.query(`SELECT md5(string_agg(concat_ws('|',u."id",u."accountStatus",u."tokenVersion",coalesce(hv."status"::text,''),coalesce(hv."mediaProcessingStatus"::text,'')),',' ORDER BY u."id",hv."id")) AS fingerprint FROM "User" u LEFT JOIN "HumanVerification" hv ON hv."userId"=u."id" WHERE u."isSynthetic"=false OR u."isSynthetic" IS NULL`);
    madeFiles = await writePhotos(process.env.MEDIA_STORAGE_ROOT || '/srv/chocolate-media', files);
    const now = new Date();
    const dateOnly = item => item.user.dateOfBirth;
    const users = profiles.map(item => ({ id: item.user.id, fullName: item.user.fullName, email: item.user.email, mobileNumber: item.user.mobileNumber, dateOfBirth: dateOnly(item), passwordHash: null, tokenVersion: 0, emailVerified: false, mobileVerified: false, googleSubject: null, is18PlusDeclared: true, ageDeclarationAt: now, accountStatus: 'ACTIVE', isSynthetic: true, syntheticBatchId: BATCH, syntheticRefId: item.ref, deletionRequestedAt: null, deletionScheduledAt: null, createdAt: now, updatedAt: now }));
    await insertMany(client, 'User', ['id','fullName','email','mobileNumber','dateOfBirth','passwordHash','tokenVersion','emailVerified','mobileVerified','googleSubject','is18PlusDeclared','ageDeclarationAt','accountStatus','isSynthetic','syntheticBatchId','syntheticRefId','deletionRequestedAt','deletionScheduledAt','createdAt','updatedAt'], users);
    await insertMany(client, 'Profile', ['userId','displayName','genderIdentity','bio','selectedPrompt','completedAt','createdAt','updatedAt'], profiles.map(item => ({ userId: item.user.id, displayName: item.profile.displayName, genderIdentity: item.profile.genderIdentity, bio: item.profile.bio, selectedPrompt: item.profile.selectedPrompt, completedAt: now, createdAt: now, updatedAt: now })));
    const insertValues = async (table, field, pick) => insertMany(client, table, ['userId','value'], profiles.flatMap(item => pick(item).map(value => ({ userId: item.user.id, value }))));
    await insertValues('ProfileMeetingPreference', 'value', item => item.profile.interestedIn);
    await insertValues('ProfileLanguage', 'value', item => item.profile.languages);
    await insertValues('ProfileInterest', 'value', item => item.profile.interests);
    await insertValues('ProfileLifestyle', 'value', item => item.profile.lifestyles);
    await insertValues('ProfileValue', 'value', item => item.profile.values);
    await insertValues('ProfileConversationStyle', 'value', item => item.profile.conversationStyles);
    await insertMany(client, 'DatingIntentSelection', ['userId','intent','createdAt','updatedAt'], profiles.map(item => {
      const intent = DATABASE_DATING_INTENT[item.discovery.intent];
      if (!intent) fail(`Unsupported manifest dating intent: ${item.discovery.intent}`);
      return { userId: item.user.id, intent, createdAt: now, updatedAt: now };
    }));
    await insertMany(client, 'DiscoveryModeSelection', ['userId','mode','createdAt','updatedAt'], profiles.map(item => ({ userId: item.user.id, mode: item.discovery.mode, createdAt: now, updatedAt: now })));
    const geo = profiles.map(item => ({ userId: item.user.id, longitude: item.location.longitude, latitude: item.location.latitude, areaLabel: `${item.location.neighborhood}, ${item.location.city}`, radiusKm: item.discovery.nearbyRadiusKm, updatedAt: now }));
    for (const table of ['ProfileGeoLocation', 'DiscoverySearchPreference']) {
      const search = table === 'DiscoverySearchPreference';
      const values = geo.map(item => ({ ...item, radiusKm: search ? profiles.find(profile => profile.user.id === item.userId).discovery.searchRadiusKm : item.radiusKm }));
      const built = rows(values, ['userId','longitude','latitude','areaLabel','radiusKm','updatedAt']);
      await client.query(`INSERT INTO "${table}" ("userId","location","areaLabel","radiusKm","updatedAt") VALUES ${values.map((_, i) => { const start = i * 6; return `($${start+1}::uuid,ST_SetSRID(ST_MakePoint($${start+2},$${start+3}),4326)::geography,$${start+4},$${start+5},$${start+6})`; }).join(',')}`, built.params);
    }
    const photoAssets = files.map(file => ({ id: file.assetId, userId: file.profile.user.id, type: 'PROFILE_PHOTO', processingStatus: 'READY', processingSlotAcquired: false, reservationId: null, thumbnailStorageKey: null, storageKey: file.storageKey, originalSizeBytes: BigInt(file.bytes.length), storedSizeBytes: BigInt(file.bytes.length), mimeType: 'image/jpeg', format: 'jpeg', width: file.dimensions.width, height: file.dimensions.height, durationSeconds: null, uploadedAt: now, createdAt: now, updatedAt: now }));
    const fixtureAssets = profiles.map(item => ({ id: deterministicUuid(`${item.ref}:verification-asset`), userId: item.user.id, type: 'AGE_INTERVIEW_VIDEO', processingStatus: 'READY', processingSlotAcquired: false, reservationId: null, thumbnailStorageKey: null, storageKey: `age-interviews/${item.user.id}/${deterministicUuid(`${item.ref}:verification-asset`)}.mp4`, originalSizeBytes: 0n, storedSizeBytes: 0n, mimeType: 'video/mp4', format: 'mp4', width: 640, height: 360, durationSeconds: 1, uploadedAt: now, createdAt: now, updatedAt: now }));
    const mediaColumns = ['id','userId','type','processingStatus','processingSlotAcquired','reservationId','thumbnailStorageKey','storageKey','originalSizeBytes','storedSizeBytes','mimeType','format','width','height','durationSeconds','uploadedAt','createdAt','updatedAt'];
    await insertMany(client, 'MediaAsset', mediaColumns, [...photoAssets, ...fixtureAssets]);
    await insertMany(client, 'ProfilePhoto', ['id','userId','assetId','position','isMain','createdAt'], files.map(file => ({ id: file.profilePhotoId, userId: file.profile.user.id, assetId: file.assetId, position: file.photo.position, isMain: file.photo.isMain, createdAt: now })));
    const sessions = profiles.map(item => ({ id: deterministicUuid(`${item.ref}:verification-session`), userId: item.user.id, challengeTokenHash: sha256(`${BATCH}:session:${item.ref}`), challengeInstructions: { fixture: true, fixtureType: 'discovery-eligibility', batchId: BATCH, realEvidence: false }, status: 'CONSUMED', issuedAt: now, expiresAt: now, consumedAt: now, mediaAssetId: deterministicUuid(`${item.ref}:verification-asset`), createdAt: now }));
    await insertMany(client, 'VerificationSession', ['id','userId','challengeTokenHash','challengeInstructions','status','issuedAt','expiresAt','consumedAt','mediaAssetId','createdAt'], sessions);
    await insertMany(client, 'HumanVerification', ['id','userId','mediaAssetId','mediaAssetType','mediaProcessingStatus','sessionId','status','provider','contentSha256','checks','reviewerUserId','reviewedAt','decisionReason','createdAt','updatedAt'], profiles.map((item, index) => ({ id: deterministicUuid(`${item.ref}:verification`), userId: item.user.id, mediaAssetId: sessions[index].mediaAssetId, mediaAssetType: 'AGE_INTERVIEW_VIDEO', mediaProcessingStatus: 'READY', sessionId: sessions[index].id, status: 'VERIFIED', provider: 'synthetic-fixture-v1', contentSha256: sha256(`${BATCH}:fixture:${item.ref}`), checks: { fixture: true, fixtureType: 'discovery-eligibility', batchId: BATCH, realEvidence: false, humanReviewed: false }, reviewerUserId: null, reviewedAt: null, decisionReason: 'Explicit synthetic eligibility fixture; no real verification evidence or provider was used.', createdAt: now, updatedAt: now })));
    const quota = await client.query(`SELECT "id","maxBytes","usedBytes","reservedBytes" FROM "MediaStorageQuota" FOR UPDATE`);
    if (quota.rowCount !== 1) fail('Media storage quota is not initialized exactly once.');
    const addedBytes = files.reduce((sum, file) => sum + BigInt(file.bytes.length), 0n);
    const q = quota.rows[0];
    if (BigInt(q.usedBytes) + BigInt(q.reservedBytes) + addedBytes > BigInt(q.maxBytes)) fail('The 100 photos exceed remaining media storage quota.');
    await client.query(`UPDATE "MediaStorageQuota" SET "usedBytes"="usedBytes"+$1 WHERE "id"=$2`, [addedBytes.toString(), q.id]);
    const ids = profiles.map(item => item.user.id);
    const counts = await client.query(`SELECT
      (SELECT count(*)::int FROM "User" WHERE "id"=ANY($1::uuid[]) AND "isSynthetic"=true AND "syntheticBatchId"=$2) AS users,
      (SELECT count(DISTINCT "syntheticRefId")::int FROM "User" WHERE "id"=ANY($1::uuid[]) AND "isSynthetic"=true AND "syntheticBatchId"=$2) AS refs,
      (SELECT count(*)::int FROM "Profile" WHERE "userId"=ANY($1::uuid[]) AND "completedAt" IS NOT NULL) AS profiles,
      (SELECT count(*)::int FROM "Profile" p JOIN "User" u ON u."id"=p."userId" WHERE p."userId"=ANY($1::uuid[]) AND p."genderIdentity"='Woman') AS women,
      (SELECT count(*)::int FROM "Profile" p JOIN "User" u ON u."id"=p."userId" WHERE p."userId"=ANY($1::uuid[]) AND p."genderIdentity"='Man') AS men,
      (SELECT count(*)::int FROM "ProfileMeetingPreference" WHERE "userId"=ANY($1::uuid[])) AS meeting,
      (SELECT count(*)::int FROM "ProfileLanguage" WHERE "userId"=ANY($1::uuid[])) AS languages,
      (SELECT count(*)::int FROM "ProfileInterest" WHERE "userId"=ANY($1::uuid[])) AS interests,
      (SELECT count(*)::int FROM "ProfileLifestyle" WHERE "userId"=ANY($1::uuid[])) AS lifestyles,
      (SELECT count(*)::int FROM "ProfileValue" WHERE "userId"=ANY($1::uuid[])) AS values_count,
      (SELECT count(*)::int FROM "ProfileConversationStyle" WHERE "userId"=ANY($1::uuid[])) AS conversations,
      (SELECT count(*)::int FROM "DatingIntentSelection" WHERE "userId"=ANY($1::uuid[])) AS intents,
      (SELECT count(*)::int FROM "DiscoveryModeSelection" WHERE "userId"=ANY($1::uuid[])) AS modes,
      (SELECT count(*)::int FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id"=pp."assetId" AND ma."userId"=pp."userId" AND ma."type"='PROFILE_PHOTO' AND ma."processingStatus"='READY' WHERE pp."userId"=ANY($1::uuid[])) AS photos,
      (SELECT count(*)::int FROM "ProfilePhoto" WHERE "userId"=ANY($1::uuid[]) AND "isMain"=true) AS main_photos,
      (SELECT count(*)::int FROM "ProfileGeoLocation" WHERE "userId"=ANY($1::uuid[]) AND "location" IS NOT NULL) AS locations,
      (SELECT count(*)::int FROM "DiscoverySearchPreference" WHERE "userId"=ANY($1::uuid[]) AND "location" IS NOT NULL) AS search_preferences,
      (SELECT count(*)::int FROM "VerificationSession" WHERE "userId"=ANY($1::uuid[]) AND "status"='CONSUMED') AS sessions,
      (SELECT count(*)::int FROM "HumanVerification" WHERE "userId"=ANY($1::uuid[]) AND "provider"='synthetic-fixture-v1' AND "status"='VERIFIED' AND "mediaProcessingStatus"='READY') AS fixtures,
      (SELECT count(*)::int FROM "MediaAsset" WHERE "userId"=ANY($1::uuid[]) AND "type"='AGE_INTERVIEW_VIDEO' AND "processingStatus"='READY') AS fixture_assets,
      (SELECT count(*)::int FROM "User" u JOIN "Profile" p ON p."userId"=u."id" WHERE u."id"=ANY($1::uuid[]) AND u."isSynthetic"=true AND u."syntheticBatchId"=$2 AND u."accountStatus"='ACTIVE' AND u."dateOfBirth"<=CURRENT_DATE-INTERVAL '18 years' AND p."completedAt" IS NOT NULL AND EXISTS (SELECT 1 FROM "HumanVerification" hv WHERE hv."userId"=u."id" AND hv."provider"='synthetic-fixture-v1' AND hv."status"='VERIFIED' AND hv."mediaAssetType"='AGE_INTERVIEW_VIDEO' AND hv."mediaProcessingStatus"='READY') AND EXISTS (SELECT 1 FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id"=pp."assetId" WHERE pp."userId"=u."id" AND ma."type"='PROFILE_PHOTO' AND ma."processingStatus"='READY') AND NOT EXISTS (SELECT 1 FROM "ProfilePrivacySetting" ps WHERE ps."userId"=u."id" AND ps."undiscoverableEnabled"=true)) AS discoverable`, [ids, BATCH]);
    const check = counts.rows[0];
    const expectedRows = {
      meeting: profiles.reduce((sum, item) => sum + item.profile.interestedIn.length, 0),
      languages: profiles.reduce((sum, item) => sum + item.profile.languages.length, 0),
      interests: profiles.reduce((sum, item) => sum + item.profile.interests.length, 0),
      lifestyles: profiles.reduce((sum, item) => sum + item.profile.lifestyles.length, 0),
      values_count: profiles.reduce((sum, item) => sum + item.profile.values.length, 0),
      conversations: profiles.reduce((sum, item) => sum + item.profile.conversationStyles.length, 0),
    };
    if (check.users !== TOTAL || check.refs !== TOTAL || check.profiles !== TOTAL || check.women !== 28 || check.men !== 22 ||
      Object.entries(expectedRows).some(([key, value]) => check[key] !== value) || check.intents !== TOTAL || check.modes !== TOTAL ||
      check.photos !== PHOTO_COUNT || check.main_photos !== TOTAL || check.locations !== TOTAL || check.search_preferences !== TOTAL ||
      check.sessions !== TOTAL || check.fixtures !== TOTAL || check.fixture_assets !== TOTAL || check.discoverable !== TOTAL) {
      fail('Post-import account, relationship, verification-fixture or discovery-eligibility checks failed.');
    }
    for (const file of files) {
      const stored = await readFile(safeStoragePath(process.env.MEDIA_STORAGE_ROOT || '/srv/chocolate-media', file.storageKey));
      if (sha256(stored) !== file.hash) fail('A stored photo checksum does not match its manifest entry.');
    }
    const quotaAfter = await client.query(`SELECT "usedBytes","reservedBytes" FROM "MediaStorageQuota" WHERE "id"=$1`, [q.id]);
    if (quotaAfter.rowCount !== 1 || BigInt(quotaAfter.rows[0].usedBytes) !== BigInt(q.usedBytes) + addedBytes || BigInt(quotaAfter.rows[0].reservedBytes) !== BigInt(q.reservedBytes)) fail('Media quota accounting did not change by exactly the imported photo bytes.');
    const genuineAfter = await client.query(`SELECT md5(string_agg(concat_ws('|',u."id",u."accountStatus",u."tokenVersion",coalesce(hv."status"::text,''),coalesce(hv."mediaProcessingStatus"::text,'')),',' ORDER BY u."id",hv."id")) AS fingerprint FROM "User" u LEFT JOIN "HumanVerification" hv ON hv."userId"=u."id" WHERE u."isSynthetic"=false OR u."isSynthetic" IS NULL`);
    if (genuineBefore.rows[0].fingerprint !== genuineAfter.rows[0].fingerprint) fail('Genuine-account fingerprint changed; transaction will roll back.');
    await client.query('COMMIT');
    console.log(JSON.stringify({ mode: 'apply', target: target.target, batch: BATCH, result: 'imported', profiles: check.profiles, women: check.women, men: check.men, photos: check.photos, mainPhotos: check.main_photos, discoveryEligible: check.discoverable, storageBytesAdded: addedBytes.toString(), genuineAccountFingerprintPreserved: true, database: current.rows[0].name }, null, 2));
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    await Promise.all(madeFiles.map(path => rm(path, { force: true }).catch(() => {})));
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}

async function main() {
  const args = parseArgs();
  const document = JSON.parse(await readFile(args.manifestPath, 'utf8'));
  const { profiles, counts } = validateManifest(document);
  // photos-root is explicit so an extracted archive or another reviewed source can be used.
  for (const item of profiles) {
    for (const photo of item.photos) {
      const path = resolve(args.photoRoot, relative(ROOT, photo.sourcePath));
      photo.sourcePath = path;
    }
  }
  const files = await readPhotos(profiles);
  const report = summarize(profiles, files, counts, args.apply);
  if (!args.apply) {
    console.log(JSON.stringify({ ...report, importWrites: 0, productionDatabaseConnections: 0, collisions: 'manifest-local uniqueness passed; database collision checks require explicit apply target' }, null, 2));
    return;
  }
  let target;
  if (process.env.CHOCOLATE_IMPORT_TARGET === 'production') target = await assertProductionTarget();
  else target = assertIsolatedTarget();
  dropToMediaOwner();
  await applyImport(profiles, files, target);
}

main().catch(error => {
  // Error messages are intentionally limited to validation/status text; no connection strings or payloads are logged.
  let message = error instanceof Error ? error.message : 'Unexpected importer error.';
  for (const value of [process.env.DATABASE_URL, process.env.CHOCOLATE_TEST_DATABASE_URL]) {
    if (value) message = message.replaceAll(value, '[redacted database URL]');
  }
  message = message.replace(/(postgres(?:ql)?:\/\/)[^\s@/]+(?::[^\s@/]*)?@/gi, '$1[redacted]@');
  console.error(`Import stopped: ${message}`);
  process.exitCode = 1;
});
