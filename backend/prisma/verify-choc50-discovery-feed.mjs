// Read-only authenticated production-feed verification for two synthetic viewers.
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(resolve(ROOT, 'backend/package.json'));
const dotenv = require('dotenv');
const { Pool } = require('pg');
const HOST = 'chocolate-postgres-chemicalromance2026.i.aivencloud.com';
const DATABASE = 'defaultdb';
const API = 'https://api.chemistree.co.in';
const BATCH = 'choc50-v1';
const AUDIT_VIEWERS = ['choc50-v1-001', 'choc50-v1-029'];
const RESET_CURRENT = process.argv.includes('--reset-current-user-synthetic-passes');

function assert(condition, message) { if (!condition) throw new Error(message); }
function tokenFor(sub, ver, secret) {
  const now = Math.floor(Date.now() / 1000);
  const enc = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub, ver, iat: now, exp: now + 600 })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

async function main() {
  dotenv.config({ path: resolve(ROOT, '.env'), quiet: true });
  dotenv.config({ path: resolve(ROOT, 'backend/.env'), quiet: true });
  const jwtSecret = process.env.JWT_SECRET;
  const connectionString = process.env.DATABASE_URL;
  assert(jwtSecret && Buffer.byteLength(jwtSecret) >= 32 && connectionString, 'Required environment configuration is unavailable.');
  const url = new URL(connectionString);
  assert(url.hostname === HOST && decodeURIComponent(url.pathname.slice(1)) === DATABASE, 'Refusing to inspect an unexpected database target.');
  const ca = await (await import('node:fs/promises')).readFile(resolve(ROOT, 'backend/ca.pem'));
  url.searchParams.delete('sslmode'); url.searchParams.delete('ssl');
  const pool = new Pool({ connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true }, max: 1, application_name: 'choc50-v1-feed-readonly-check' });
  try {
    const result = await pool.query(`
      SELECT u."id", u."syntheticRefId", u."accountStatus", u."tokenVersion", d."mode", p."genderIdentity"
      FROM "User" u
      JOIN "Profile" p ON p."userId"=u."id"
      LEFT JOIN LATERAL (SELECT "mode" FROM "DiscoveryModeSelection" WHERE "userId"=u."id" ORDER BY "mode" LIMIT 1) d ON TRUE
      WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1 AND u."syntheticRefId"=ANY($2::text[])
      ORDER BY u."syntheticRefId"`, [BATCH, AUDIT_VIEWERS]);
    assert(result.rowCount === AUDIT_VIEWERS.length && result.rows.every(row => row.accountStatus === 'ACTIVE' && row.mode), 'Synthetic authenticated feed viewers are not ready.');
    const batch = await pool.query(`SELECT "id" FROM "User" WHERE "isSynthetic"=true AND "syntheticBatchId"=$1`, [BATCH]);
    const batchIds = new Set(batch.rows.map(row => row.id));
    const reports = [];
    for (const viewer of result.rows) {
      reports.push(await fetchFeed(viewer, jwtSecret, batchIds));
    }
    let currentUserResult = null;
    if (RESET_CURRENT) {
      const current = await pool.query(`
        SELECT u."id", u."tokenVersion", s."mode"
        FROM "User" u JOIN "Profile" p ON p."userId"=u."id"
        JOIN LATERAL (SELECT "mode" FROM "DiscoveryModeSelection" WHERE "userId"=u."id" AND "mode" IN ('algorithmic','browse','kismat') ORDER BY "mode" LIMIT 1) s ON TRUE
        WHERE u."isSynthetic"=false AND u."accountStatus"='ACTIVE' AND p."completedAt" IS NOT NULL
        ORDER BY u."createdAt"`);
      assert(current.rowCount === 1, 'Expected exactly one active, completed genuine account to identify the current MVP user safely.');
      const user = current.rows[0];
      const before = await reactionCounts(pool, user.id);
      const auth = tokenFor(user.id, user.tokenVersion, jwtSecret);
      const resetResponse = await fetch(`${API}/discovery/reset-synthetic-impressions`, { method: 'POST', headers: { Authorization: `Bearer ${auth}`, Accept: 'application/json' } });
      const reset = await resetResponse.json();
      assert(resetResponse.status === 201 && Number.isInteger(reset.resetCount), `Synthetic impression reset returned HTTP ${resetResponse.status}.`);
      const after = await reactionCounts(pool, user.id);
      assert((before['choc50-v1:PASS'] ?? 0) - (after['choc50-v1:PASS'] ?? 0) === reset.resetCount, 'Reset count does not match deleted choc50-v1 pass records.');
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (key === 'choc50-v1:PASS') continue;
        assert((before[key] ?? 0) === (after[key] ?? 0), `The reset changed protected reaction history (${key}).`);
      }
      currentUserResult = { previousSyntheticPasses: before['choc50-v1:PASS'] ?? 0, resetCount: reset.resetCount,
        preservedOtherReactionGroups: true, ...(await fetchFeed(user, jwtSecret, batchIds)) };
    }
    console.log(JSON.stringify({ authenticatedFeedChecks: reports, currentUserResult,
      database: 'pinned Aiven defaultdb', databaseWrites: RESET_CURRENT ? 'only current-user PASS reactions targeting choc50-v1 synthetic profiles' : 'none' }, null, 2));
  } finally { await pool.end(); }
}

async function reactionCounts(pool, userId) {
  const result = await pool.query(`
    SELECT CASE WHEN target."isSynthetic"=true THEN COALESCE(target."syntheticBatchId", 'other-synthetic') ELSE 'real-user' END AS "group",
      r."action", count(*)::int AS count
    FROM "ProfileReaction" r JOIN "User" target ON target."id"=r."targetId"
    WHERE r."actorId"=$1 GROUP BY 1,2`, [userId]);
  return Object.fromEntries(result.rows.map(row => [`${row.group}:${row.action}`, row.count]));
}

async function fetchFeed(viewer, jwtSecret, batchIds) {
  const auth = tokenFor(viewer.id, viewer.tokenVersion, jwtSecret);
  const profiles = [];
  for (let page = 0; page < 10; page += 1) {
    const response = await fetch(`${API}/discovery/feed?${new URLSearchParams({ mode: viewer.mode, page: String(page), pageSize: '30' })}`, {
      headers: { Authorization: `Bearer ${auth}`, Accept: 'application/json' },
    });
    const pageProfiles = await response.json();
    assert(response.status === 200 && Array.isArray(pageProfiles), `Authenticated ${viewer.mode} feed returned HTTP ${response.status}.`);
    const synthetic = pageProfiles.filter(profile => profile.cardMarker === 'Ⓢ');
    assert(synthetic.length === pageProfiles.filter(profile => batchIds.has(profile.id)).length, 'Public synthetic marker does not match choc50-v1 membership.');
    assert(pageProfiles.every(profile => !('syntheticRefId' in profile) && !('syntheticBatchId' in profile)), 'Internal synthetic identifiers appeared in the feed response.');
    profiles.push(...pageProfiles);
    if (pageProfiles.length < 30 || viewer.mode === 'kismat') break;
  }
  const synthetic = profiles.filter(profile => profile.cardMarker === 'Ⓢ');
  return { mode: viewer.mode, feedCount: profiles.length, syntheticCount: synthetic.length, batchCount: synthetic.filter(profile => batchIds.has(profile.id)).length };
}

main().catch(error => {
  let message = error instanceof Error ? error.message : 'Unexpected feed check error.';
  for (const value of [process.env.DATABASE_URL, process.env.JWT_SECRET]) if (value) message = message.replaceAll(value, '[redacted]');
  message = message.replace(/(postgres(?:ql)?:\/\/)[^\s@/]+(?::[^\s@/]*)?@/gi, '$1[redacted]@');
  console.error(`Authenticated feed check failed: ${message}`);
  process.exitCode = 1;
});
