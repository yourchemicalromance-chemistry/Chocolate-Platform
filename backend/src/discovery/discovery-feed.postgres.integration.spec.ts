import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';
import { DiscoveryPrivacyService } from './discovery-privacy.service.js';
import { DiscoveryService } from './discovery.service.js';

function localTestDatabaseUrl(): string | null {
  const raw = process.env.CHOCOLATE_TEST_DATABASE_URL;
  if (!raw) return null;
  const url = new URL(raw);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, '')).toLowerCase();
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(hostname) || !databaseName.includes('test')) {
    throw new Error('Discovery feed integration tests require CHOCOLATE_TEST_DATABASE_URL to use a local host and a database name containing "test". DATABASE_URL is never used.');
  }
  return raw;
}

const testDatabaseUrl = localTestDatabaseUrl();
const postgresDescribe = testDatabaseUrl ? describe : describe.skip;
const prisma = testDatabaseUrl ? new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl }) }) : null;
const ownedUserIds = new Set<string>();
const viewerId = randomUUID();
const marker = `fx${randomUUID().slice(0, 8)}`;
const intentSecret = 'test-only-contact-lock-hmac-secret-2026-stage-one';
const previousContactLockSecret = process.env.CONTACT_LOCK_HMAC_SECRET;
const service = prisma ? new DiscoveryService(prisma as never, new DiscoveryPrivacyService(prisma as never)) : null;
const ids = {
  casualMusicActive: randomUUID(),
  seriousMusicActive: randomUUID(),
  bothTravelAdventurous: randomUUID(),
  casualTravelAdventurous: randomUUID(),
  casualWrongLifestyle: randomUUID(),
  casualWrongInterest: randomUUID(),
  casualBelowAge: randomUUID(),
  casualAboveAge: randomUUID(),
};

function dateOfAge(age: number): Date {
  const today = new Date();
  const date = new Date(Date.UTC(today.getUTCFullYear() - age, today.getUTCMonth(), today.getUTCDate()));
  return date;
}

async function createEligibleUser(input: {
  id: string;
  name: string;
  age: number;
  intents: string[];
  interests: string[];
  lifestyles: string[];
  viewer?: boolean;
}) {
  if (!prisma) throw new Error('Local test database is unavailable.');
  const { id, name, age, intents, interests, lifestyles, viewer = false } = input;
  ownedUserIds.add(id);
  await prisma.user.create({
    data: {
      id,
      fullName: name,
      email: `${id}@example.test`,
      mobileNumber: `+1${id.replaceAll('-', '').slice(0, 10)}`,
      dateOfBirth: dateOfAge(age),
      is18PlusDeclared: true,
      ageDeclarationAt: new Date(),
    },
  });
  await prisma.profile.create({
    data: {
      userId: id,
      displayName: name,
      genderIdentity: viewer ? 'Woman' : 'Man',
      bio: 'Controlled discovery integration fixture.',
      completedAt: new Date(),
      interestedIn: { create: [{ value: viewer ? 'Men' : 'Women' }] },
      interests: { create: interests.map(value => ({ value })) },
      lifestyles: { create: lifestyles.map(value => ({ value })) },
    },
  });
  if (intents.length) await prisma.datingIntentSelection.createMany({ data: intents.map(intent => ({ userId: id, intent })) });
  if (viewer) await prisma.discoveryModeSelection.create({ data: { userId: id, mode: 'algorithmic' } });

  const verificationAssetId = randomUUID();
  const photoAssetId = randomUUID();
  await prisma.mediaAsset.createMany({
    data: [
      { id: verificationAssetId, userId: id, type: 'AGE_INTERVIEW_VIDEO', processingStatus: 'READY', storageKey: `${id}/verification.mp4`, originalSizeBytes: 100n, mimeType: 'video/mp4', format: 'mp4', width: 1, height: 1, durationSeconds: 1 },
      { id: photoAssetId, userId: id, type: 'PROFILE_PHOTO', processingStatus: 'READY', storageKey: `${id}/photo.jpg`, originalSizeBytes: 100n, mimeType: 'image/jpeg', format: 'jpg', width: 1, height: 1 },
    ],
  });
  const sessionId = randomUUID();
  await prisma.verificationSession.create({
    data: {
      id: sessionId,
      userId: id,
      challengeTokenHash: `challenge-${id}`,
      challengeInstructions: { fixture: true },
      expiresAt: new Date(Date.now() + 60_000),
      status: 'CONSUMED',
      consumedAt: new Date(),
      mediaAssetId: verificationAssetId,
    },
  });
  await prisma.humanVerification.create({
    data: {
      userId: id,
      sessionId,
      mediaAssetId: verificationAssetId,
      mediaAssetType: 'AGE_INTERVIEW_VIDEO',
      mediaProcessingStatus: 'READY',
      status: 'VERIFIED',
      contentSha256: 'a'.repeat(64),
      checks: { fixture: true },
    },
  });
  await prisma.profilePhoto.create({ data: { userId: id, assetId: photoAssetId, position: 0, isMain: true } });
}

async function setMode(mode: 'algorithmic' | 'browse') {
  if (!prisma) throw new Error('Local test database is unavailable.');
  await prisma.discoveryModeSelection.deleteMany({ where: { userId: viewerId } });
  await prisma.discoveryModeSelection.create({ data: { userId: viewerId, mode } });
}

async function cleanupFixtures() {
  if (!prisma || !ownedUserIds.size) return;
  const userIds = [...ownedUserIds];
  await prisma.humanVerification.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.verificationSession.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.profilePhoto.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.mediaAsset.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  ownedUserIds.clear();
}

async function collectIds(mode: 'algorithmic' | 'browse', intent: 'casual' | 'serious', filters: { minAge?: number; maxAge?: number } = {}) {
  if (!service) throw new Error('Local test database is unavailable.');
  await setMode(mode);
  const results: string[] = [];
  for (let page = 0; page < 8; page += 1) {
    const rows = await service.getFeed(viewerId, { mode, intent, page, pageSize: 2, query: marker, ...filters });
    results.push(...rows.map(row => row.id));
    if (rows.length < 2) break;
  }
  return results;
}

postgresDescribe('Discovery feed combined eligibility (local PostgreSQL)', () => {
  beforeAll(async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = intentSecret;
    await prisma!.$connect();
    await createEligibleUser({ id: viewerId, name: `${marker} viewer`, age: 35, intents: ['casual', 'serious'], interests: [], lifestyles: [], viewer: true });
    const fixtureRows = [
      { id: ids.casualMusicActive, suffix: 'casual-music-active', age: 30, intents: ['casual'], interests: ['Music'], lifestyles: ['Active'] },
      { id: ids.seriousMusicActive, suffix: 'serious-music-active', age: 30, intents: ['serious'], interests: ['Music'], lifestyles: ['Active'] },
      { id: ids.bothTravelAdventurous, suffix: 'both-travel-adventure', age: 29, intents: ['casual', 'serious'], interests: ['Travel'], lifestyles: ['Adventurous'] },
      { id: ids.casualTravelAdventurous, suffix: 'casual-travel-adventure', age: 29, intents: ['casual'], interests: ['Travel'], lifestyles: ['Adventurous'] },
      { id: ids.casualWrongLifestyle, suffix: 'casual-wrong-lifestyle', age: 30, intents: ['casual'], interests: ['Music'], lifestyles: ['Relaxed'] },
      { id: ids.casualWrongInterest, suffix: 'casual-wrong-interest', age: 30, intents: ['casual'], interests: ['Art'], lifestyles: ['Active'] },
      { id: ids.casualBelowAge, suffix: 'casual-below-age', age: 24, intents: ['casual'], interests: ['Music'], lifestyles: ['Active'] },
      { id: ids.casualAboveAge, suffix: 'casual-above-age', age: 34, intents: ['casual'], interests: ['Music'], lifestyles: ['Active'] },
    ];
    for (const row of fixtureRows) {
      await createEligibleUser({ ...row, name: `${marker} ${row.suffix.slice(0, 18)}` });
    }
    await prisma!.browsePreference.upsert({
      where: { userId: viewerId },
      create: { userId: viewerId, minAge: 28, maxAge: 32, interests: ['Music', 'Travel'], lifestyles: ['Active', 'Adventurous'] },
      update: { minAge: 28, maxAge: 32, interests: ['Music', 'Travel'], lifestyles: ['Active', 'Adventurous'] },
    });
  });

  afterEach(async () => {
    await cleanupFixtures();
  });

  afterAll(async () => {
    if (prisma) {
      await cleanupFixtures();
      await prisma.$disconnect();
    }
    if (previousContactLockSecret === undefined) delete process.env.CONTACT_LOCK_HMAC_SECRET;
    else process.env.CONTACT_LOCK_HMAC_SECRET = previousContactLockSecret;
  });

  it('returns the controlled candidate IDs for all six mode, intent, Browse, and age combinations across pages', async () => {
    const algorithmicCasual = await collectIds('algorithmic', 'casual');
    expect(new Set(algorithmicCasual)).toEqual(new Set([
      ids.casualMusicActive, ids.bothTravelAdventurous, ids.casualTravelAdventurous,
      ids.casualWrongLifestyle, ids.casualWrongInterest, ids.casualBelowAge, ids.casualAboveAge,
    ]));

    const algorithmicSerious = await collectIds('algorithmic', 'serious');
    expect(new Set(algorithmicSerious)).toEqual(new Set([ids.seriousMusicActive, ids.bothTravelAdventurous]));

    await prisma!.browsePreference.update({ where: { userId: viewerId }, data: { interests: [], lifestyles: [] } });
    const browseCasual = await collectIds('browse', 'casual');
    expect(new Set(browseCasual)).toEqual(new Set([
      ids.casualMusicActive, ids.bothTravelAdventurous, ids.casualTravelAdventurous,
      ids.casualWrongLifestyle, ids.casualWrongInterest, ids.casualBelowAge, ids.casualAboveAge,
    ]));

    const browseSerious = await collectIds('browse', 'serious');
    expect(new Set(browseSerious)).toEqual(new Set([ids.seriousMusicActive, ids.bothTravelAdventurous]));

    await prisma!.browsePreference.update({
      where: { userId: viewerId },
      data: { minAge: 28, maxAge: 32, interests: ['Music', 'Travel'], lifestyles: ['Active', 'Adventurous'] },
    });
    const combinedBrowseCasual = await collectIds('browse', 'casual', { minAge: 25, maxAge: 30 });
    expect(new Set(combinedBrowseCasual)).toEqual(new Set([ids.casualMusicActive, ids.bothTravelAdventurous, ids.casualTravelAdventurous]));

    await prisma!.browsePreference.update({ where: { userId: viewerId }, data: { interests: [], lifestyles: ['Active', 'Adventurous'] } });
    const browseWithoutInterestFilter = await collectIds('browse', 'casual', { minAge: 25, maxAge: 30 });
    expect(new Set(browseWithoutInterestFilter)).toEqual(new Set([
      ids.casualMusicActive, ids.bothTravelAdventurous, ids.casualTravelAdventurous, ids.casualWrongInterest,
    ]));

    await prisma!.browsePreference.update({ where: { userId: viewerId }, data: { interests: ['Music', 'Travel'], lifestyles: [] } });
    const browseWithoutLifestyleFilter = await collectIds('browse', 'casual', { minAge: 25, maxAge: 30 });
    expect(new Set(browseWithoutLifestyleFilter)).toEqual(new Set([
      ids.casualMusicActive, ids.bothTravelAdventurous, ids.casualTravelAdventurous, ids.casualWrongLifestyle,
    ]));

    const algorithmicCasualAge = await collectIds('algorithmic', 'casual', { minAge: 25, maxAge: 32 });
    expect(new Set(algorithmicCasualAge)).toEqual(new Set([
      ids.casualMusicActive, ids.bothTravelAdventurous, ids.casualTravelAdventurous,
      ids.casualWrongLifestyle, ids.casualWrongInterest,
    ]));
  });
});
