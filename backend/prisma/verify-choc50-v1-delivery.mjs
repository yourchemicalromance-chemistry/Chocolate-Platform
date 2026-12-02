// Read-only production audit for the imported choc50-v1 photos.
// Loads credentials from the existing root/backend environment files but never prints them.
import { createHash, createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(resolve(ROOT, 'backend/package.json'));
const dotenv = require('dotenv');
const { Pool } = require('pg');
const BATCH = 'choc50-v1';
const EXPECTED_HOST = 'chocolate-postgres-chemicalromance2026.i.aivencloud.com';
const EXPECTED_DB = 'defaultdb';
const API_ORIGIN = 'https://api.chemistree.co.in';
const MEDIA_ROOT = '/srv/chocolate-media';

function assert(condition, message) { if (!condition) throw new Error(message); }
function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function deterministicUuid(key) {
  const bytes = createHash('sha256').update(`${BATCH}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function jpegDimensions(bytes) {
  assert(bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9, 'JPEG signature or end marker is invalid.');
  const frames = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    assert(offset + 2 <= bytes.length, 'JPEG marker is truncated.');
    const length = bytes.readUInt16BE(offset);
    assert(length >= 2 && offset + length <= bytes.length, 'JPEG segment is truncated.');
    if (frames.has(marker)) {
      assert(length >= 7, 'JPEG frame header is truncated.');
      return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
  throw new Error('JPEG frame dimensions were not found.');
}
function signToken(userId, tokenVersion, secret) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: userId, ver: tokenVersion, iat: now, exp: now + 600 })).toString('base64url');
  const content = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(content).digest('base64url');
  return `${content}.${signature}`;
}
function runFfprobe(filePath) {
  const raw = execFileSync('docker', [
    'exec', 'chocolate-backend', 'ffprobe', '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height', '-of', 'json', filePath,
  ], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
  const stream = JSON.parse(raw).streams?.[0];
  assert(stream?.codec_name === 'mjpeg' && stream.width === 512 && stream.height === 512, 'ffprobe could not decode a 512×512 JPEG.');
  return stream;
}
async function loadManifest() {
  const document = JSON.parse(await readFile(resolve(ROOT, 'profiles-choc50-v1.json'), 'utf8'));
  assert(document.syntheticBatchId === BATCH && document.profiles?.length === 50, 'Manifest batch or profile count is invalid.');
  const profiles = new Map();
  const photos = [];
  for (const item of document.profiles) {
    assert(item.syntheticBatchId === BATCH && item.user.id === item.userId && item.profile.userId === item.userId, 'Manifest identity relationship is inconsistent.');
    assert(item.photos.items?.length === 2, 'Manifest profile does not have two photos.');
    profiles.set(item.syntheticRefId, item);
    for (const photo of item.photos.items) {
      assert(photo.position === photo.slot - 1 && photo.format === 'jpeg' && photo.mimeType === 'image/jpeg', 'Manifest photo order/format is invalid.');
      photos.push({ profile: item, photo });
    }
  }
  assert(photos.length === 100, 'Manifest does not contain exactly 100 photos.');
  return { document, profiles, photos };
}

async function main() {
  dotenv.config({ path: resolve(ROOT, '.env'), quiet: true });
  dotenv.config({ path: resolve(ROOT, 'backend/.env'), quiet: true });
  const connectionString = process.env.DATABASE_URL;
  const jwtSecret = process.env.JWT_SECRET;
  assert(connectionString && jwtSecret && Buffer.byteLength(jwtSecret, 'utf8') >= 32, 'Required environment configuration is unavailable.');
  const databaseUrl = new URL(connectionString);
  const dbName = decodeURIComponent(databaseUrl.pathname.slice(1));
  assert(databaseUrl.hostname === EXPECTED_HOST && dbName === EXPECTED_DB, 'Database host or name is not the pinned production Aiven target.');
  const ca = await readFile(resolve(ROOT, 'backend/ca.pem'));
  databaseUrl.searchParams.delete('sslmode');
  databaseUrl.searchParams.delete('ssl');

  const { profiles, photos } = await loadManifest();
  const pool = new Pool({ connectionString: databaseUrl.toString(), ssl: { ca, rejectUnauthorized: true }, max: 1, application_name: 'choc50-v1-readonly-photo-audit' });
  const findings = [];
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN READ ONLY');
    const dbInfo = await client.query('SELECT current_database() AS name, inet_server_addr()::text AS address');
    assert(dbInfo.rows[0]?.name === EXPECTED_DB, 'Connected database name did not match expected Aiven database.');
    const batchCounts = await client.query(`
      SELECT
        (SELECT count(*)::int FROM "User" WHERE "isSynthetic"=true AND "syntheticBatchId"=$1) AS users,
        (SELECT count(*)::int FROM "Profile" p JOIN "User" u ON u."id"=p."userId" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1) AS profiles,
        (SELECT count(*)::int FROM "ProfilePhoto" pp JOIN "User" u ON u."id"=pp."userId" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1) AS photo_records`, [BATCH]);
    assert(batchCounts.rows[0].users === 50 && batchCounts.rows[0].profiles === 50 && batchCounts.rows[0].photo_records === 100, 'Production batch counts do not equal 50 users, 50 profiles and 100 photo rows.');
    const dbRows = await client.query(`
      SELECT u."id" AS "userId", u."syntheticBatchId", u."syntheticRefId", u."isSynthetic", u."accountStatus", p."userId" AS "profileUserId", p."completedAt", p."genderIdentity" AS "profileGender",
        pp."id" AS "profilePhotoId", pp."userId" AS "photoUserId", pp."position", pp."isMain", ma."id" AS "assetId", ma."userId" AS "assetUserId",
        ma."type", ma."processingStatus", ma."storageKey", ma."storedSizeBytes"::text AS "storedSizeBytes", ma."originalSizeBytes"::text AS "originalSizeBytes",
        ma."mimeType", ma."format", ma."width", ma."height", hv."fixtureCount"
      FROM "User" u
      JOIN "Profile" p ON p."userId"=u."id"
      JOIN "ProfilePhoto" pp ON pp."userId"=p."userId"
      LEFT JOIN "MediaAsset" ma ON ma."id"=pp."assetId"
      LEFT JOIN LATERAL (SELECT count(*)::int AS "fixtureCount" FROM "HumanVerification" h WHERE h."userId"=u."id" AND h."provider"='synthetic-fixture-v1' AND h."status"='VERIFIED' AND h."mediaProcessingStatus"='READY') hv ON TRUE
      WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1
      ORDER BY u."syntheticRefId", pp."position"`, [BATCH]);
    const expectedRows = new Map(photos.map(({ profile, photo }) => [`${profile.syntheticRefId}:${photo.position}`, { profile, photo }]));
    assert(dbRows.rowCount === 100, 'The joined database photo mapping did not return 100 rows.');

    const viewerRows = await client.query(`SELECT "id", "tokenVersion", "accountStatus" FROM "User" WHERE "id"=ANY($1::uuid[])`, [[
      '20a89833-f7aa-52d1-8039-300854071657', // synthetic male viewer, targets women
      'a5ed1905-8af2-53b9-a48e-07987d48ae24', // synthetic female viewer, targets men
    ]]);
    const viewers = new Map(viewerRows.rows.map((row) => [row.id, row]));
    assert(viewers.size === 2 && [...viewers.values()].every((row) => row.accountStatus === 'ACTIVE'), 'The approved synthetic audit viewers are unavailable.');
    const tokens = new Map([...viewers].map(([id, user]) => [id, signToken(id, user.tokenVersion, jwtSecret)]));

    for (const row of dbRows.rows) {
      const match = [...profiles.values()].find((item) => item.userId === row.userId);
      assert(match, 'Database has a photo outside the approved manifest.');
      const expected = expectedRows.get(`${match.syntheticRefId}:${row.position}`);
      assert(expected, 'Database contains an unexpected photo position.');
      const { profile, photo } = expected;
      const expectedPhotoId = deterministicUuid(`${profile.syntheticRefId}:profile-photo:${photo.slot}`);
      const expectedAssetId = deterministicUuid(`${profile.syntheticRefId}:photo:${photo.slot}`);
      assert(row.syntheticBatchId === BATCH && row.syntheticRefId === profile.syntheticRefId && row.isSynthetic === true && row.accountStatus === 'ACTIVE', 'Synthetic identity marker or account state mismatches.');
      assert(row.profileUserId === profile.userId && row.photoUserId === profile.userId && row.assetUserId === profile.userId, 'Profile, photo and asset user relationships mismatch.');
      assert(row.completedAt && row.profileGender === profile.profile.genderIdentity, 'Profile readiness or gender mapping does not match the manifest.');
      assert(row.profilePhotoId === expectedPhotoId && row.assetId === expectedAssetId, 'ProfilePhoto or MediaAsset ID does not match the approved manifest mapping.');
      assert(row.type === 'PROFILE_PHOTO' && row.processingStatus === 'READY' && row.mimeType === 'image/jpeg' && row.format === 'jpeg', 'MediaAsset is not a READY JPEG profile photo.');
      assert(row.position === photo.position && row.isMain === photo.isMain, 'Photo order or main-photo selection mismatch.');
      assert(row.width === 512 && row.height === 512, 'Database photo dimensions do not equal 512×512.');
      assert(Number(row.fixtureCount) === 1, 'Synthetic age-verification fixture is missing or duplicated.');
      const expectedKey = `photos/${profile.userId}/${expectedAssetId}.jpg`;
      assert(row.storageKey === expectedKey, 'Media storage key does not match the expected importer mapping.');
      const root = resolve(MEDIA_ROOT);
      const path = resolve(root, row.storageKey);
      assert(path.startsWith(`${root}${sep}`), 'Media storage key escapes the media root.');
      const pathStat = await lstat(path);
      assert(pathStat.isFile() && !pathStat.isSymbolicLink(), 'Mapped media path is not a regular file.');
      const bytes = await readFile(path);
      const dimensions = jpegDimensions(bytes);
      const manifestHash = photo.sha256;
      assert(bytes.length === Number(photo.sizeBytes) && bytes.length === Number(row.storedSizeBytes) && bytes.length === Number(row.originalSizeBytes), 'File size, manifest size and MediaAsset quota sizes differ.');
      assert(dimensions.width === 512 && dimensions.height === 512, 'JPEG SOF dimensions are not 512×512.');
      assert(sha256(bytes) === manifestHash, 'Stored file SHA-256 does not match the approved manifest.');
      const decoded = runFfprobe(path);
      const viewerId = profile.profile.genderIdentity === 'Woman' ? '20a89833-f7aa-52d1-8039-300854071657' : 'a5ed1905-8af2-53b9-a48e-07987d48ae24';
      const url = `${API_ORIGIN}/media/discovery-profiles/${profile.userId}/${expectedAssetId}/content`;
      const response = await fetch(url, { headers: { Authorization: `Bearer ${tokens.get(viewerId)}`, Accept: 'image/*' } });
      const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      const responseBytes = Buffer.from(await response.arrayBuffer());
      const responseHash = sha256(responseBytes);
      const cacheControl = response.headers.get('cache-control')?.toLowerCase() ?? '';
      const vary = response.headers.get('vary')?.toLowerCase() ?? '';
      assert(response.status === 200 && contentType === 'image/jpeg', `Authenticated media response failed (HTTP ${response.status}, ${contentType ?? 'no content type'}).`);
      assert(cacheControl.includes('private') && vary.includes('authorization'), 'Authenticated media response is missing private-cache headers.');
      assert(responseBytes.length === bytes.length && responseHash === manifestHash, 'Authenticated endpoint body differs from the mapped file or manifest hash.');
      assert(responseBytes[0] === 0xff && responseBytes[1] === 0xd8 && responseBytes[2] === 0xff && responseBytes.at(-2) === 0xff && responseBytes.at(-1) === 0xd9, 'Authenticated response is not a complete JPEG.');
      findings.push({ syntheticRefId: profile.syntheticRefId, userId: profile.userId, filename: photo.filename, position: photo.position, isMain: photo.isMain,
        profilePhotoId: row.profilePhotoId, mediaAssetId: row.assetId, storageKey: row.storageKey, fileBytes: bytes.length, sha256: manifestHash,
        decodedFormat: decoded.codec_name, width: decoded.width, height: decoded.height, endpointStatus: response.status, responseMimeType: contentType,
        responseBytes: responseBytes.length, responseSha256: responseHash, status: 'verified' });
    }
    await client.query('ROLLBACK');
  } finally {
    if (client) client.release();
    await pool.end();
  }
  assert(findings.length === 100 && findings.every((item) => item.status === 'verified'), 'Not all 100 profile photos passed validation.');
  const report = { batchId: BATCH, checkedAt: new Date().toISOString(), databaseHost: EXPECTED_HOST, databaseName: EXPECTED_DB,
    users: 50, profiles: 50, photos: findings.length, fileIntegrity: `${findings.length}/100`, fullDecode: `${findings.length}/100`,
    authenticatedResponses: `${findings.length}/100`, responsesMatchManifestHashes: true, findings };
  const reportPath = resolve(ROOT, 'output/choc50-v1/delivery-audit.json');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ batchId: BATCH, users: 50, profiles: 50, photoMappings: findings.length, physicalFiles: findings.length,
    jpegSignatureDimensionsAndHashes: `${findings.length}/100`, fullDecoderChecks: `${findings.length}/100`, authenticatedHttp200ImageJpegResponses: `${findings.length}/100`,
    exactBodyHashes: `${findings.length}/100`, readOnlyDatabase: true, reportPath }, null, 2));
}

main().catch((error) => {
  let message = error instanceof Error ? error.message : 'Unexpected audit error.';
  for (const value of [process.env.DATABASE_URL, process.env.JWT_SECRET]) if (value) message = message.replaceAll(value, '[redacted]');
  message = message.replace(/(postgres(?:ql)?:\/\/)[^\s@/]+(?::[^\s@/]*)?@/gi, '$1[redacted]@');
  console.error(`Read-only photo audit failed: ${message}`);
  process.exitCode = 1;
});
