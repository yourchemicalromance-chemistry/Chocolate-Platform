import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileReactionType } from '../generated/prisma/client.js';
import { DiscoveryService } from './discovery.service.js';
const AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID = '00000000-0000-4000-8000-000000000001';
const AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID = AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID;

function kismatHarness(candidateIds: string[], point?: { latitude: number; longitude: number; radiusKm: number; areaLabel: string }, incompatibleIds: string[] = [], syntheticIds: string[] = []) {
  const candidates = candidateIds.map(userId => ({ userId, distanceBand: null, isSynthetic: syntheticIds.includes(userId) }));
  const profiles = candidateIds.map((userId, index) => ({
    userId,
    displayName: `Candidate ${index}`,
    genderIdentity: 'Man',
    bio: null,
    owner: { dateOfBirth: new Date('1990-01-01') },
    interestedIn: [{ value: incompatibleIds.includes(userId) ? 'Men' : 'Everyone' }],
    interests: [],
    photos: [{ asset: { id: `photo-${index}` } }],
  }));
  const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
    .mockResolvedValueOnce(point ? [point] : []).mockResolvedValueOnce(candidates);
  const prisma = {
    discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'kismat' }]) },
    profile: {
      findUnique: vi.fn(async () => ({ completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }], owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') } })),
      findMany: vi.fn(async (query: any) => query.include
        ? profiles
        : (query.where.userId.in as string[]).map(userId => ({ userId, interests: [], lifestyles: [], values: [], conversationStyles: [], languages: [] }))),
    },
    user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
    $queryRaw: raw,
  };
  const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);
  return { service, prisma, raw };
}

describe('DiscoveryService', () => {
  beforeEach(() => { process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID; });
  afterEach(() => { delete process.env.CONTACT_LOCK_HMAC_SECRET; delete process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS; });

  it.each(['Man', 'Woman', 'Non-binary', 'Genderqueer', 'Another identity'])('applies the exact %s gender identity alongside optional age bounds', async genderIdentity => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      profile: { findUnique: vi.fn(async () => ({
        completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
      })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);

    await service.getFeed('viewer-id', { mode: 'algorithmic', intent: 'casual', minAge: 25, maxAge: 35, genderIdentity });

    const sql = JSON.stringify(raw.mock.calls[1]);
    expect(sql).toContain('dateOfBirth');
    expect(sql).toContain('genderIdentity');
    expect(sql).toContain('25');
    expect(sql).toContain('36');
    expect(sql).toContain(genderIdentity);
  });

  it('does not add a gender predicate when no gender filter is selected', async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      profile: { findUnique: vi.fn(async () => ({
        completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
      })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);

    await service.getFeed('viewer-id', { mode: 'algorithmic', intent: 'casual' });

    const sql = JSON.stringify(raw.mock.calls[1]);
    expect(sql).not.toContain('p.\\\"genderIdentity\\\" =');
    expect(sql).toContain('18 years');
  });

  it.each([
    { mode: 'algorithmic' as const, expected: ['candidate-b', 'candidate-a', 'candidate-c'] },
    { mode: 'browse' as const, expected: ['candidate-b', 'candidate-a', 'candidate-c'] },
  ])('returns compatibility scores as metadata without reordering $mode candidates', async ({ mode, expected }) => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const candidateIds = ['candidate-b', 'candidate-a', 'candidate-c'];
    const candidateRows = candidateIds.map(userId => ({ userId, distanceBand: null, isSynthetic: false, location: null }));
    const targets = candidateIds.map(userId => ({
      userId,
      displayName: userId,
      genderIdentity: 'Man',
      bio: null,
      owner: { dateOfBirth: new Date('1990-01-01') },
      interestedIn: [{ value: 'Everyone' }],
      interests: [{ value: userId === 'candidate-a' ? 'Music' : 'Art' }],
      photos: [{ asset: { id: `photo-${userId}` } }],
    }));
    const scoringProfiles = [
      { userId: 'viewer-id', interests: [{ value: 'Music' }], lifestyles: [], values: [], conversationStyles: [], languages: [] },
      { userId: 'candidate-a', interests: [{ value: 'Music' }], lifestyles: [], values: [], conversationStyles: [], languages: [] },
      { userId: 'candidate-b', interests: [{ value: 'Art' }], lifestyles: [], values: [], conversationStyles: [], languages: [] },
    ];
    const raw = vi.fn(async (query: TemplateStringsArray): Promise<unknown[]> => {
      const sql = query.join(' ');
      if (sql.trimStart().startsWith('SELECT ROUND(ST_Y')) return [];
      if (sql.includes('SELECT u."id" AS "userId"')) return candidateRows;
      return [];
    });
    const prisma = {
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      browsePreference: { findUnique: vi.fn(async () => ({ minAge: 18, maxAge: 100, interests: ['Art'], lifestyles: [] })) },
      profile: {
        findUnique: vi.fn(async () => ({ completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }], owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') } })),
        findMany: vi.fn(async (input: { include?: unknown }) => input.include ? targets : scoringProfiles),
      },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);

    const profiles = await service.getFeed('viewer-id', { mode, intent: 'casual', page: 0, pageSize: 30 });

    expect(profiles.map(profile => profile.id)).toEqual(expected);
    const candidateA = profiles.find(profile => profile.id === 'candidate-a');
    const candidateB = profiles.find(profile => profile.id === 'candidate-b');
    expect(candidateA).toMatchObject({ compatibilityPercentage: 20, evidenceCoveragePercentage: 20, scoreVersion: 'profile-v1' });
    expect(candidateB).toMatchObject({ compatibilityPercentage: 0, evidenceCoveragePercentage: 20, scoreVersion: 'profile-v1' });
    const candidateC = profiles.find(profile => profile.id === 'candidate-c');
    expect(candidateC).toMatchObject({ compatibilityPercentage: null, compatibilityStatus: 'insufficient_information' });
    expect(candidateC?.compatibilityDimensions?.interests).toEqual({ percentage: null, status: 'insufficient_information' });
    const eligibilitySql = raw.mock.calls.find(([query]) => query.join(' ').includes('SELECT u."id" AS "userId"'))?.[0].join(' ') ?? '';
    expect(eligibilitySql).not.toMatch(/compatibility|scoreVersion/i);
  });

  it('resets only current-user PASS reactions for the choc50-v1 synthetic batch', async () => {
    const deleteMany = vi.fn(async () => ({ count: 7 }));
    const service = new DiscoveryService({ profileReaction: { deleteMany } } as never, {} as never);

    await expect(service.resetSyntheticImpressions(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID)).resolves.toEqual({ resetCount: 7 });
    expect(deleteMany).toHaveBeenCalledWith({ where: {
      actorId: AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID,
      action: ProfileReactionType.PASS,
      target: { is: { isSynthetic: true, syntheticBatchId: 'choc50-v1' } },
    } });
  });

  it('rejects a requested feed intent that differs from the saved intent preference', async () => {
    const findSavedModes = vi.fn(async () => [{ mode: 'algorithmic' }]);
    const findSavedIntents = vi.fn(async () => [{ intent: 'serious' }]);
    const raw = vi.fn(async () => []);
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: findSavedModes },
      datingIntentSelection: { findMany: findSavedIntents },
      $queryRaw: raw,
    } as never, {} as never);

    await expect(service.getFeed('viewer-id', { mode: 'algorithmic', intent: 'casual' }))
      .rejects.toMatchObject({ status: 403 });
    expect(findSavedIntents).toHaveBeenCalledWith({ where: { userId: 'viewer-id' }, select: { intent: true } });
    expect(raw).not.toHaveBeenCalled();
  });

  it.each(['algorithmic', 'browse'] as const)('filters candidate intent in SQL before ordering and pagination for %s', async mode => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      browsePreference: { findUnique: vi.fn(async () => ({ minAge: 18, maxAge: 100, interests: [], lifestyles: [] })) },
      profile: { findUnique: vi.fn(async () => ({
        completedAt: new Date(), interestedIn: [{ value: 'Everyone' }],
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
      })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);

    await service.getFeed('viewer-id', { mode, intent: 'casual', page: 1, pageSize: 2 });
    const queryCall = raw.mock.calls.at(-1);
    if (!queryCall) throw new Error('Expected a normal discovery candidate query.');
    const serializedCall = JSON.stringify(queryCall);
    expect(serializedCall).toContain('DatingIntentSelection');
    expect(serializedCall).toContain('candidate_intent');
    expect(serializedCall).toContain('casual');
    const parameters = queryCall.slice(1).map(value => JSON.stringify(value));
    const candidateIntentParameter = parameters.findIndex(value => value.includes('candidate_intent'));
    expect(candidateIntentParameter).toBeGreaterThanOrEqual(0);
    const orderParameter = parameters.findIndex(value => value.includes('ORDER BY CASE WHEN origin'));
    const pageParameter = parameters.findIndex(value => value.includes('LIMIT'));
    expect(parameters[orderParameter]).toContain('ST_Distance');
    expect(parameters[orderParameter]).toContain('createdAt');
    expect(parameters[orderParameter]).toContain('DESC');
    expect(orderParameter).toBeGreaterThan(candidateIntentParameter);
    expect(pageParameter).toBeGreaterThan(orderParameter);
  });

  it('requires an explicit selected intent for normal Algorithmic and Browse feeds', async () => {
    const findSavedModes = vi.fn(async () => [{ mode: 'algorithmic' }]);
    const findSavedIntents = vi.fn(async () => [{ intent: 'casual' }]);
    const raw = vi.fn(async () => []);
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: findSavedModes },
      datingIntentSelection: { findMany: findSavedIntents },
      $queryRaw: raw,
    } as never, {} as never);

    await expect(service.getFeed('viewer-id', { mode: 'algorithmic' })).rejects.toMatchObject({ status: 400 });
    expect(findSavedIntents).not.toHaveBeenCalled();
    expect(raw).not.toHaveBeenCalled();
  });

  it('persists a location search and uses its real radius result query', async () => {
    const execute = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => 1);
    const prisma = { $executeRaw: execute };
    const visibility = {};
    const service = new DiscoveryService(prisma as never, visibility as never);
    const feed = vi.spyOn(service, 'getFeed').mockResolvedValue([{ id: 'real-profile' }] as never);
    await expect(service.locationSearch('viewer-id', { latitude: 13.08, longitude: 80.27, locationLabel: 'Chennai', radiusKm: 25 })).resolves.toEqual([{ id: 'real-profile' }]);
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][0].join(' ')).toContain('ST_SetSRID(ST_MakePoint');
    expect(execute.mock.calls[0][2]).toBe(80.27);
    expect(execute.mock.calls[0][3]).toBe(13.08);
    expect(feed).toHaveBeenCalledWith('viewer-id', { locationFilter: 'search' });
  });

  it('applies verified, privacy, distance and contact filters in discovery SQL', async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const prisma = {
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) },
      profile: { findUnique: vi.fn(async () => ({ completedAt: new Date(), interestedIn: [{ value: 'Everyone' }], genderIdentity: 'Woman', owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') } })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);
    await expect(service.getFeed('viewer-id', { mode: 'algorithmic', locationFilter: 'nearby' })).rejects.toMatchObject({ status: 400 });
    raw.mockReset().mockResolvedValueOnce([{ latitude: 13, longitude: 80, radiusKm: 25, areaLabel: 'Chennai' }]).mockResolvedValueOnce([]);
    await expect(service.getFeed('viewer-id', { mode: 'algorithmic', locationFilter: 'nearby' })).resolves.toEqual([]);
    expect(raw.mock.calls[0][0].join(' ')).toContain('ROUND(ST_Y');
    expect(raw.mock.calls[0][0].join(' ')).toContain('ROUND(ST_X');
    const sql = raw.mock.calls[1][0].join(' ');
    expect(sql).toContain('u."dateOfBirth" <= CURRENT_DATE - INTERVAL \'18 years\'');
    expect(sql).toContain('"HumanVerification"');
    expect(sql).toContain('undiscoverableEnabled');
    expect(sql).toContain('ProfileContactHash');
    expect(sql).toContain('AreaExclusionZone');
    expect(sql).toContain('zone."radiusKm" * 1000');
    expect(sql).toContain('neighbourhoodLockEnabled');
    expect(sql).not.toContain('viewer_privacy');
    expect(sql).toContain('ST_DWithin');
    expect(sql).toContain('AND viewer_loc."location" IS NOT NULL');
    expect(sql).not.toContain('viewer_search');
    expect(sql).toContain('ROUND(ST_X(gl."location"::geometry)');
    expect(sql).toContain('"processingStatus" = \'READY\'');
    expect(JSON.stringify(raw.mock.calls[1])).toContain('LIMIT');
    expect(JSON.stringify(raw.mock.calls[1])).toContain('OFFSET');
    expect(sql).toContain('distanceBand');
    expect(sql).toContain('EXISTS (SELECT 1 FROM "HumanVerification"');
    expect(sql).not.toContain('JOIN "HumanVerification"');
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM "UserBlock"');
  });

  it('scopes the age-interview discovery exception to the allowlisted viewer and exact synthetic batch', async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
      .mockResolvedValueOnce([{ latitude: 13, longitude: 80, radiusKm: 25, areaLabel: 'Chennai' }])
      .mockResolvedValueOnce([]);
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) },
      profile: { findUnique: vi.fn(async () => ({ completedAt: new Date(), interestedIn: [{ value: 'Everyone' }], genderIdentity: 'Woman', owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01'), isSynthetic: false } })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);
    await service.getFeed(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID, { mode: 'algorithmic', locationFilter: 'nearby' });
    const [query, ...params] = raw.mock.calls[1];
    expect(query.join(' ')).toContain('"syntheticBatchId"');
    expect(query.join(' ')).toContain('"HumanVerification"');
    expect(params).toContain(true);
    expect(params).toContain('chocolate-discovery-60-v1');
  });

  it('fills an eligible feed page across raw candidate batches filtered by meeting preferences', async () => {
    const candidate = (userId: string) => ({ userId, distanceBand: null, isSynthetic: false, location: null });
    const candidateBatches = [
      [candidate('compatible-first'), candidate('incompatible-middle')],
      [candidate('compatible-later'), candidate('compatible-last')],
    ];
    const profiles = [
      ['compatible-first', 'Everyone'],
      ['incompatible-middle', 'Men'],
      ['compatible-later', 'Everyone'],
      ['compatible-last', 'Everyone'],
    ].map(([userId, preference], index) => ({
      userId,
      displayName: `Candidate ${index}`,
      genderIdentity: 'Man',
      bio: null,
      owner: { dateOfBirth: new Date('1990-01-01') },
      interestedIn: [{ value: preference }],
      interests: [],
      photos: [{ asset: { id: `photo-${index}` } }],
    }));
    let rawCallCount = 0;
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => {
      rawCallCount += 1;
      if (rawCallCount === 1) return [];
      return candidateBatches.shift() ?? [];
    });
    const prisma = {
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      profile: {
        findUnique: vi.fn(async () => ({
          completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
          owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
        })),
        findMany: vi.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
          profiles.filter(profile => where.userId.in.includes(profile.userId))),
      },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);

    const result = await service.getFeed('viewer-id', { mode: 'algorithmic', intent: 'casual', page: 0, pageSize: 2 });

    expect(result.map(profile => profile.id)).toEqual(['compatible-first', 'compatible-later']);
    expect(raw).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(raw.mock.calls.slice(1))).toContain('LIMIT');
    expect(JSON.stringify(raw.mock.calls.slice(1))).toContain('OFFSET');
    expect(JSON.stringify(raw.mock.calls.slice(1)).match(/undiscoverableEnabled/g)).toHaveLength(3);
    expect(JSON.stringify(raw.mock.calls.slice(1)).match(/AreaExclusionZone/g)).not.toBeNull();
    expect(JSON.stringify(raw.mock.calls.slice(1)).match(/neighbourhoodLockEnabled/g)).not.toBeNull();
    expect(JSON.stringify(raw.mock.calls.slice(1)).match(/UserBlock/g)).not.toBeNull();
    expect(JSON.stringify(raw.mock.calls.slice(1)).match(/SavedProfile/g)).not.toBeNull();
    expect(JSON.stringify(raw.mock.calls.slice(1)).match(/ProfileReaction/g)).not.toBeNull();
  });

  it('returns the production distance band and candidate area label without coordinates', async () => {
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
      .mockResolvedValueOnce([{ latitude: 13, longitude: 80, radiusKm: 25, areaLabel: 'Viewer area' }])
      .mockResolvedValueOnce([{
        userId: 'candidate-id', distanceBand: 'Within 10 km', isSynthetic: false,
        location: 'Candidate neighborhood',
      }]);
    const prisma = {
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) },
      profile: {
        findUnique: vi.fn(async () => ({
          completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
          owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
        })),
        findMany: vi.fn(async () => [{
          userId: 'candidate-id', displayName: 'Candidate', genderIdentity: 'Man', bio: 'A profile.',
          interestedIn: [{ value: 'Everyone' }], interests: [], owner: { dateOfBirth: new Date('1990-01-01') },
          photos: [{ asset: { id: 'photo-id' } }],
        }]),
      },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);

    const result = await service.getFeed('viewer-id', { locationFilter: 'nearby' });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ distanceKm: null, distanceBand: 'Within 10 km', location: 'Candidate neighborhood' });
    expect(result[0]).not.toHaveProperty('latitude');
    expect(result[0]).not.toHaveProperty('longitude');
  });

  it.each([
    ['inactive', 'SUSPENDED', new Date('1990-01-01')],
    ['underage', 'ACTIVE', new Date('2010-01-01')],
  ])('does not serve a discovery feed to an %s viewer', async (_label, accountStatus, dateOfBirth) => {
    const query = vi.fn();
    const prisma = { discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) }, datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) }, profile: { findUnique: vi.fn(async () => ({ completedAt: new Date(), interestedIn: [{ value: 'Everyone' }], owner: { accountStatus, dateOfBirth } })) }, $queryRaw: query };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);
    await expect(service.getFeed('viewer-id', { mode: 'algorithmic', intent: 'casual' })).rejects.toMatchObject({ status: 403 });
    expect(query).not.toHaveBeenCalled();
  });

  it('requires one saved discovery mode and rejects requests for another mode', async () => {
    const findMany = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ mode: 'nearby' }])
      .mockResolvedValueOnce([{ mode: 'algorithmic' }, { mode: 'browse' }]).mockResolvedValueOnce([{ mode: 'browse' }]);
    const service = new DiscoveryService({ discoveryModeSelection: { findMany } } as never, {} as never);
    await expect(service.getFeed('viewer-id', { mode: 'algorithmic' })).rejects.toMatchObject({ status: 400 });
    await expect(service.getFeed('viewer-id', { mode: 'algorithmic' })).rejects.toMatchObject({ status: 400 });
    await expect(service.getFeed('viewer-id', { mode: 'algorithmic' })).rejects.toMatchObject({ status: 409 });
    await expect(service.getFeed('viewer-id', { mode: 'algorithmic' })).rejects.toMatchObject({ status: 403 });
  });

  it('excludes synthetic profiles from a non-allowlisted KISMAT draw', async () => {
    const { service, raw } = kismatHarness(['candidate-a', 'candidate-b', 'candidate-c'], undefined, [], ['candidate-c']);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.9);
    try {
      const result = await service.getFeed('viewer-id', { mode: 'kismat', page: 4, pageSize: 1 });
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('candidate-b');
      expect(result[0].cardMarker).toBeUndefined();
      expect(result[0].verified).toBe(true);
      expect(result[0].compatibilityPercentage).toBeNull();
      expect(result[0].compatibilityStatus).toBe('insufficient_information');
      expect(JSON.stringify(result)).not.toMatch(/syntheticBatchId|syntheticRefId|isSynthetic/);
      const sql = raw.mock.calls[1][0].join(' ');
      expect(sql).toContain('undiscoverableEnabled');
      expect(sql).toContain('"id" <>');
      expect(sql).toContain('"isSynthetic"');
      expect(JSON.stringify(raw.mock.calls[1])).not.toContain('ORDER BY');
      expect(JSON.stringify(raw.mock.calls[1])).not.toContain('LIMIT');
      expect(JSON.stringify(raw.mock.calls[1])).not.toContain('OFFSET');
      expect(sql).not.toContain('History');
    } finally {
      random.mockRestore();
    }
  });

  it('allows only the configured viewer to draw synthetic profiles in KISMAT', async () => {
    const { service } = kismatHarness(['candidate-a', 'candidate-b', 'candidate-c'], undefined, [], ['candidate-c']);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.9);
    try {
      const result = await service.getFeed(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID, { mode: 'kismat' });
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ id: 'candidate-c', cardMarker: 'Ⓢ', verified: false });
    } finally {
      random.mockRestore();
    }
  });

  it('prevents synthetic accounts from discovering genuine profiles', async () => {
    const raw = vi.fn(async () => []);
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'kismat' }]) },
      profile: { findUnique: vi.fn(async () => ({
        completedAt: new Date(), interestedIn: [{ value: 'Everyone' }], genderIdentity: 'Woman',
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01'), isSynthetic: true },
      })) },
      $queryRaw: raw,
    } as never, {} as never);

    await expect(service.getFeed('synthetic-account', { mode: 'kismat' })).rejects.toMatchObject({ status: 403 });
    expect(raw).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'algorithmic' as const, viewer: 'ordinary', expected: ['genuine-candidate'] },
    { mode: 'browse' as const, viewer: 'ordinary', expected: ['genuine-candidate'] },
    { mode: 'algorithmic' as const, viewer: 'allowlisted', expected: ['genuine-candidate', 'synthetic-candidate'] },
    { mode: 'browse' as const, viewer: 'allowlisted', expected: ['genuine-candidate', 'synthetic-candidate'] },
  ])('isolates synthetic profiles in $mode discovery for $viewer accounts', async ({ mode, viewer, expected }) => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const userId = viewer === 'allowlisted' ? AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID : 'ordinary-viewer';
    const candidateRows = [
      { userId: 'genuine-candidate', distanceBand: null, isSynthetic: false, location: null },
      { userId: 'synthetic-candidate', distanceBand: null, isSynthetic: true, location: null },
    ];
    const candidateProfiles = candidateRows.map(row => ({
      userId: row.userId, displayName: row.userId, genderIdentity: 'Man', bio: null,
      owner: { dateOfBirth: new Date('1990-01-01') }, interestedIn: [{ value: 'Everyone' }],
      interests: [], photos: [{ asset: { id: `photo-${row.userId}` } }],
    }));
    const scoringProfiles = [userId, ...candidateRows.map(row => row.userId)].map(id => ({
      userId: id, interests: [], lifestyles: [], values: [], conversationStyles: [], languages: [],
    }));
    const raw = vi.fn(async (query: TemplateStringsArray): Promise<unknown[]> =>
      query.join(' ').includes('SELECT u."id" AS "userId"') ? candidateRows : [],
    );
    const prisma = {
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      browsePreference: { findUnique: vi.fn(async () => null) },
      profile: {
        findUnique: vi.fn(async () => ({ completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }], owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01'), isSynthetic: false } })),
        findMany: vi.fn(async ({ include }: any) => include ? candidateProfiles : scoringProfiles),
      },
      user: { findUnique: vi.fn(async () => ({ email: null, mobileNumber: null })) },
      $queryRaw: raw,
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);

    const profiles = await service.getFeed(userId, { mode, intent: 'casual', page: 0, pageSize: 30 });

    expect(profiles.map(profile => profile.id)).toEqual(expected);
    const candidateQuery = raw.mock.calls.find(([query]) => query.join(' ').includes('SELECT u."id" AS "userId"'))![0].join(' ');
    expect(candidateQuery).toContain('"isSynthetic"');
  });

  it('keeps the fixture marker off profile detail and does not claim synthetic verification publicly', async () => {
    const service = new DiscoveryService({
      profile: { findUnique: vi.fn(async () => ({
        userId: 'candidate-id', displayName: 'Asha Mehta', genderIdentity: 'Woman', bio: 'A short profile.', selectedPrompt: 'A thoughtful answer.',
        interestedIn: [{ value: 'Men' }], languages: [], lifestyles: [], values: [], conversationStyles: [],
        photos: [{ asset: { id: 'asset-id' }, isMain: true }], owner: { isSynthetic: true },
      })) },
      savedProfile: { findUnique: vi.fn(async () => null) },
      humanVerification: { findFirst: vi.fn(async () => ({ id: 'fixture-id' })) },
      datingIntentSelection: { findMany: vi.fn(async () => []) },
    } as never, { canAccessProfile: vi.fn(async () => true) } as never);
    vi.spyOn(service, 'getFeed').mockResolvedValue([{
      id: 'candidate-id', name: 'Asha Mehta', age: 28, distanceKm: null, distanceBand: null, location: '', profession: '',
      interests: '', about: 'A short profile.', image: '/photo', online: false, isSaved: false, cardMarker: 'Ⓢ',
      compatibilityPercentage: 50,
      compatibilityStatus: 'available',
      compatibilityDimensions: {
        interests: { percentage: 50, status: 'available' },
        lifestyle: { percentage: null, status: 'insufficient_information' },
        values: { percentage: null, status: 'insufficient_information' },
        conversationStyles: { percentage: null, status: 'insufficient_information' },
        languages: { percentage: null, status: 'insufficient_information' },
      },
      dimensionCoverage: { availableDimensions: 1, totalDimensions: 5, percentage: 20 },
      evidenceCoveragePercentage: 20,
      scoreVersion: 'profile-v1',
    }] as never);
    const detail = await service.getProfile('viewer-id', 'candidate-id');
    expect(detail).not.toHaveProperty('cardMarker');
    expect(detail).not.toHaveProperty('isSynthetic');
    expect(detail).not.toHaveProperty('syntheticBatchId');
    expect(detail).not.toHaveProperty('syntheticRefId');
    expect(detail.verified).toBe(false);
    expect(detail.compatibilityPercentage).toBe(50);
    expect(detail.compatibilityDimensions?.interests).toEqual({ percentage: 50, status: 'available' });
  });

  it('applies Nearby radius filtering before KISMAT draws', async () => {
    const { service, raw } = kismatHarness(['nearby-candidate'], { latitude: 13, longitude: 80, radiusKm: 25, areaLabel: 'Chennai' });
    const result = await service.getFeed('viewer-id', { mode: 'kismat', locationFilter: 'nearby' });
    expect(result).toHaveLength(1);
    const sql = raw.mock.calls[1][0].join(' ');
    expect(sql).toContain('ST_DWithin');
    expect(JSON.stringify(raw.mock.calls[1])).toContain('25000');
  });

  it('returns no draw when the privacy-filtered candidate pool is empty', async () => {
    const { service, raw, prisma } = kismatHarness([]);
    await expect(service.getFeed('viewer-id', { mode: 'kismat' })).resolves.toEqual([]);
    expect(raw.mock.calls[1][0].join(' ')).toContain('NOT COALESCE(candidate_privacy."undiscoverableEnabled", false)');
    expect(prisma.profile.findMany).not.toHaveBeenCalled();
  });

  it('filters incompatible profiles before random KISMAT selection', async () => {
    const { service } = kismatHarness(['candidate-a', 'incompatible', 'candidate-c'], undefined, ['incompatible']);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.75);
    try {
      const result = await service.getFeed('viewer-id', { mode: 'kismat' });
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('candidate-c');
      expect(result[0].id).not.toBe('incompatible');
    } finally {
      random.mockRestore();
    }
  });

  it('persists incoming Chocolate notification and creates a reciprocal Chocolate match under the pair lock', async () => {
    const transactionOrder: string[] = [];
    const createMatch = vi.fn(async () => ({ id: 'match-id' }));
    const notificationUpsert = vi.fn(async () => ({}));
    const tx = {
      $queryRaw: vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => {
        await Promise.resolve();
        transactionOrder.push('lock');
        return [{ locked: 1 }];
      }),
      userBlock: { findFirst: vi.fn(async () => { transactionOrder.push('after-lock'); return null; }) },
      user: { findUnique: vi.fn(async () => ({ accountStatus: 'ACTIVE', isSynthetic: false })) },
      profileReaction: {
        findUnique: vi.fn(async ({ where }: any) => where.actorId_targetId_action.actorId === 'target-id' ? { id: 'incoming', createdAt: new Date('2026-01-01') } : null), deleteMany: vi.fn(async () => ({ count: 0 })), upsert: vi.fn(async () => ({ createdAt: new Date('2026-01-01') })),
      },
      profileReactionHistory: { create: vi.fn(async () => ({})) },
      notification: { upsert: notificationUpsert },
      match: { findFirst: vi.fn(async () => null), create: createMatch },
    };
    const prisma = {
      $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)),
      user: { findUnique: vi.fn(async () => ({ isSynthetic: false })) },
    };
    const visibility = { canAccessProfile: vi.fn(async () => true) };
    const service = new DiscoveryService(prisma as never, visibility as never);
    await expect(service.action('viewer-id', 'target-id', { action: ProfileReactionType.CHOCOLATE })).resolves.toEqual({ action: ProfileReactionType.CHOCOLATE, mutualMatch: true });
    expect(visibility.canAccessProfile).toHaveBeenCalledWith('viewer-id', 'target-id', undefined);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.$queryRaw.mock.calls[0][0].join(' ')).toContain('WITH pair_lock AS MATERIALIZED');
    expect(tx.$queryRaw.mock.calls[0][0].join(' ')).toContain('SELECT 1::int AS locked FROM pair_lock');
    expect(tx.$queryRaw.mock.calls[0][0].join(' ')).toContain('pg_advisory_xact_lock(hashtextextended(');
    expect(tx.$queryRaw.mock.calls[0][1]).toBe('target-id:viewer-id');
    expect(transactionOrder).toEqual(['lock', 'after-lock']);
    expect(tx.profileReaction.upsert).toHaveBeenCalledOnce();
    expect(tx.profileReactionHistory.create).toHaveBeenCalledOnce();
    expect(createMatch).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ firstUserId: 'target-id', secondUserId: 'viewer-id', generation: 1 }) }));
    expect(notificationUpsert).toHaveBeenCalledTimes(3);
  });

  it('acquires the pair lock before unmatching and returns a Prisma-supported scalar', async () => {
    const transactionOrder: string[] = [];
    const lockQuery = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => {
      await Promise.resolve();
      transactionOrder.push('lock');
      return [{ locked: 1 }];
    });
    const updateMatch = vi.fn(async () => { transactionOrder.push('unmatch'); return { count: 1 }; });
    const tx = {
      $queryRaw: lockQuery,
      match: {
        findFirst: vi.fn(async () => ({ id: 'match-id', firstUserId: 'target-id', secondUserId: 'viewer-id', status: 'ACTIVE' })),
        updateMany: updateMatch,
      },
      profileReaction: { findMany: vi.fn(async () => []), deleteMany: vi.fn(async () => ({ count: 0 })) },
      notification: { updateMany: vi.fn(async () => ({ count: 0 })) },
    };
    const prisma = {
      user: { findUnique: vi.fn(async () => ({ isSynthetic: false })) },
      $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new DiscoveryService(prisma as never, {} as never);

    await expect(service.unmatch('viewer-id', 'match-id')).resolves.toEqual({ unmatched: true });
    const sql = lockQuery.mock.calls[0][0].join(' ');
    expect(lockQuery).toHaveBeenCalledOnce();
    expect(sql).toContain('WITH pair_lock AS MATERIALIZED');
    expect(sql).toContain('SELECT 1::int AS locked FROM pair_lock');
    expect(sql).toContain('pg_advisory_xact_lock(hashtextextended(');
    expect(lockQuery.mock.calls[0][1]).toBe('target-id:viewer-id');
    expect(transactionOrder).toEqual(['lock', 'unmatch']);
  });

  it('acquires the pair lock before blocking and returns a Prisma-supported scalar', async () => {
    const transactionOrder: string[] = [];
    const lockQuery = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => {
      await Promise.resolve();
      transactionOrder.push('lock');
      return [{ locked: 1 }];
    });
    const upsertBlock = vi.fn(async () => { transactionOrder.push('block'); return {}; });
    const tx = {
      $queryRaw: lockQuery,
      userBlock: { upsert: upsertBlock },
      match: { findMany: vi.fn(async () => []) },
      profileReaction: { findMany: vi.fn(async () => []), deleteMany: vi.fn(async () => ({ count: 0 })) },
    };
    const prisma = {
      user: { findUnique: vi.fn(async () => ({ id: 'target-id', accountStatus: 'ACTIVE' })) },
      $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new DiscoveryService(prisma as never, {} as never);

    await expect(service.blockUser('viewer-id', 'target-id')).resolves.toEqual({ blocked: true });
    const sql = lockQuery.mock.calls[0][0].join(' ');
    expect(lockQuery).toHaveBeenCalledOnce();
    expect(sql).toContain('WITH pair_lock AS MATERIALIZED');
    expect(sql).toContain('SELECT 1::int AS locked FROM pair_lock');
    expect(sql).toContain('pg_advisory_xact_lock(hashtextextended(');
    expect(lockQuery.mock.calls[0][1]).toBe('target-id:viewer-id');
    expect(transactionOrder).toEqual(['lock', 'block']);
  });

  it('fails closed for moderator routes unless the actor is explicitly configured', async () => {
    const previous = process.env.CHOCOLATE_MODERATOR_USER_IDS;
    delete process.env.CHOCOLATE_MODERATOR_USER_IDS;
    try {
      const service = new DiscoveryService({} as never, {} as never);
      await expect(service.reviewReports('ordinary-user')).rejects.toMatchObject({ status: 404 });
    } finally {
      if (previous === undefined) delete process.env.CHOCOLATE_MODERATOR_USER_IDS;
      else process.env.CHOCOLATE_MODERATOR_USER_IDS = previous;
    }
  });

  it('records moderator account suspensions and revokes existing tokens', async () => {
    const previous = process.env.CHOCOLATE_MODERATOR_USER_IDS;
    process.env.CHOCOLATE_MODERATOR_USER_IDS = 'moderator-user';
    try {
      const update = vi.fn(async () => ({ accountStatus: 'SUSPENDED' }));
      const createAction = vi.fn(async () => ({}));
      const tx = { user: { findUnique: vi.fn(async () => ({ id: 'target-user', accountStatus: 'ACTIVE' })), update }, moderationAction: { create: createAction } };
      const prisma = { $transaction: vi.fn(async (work: any) => work(tx)) };
      const service = new DiscoveryService(prisma as never, {} as never);
      await expect(service.updateAccountStatus('moderator-user', 'target-user', { status: 'SUSPENDED', reason: 'Safety report reviewed.' })).resolves.toEqual({ status: 'SUSPENDED', changed: true });
      expect(update).toHaveBeenCalledWith({ where: { id: 'target-user' }, data: { accountStatus: 'SUSPENDED', tokenVersion: { increment: 1 } } });
      expect(createAction).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ actorId: 'moderator-user', targetId: 'target-user', action: 'SUSPEND' }) }));
    } finally {
      if (previous === undefined) delete process.env.CHOCOLATE_MODERATOR_USER_IDS;
      else process.env.CHOCOLATE_MODERATOR_USER_IDS = previous;
    }
  });

  it('does not let other genuine users save or react to synthetic profiles', async () => {
    const matchCreate = vi.fn(async () => ({ id: 'must-not-exist' }));
    const notificationUpsert = vi.fn(async () => ({}));
    const tx = {
      $queryRaw: vi.fn(async () => [{ locked: 1 }]), userBlock: { findFirst: vi.fn(async () => null) },
      user: { findUnique: vi.fn(async ({ where }: any) => ({ accountStatus: 'ACTIVE', isSynthetic: where.id === 'synthetic-id' })) },
      profileReaction: { findUnique: vi.fn(async () => null), deleteMany: vi.fn(async () => ({ count: 0 })), upsert: vi.fn(async () => ({ createdAt: new Date() })), findFirst: vi.fn(async () => ({ id: 'incoming-like' })) },
      savedProfile: { upsert: vi.fn(async () => ({})) },
      profileReactionHistory: { create: vi.fn(async () => ({})) }, notification: { upsert: notificationUpsert },
      match: { findFirst: vi.fn(async () => null), create: matchCreate },
    };
    const prisma = { user: { findUnique: vi.fn(async () => ({ isSynthetic: false })) }, $transaction: vi.fn(async (work: any) => work(tx)) };
    const service = new DiscoveryService(prisma as never, { canAccessProfile: vi.fn(async () => true) } as never);
    await expect(service.action('another-genuine-user', 'synthetic-id', { action: ProfileReactionType.LIKE })).rejects.toMatchObject({ status: 404 });
    expect(tx.savedProfile.upsert).not.toHaveBeenCalled();
    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
    expect(tx.profileReactionHistory.create).not.toHaveBeenCalled();
    expect(matchCreate).not.toHaveBeenCalled();
    expect(notificationUpsert).not.toHaveBeenCalled();
  });

  it('does not permit synthetic actors to create reactions, matches, or notifications', async () => {
    const reactionUpsert = vi.fn();
    const matchCreate = vi.fn();
    const notificationUpsert = vi.fn();
    const tx = {
      user: { findUnique: vi.fn(async ({ where }: any) => ({ accountStatus: 'ACTIVE', isSynthetic: where.id === 'synthetic-actor' })) },
      profileReaction: { upsert: reactionUpsert }, match: { create: matchCreate }, notification: { upsert: notificationUpsert },
    };
    const service = new DiscoveryService({ $transaction: vi.fn(async (work: any) => work(tx)) } as never, {
      canAccessProfile: vi.fn(async () => true),
    } as never);
    await expect(service.action('synthetic-actor', 'genuine-target', { action: ProfileReactionType.CHOCOLATE }))
      .rejects.toMatchObject({ status: 403 });
    expect(reactionUpsert).not.toHaveBeenCalled();
    expect(matchCreate).not.toHaveBeenCalled();
    expect(notificationUpsert).not.toHaveBeenCalled();
  });

  it.each(['blockUser', 'reportUser'] as const)('rejects %s against synthetic profiles', async method => {
    const savedUpsert = vi.fn();
    const blockUpsert = vi.fn();
    const reportCreate = vi.fn();
    const prisma = {
      user: { findUnique: vi.fn(async ({ where }: any) => ({
        accountStatus: 'ACTIVE', isSynthetic: where.id === 'synthetic-target',
      })) },
      savedProfile: { upsert: savedUpsert },
      userBlock: { upsert: blockUpsert },
      userReport: { findFirst: vi.fn(async () => null), create: reportCreate },
    };
    const service = new DiscoveryService(prisma as never, { canAccessProfile: vi.fn(async () => true) } as never);
    const operation = method === 'blockUser'
      ? service.blockUser(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target')
      : service.reportUser(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target', { category: 'OTHER' } as never);
    await expect(operation).rejects.toMatchObject({ status: 404 });
    expect(savedUpsert).not.toHaveBeenCalled();
    expect(blockUpsert).not.toHaveBeenCalled();
    expect(reportCreate).not.toHaveBeenCalled();
  });

  it('bounds and scopes saved-profile pagination to the authenticated owner', async () => {
    const pages = new Map([0, 30, 60].map(offset => [offset,
      Array.from({ length: 30 }, (_, index) => ({ targetId: `saved-${offset + index}` })),
    ]));
    const findMany = vi.fn(async ({ skip }: { skip: number }) => pages.get(skip) ?? []);
    const service = new DiscoveryService({ savedProfile: { findMany } } as never, { canAccessProfile: vi.fn(async () => true) } as never);
    vi.spyOn(service as any, 'getFeedForProfiles').mockImplementation(async (...args: unknown[]) => args[1] as string[]);
    const result = await service.getSaved('viewer-id', { page: 2, pageSize: 500 });
    expect(findMany).toHaveBeenCalledTimes(3);
    expect(findMany.mock.calls.map(([args]) => args)).toEqual([0, 30, 60].map(skip => expect.objectContaining({
      where: { ownerId: 'viewer-id' }, skip, take: 30,
    })));
    expect(result).toEqual(Array.from({ length: 30 }, (_, index) => `saved-${60 + index}`));
  });

  it('fills Saved Profiles pages from later rows when earlier saved profiles are no longer visible', async () => {
    const hiddenRows = Array.from({ length: 30 }, (_, index) => ({ targetId: `hidden-${index}` }));
    const visibleRows = Array.from({ length: 30 }, (_, index) => ({ targetId: `visible-${index}` }));
    const findMany = vi.fn(async ({ skip }: { skip: number }) => skip === 0 ? hiddenRows : skip === 30 ? visibleRows : []);
    const canAccessProfile = vi.fn(async (_viewerId: string, targetId: string) => targetId.startsWith('visible-'));
    const service = new DiscoveryService({ savedProfile: { findMany } } as never, { canAccessProfile } as never);
    vi.spyOn(service as any, 'getFeedForProfiles').mockImplementation(async (...args: unknown[]) => args[1] as string[]);

    await expect(service.getSaved('viewer-id')).resolves.toEqual(visibleRows.map(row => row.targetId));
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { ownerId: 'viewer-id' }, skip: 30, take: 30,
    }));
  });

  it('hides saved profiles after eligibility or privacy changes', async () => {
    const findMany = vi.fn(async () => [{ targetId: 'now-hidden-profile' }]);
    const canAccessProfile = vi.fn(async () => false);
    const service = new DiscoveryService({ savedProfile: { findMany } } as never, { canAccessProfile } as never);
    await expect(service.getSaved('viewer-id')).resolves.toEqual([]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerId: 'viewer-id' } }));
    expect(canAccessProfile).toHaveBeenCalledWith('viewer-id', 'now-hidden-profile');
  });

  it('denies direct profile, action and save requests when centralized eligibility rejects the target', async () => {
    const visibility = { canAccessProfile: vi.fn(async () => false) };
    const profileFind = vi.fn();
    const write = vi.fn();
    const service = new DiscoveryService({ profile: { findUnique: profileFind }, savedProfile: { upsert: write }, $transaction: write } as never, visibility as never);
    await expect(service.getProfile('viewer-id', 'ineligible-profile')).rejects.toMatchObject({ status: 404 });
    await expect(service.action('viewer-id', 'ineligible-profile', { action: ProfileReactionType.LIKE })).rejects.toMatchObject({ status: 404 });
    await expect(service.saveProfile('viewer-id', 'ineligible-profile')).rejects.toMatchObject({ status: 404 });
    expect(profileFind).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('returns an authorized rich profile detail without adding private account or precise location fields', async () => {
    const visibility = { canAccessProfile: vi.fn(async () => true) };
    const prisma = {
      profile: { findUnique: vi.fn(async () => ({
        genderIdentity: 'Woman', selectedPrompt: 'A perfect Sunday is…',
        interestedIn: [{ value: 'Men' }], languages: [{ value: 'English' }],
        lifestyles: [{ value: 'Outdoors' }], values: [{ value: 'Kindness' }],
        conversationStyles: [{ value: 'Thoughtful' }],
        photos: [{ isMain: true, asset: { id: 'photo-asset' } }, { isMain: false, asset: { id: 'photo-asset-2' } }],
        sexualOrientation: 'QUEER',
        owner: { isSynthetic: false, privacySettings: { showSexualOrientation: true } },
      })) },
      savedProfile: { findUnique: vi.fn(async () => ({ ownerId: 'viewer-id' })) },
      humanVerification: { findFirst: vi.fn(async () => ({ id: 'verified-record' })) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'serious' }]) },
    };
    const service = new DiscoveryService(prisma as never, visibility as never);
    vi.spyOn(service, 'getFeed').mockResolvedValue([{
      id: 'target-id', name: 'Sam', age: 30, distanceKm: null, distanceBand: '10–50 km', location: '', profession: '', interests: 'Music', about: 'Hello', image: '/media/discovery-profiles/target-id/photo-asset/content', online: false, isSaved: false,
    }] as never);
    const result = await service.getProfile('viewer-id', 'target-id');
    expect(result).toMatchObject({
      id: 'target-id', name: 'Sam', age: 30, distanceBand: '10–50 km', isSaved: true,
      genderIdentity: 'Woman', sexualOrientation: 'QUEER', interestedIn: ['Men'], prompt: 'A perfect Sunday is…',
      languages: ['English'], lifestyles: ['Outdoors'], values: ['Kindness'], conversationStyles: ['Thoughtful'],
      datingIntents: ['serious'], verified: true,
      photos: [
        { uri: '/media/discovery-profiles/target-id/photo-asset/content', isMain: true },
        { uri: '/media/discovery-profiles/target-id/photo-asset-2/content', isMain: false },
      ],
    });
    expect(result).not.toHaveProperty('email');
    expect(result).not.toHaveProperty('mobileNumber');
    expect(result).not.toHaveProperty('dateOfBirth');
    expect(result).not.toHaveProperty('latitude');
    expect(result).not.toHaveProperty('longitude');
    expect(visibility.canAccessProfile).toHaveBeenCalledWith('viewer-id', 'target-id', undefined);
  });

  it('hides orientation from profile detail unless its owner opted in', async () => {
    const service = new DiscoveryService({
      profile: { findUnique: vi.fn(async () => ({
        genderIdentity: 'Woman', sexualOrientation: 'BISEXUAL', selectedPrompt: null,
        interestedIn: [], languages: [], lifestyles: [], values: [], conversationStyles: [], photos: [],
        owner: { isSynthetic: false, privacySettings: { showSexualOrientation: false } },
      })) },
      savedProfile: { findUnique: vi.fn(async () => null) },
      humanVerification: { findFirst: vi.fn(async () => null) },
      datingIntentSelection: { findMany: vi.fn(async () => []) },
    } as never, { canAccessProfile: vi.fn(async () => true) } as never);
    vi.spyOn(service, 'getFeed').mockResolvedValue([{ id: 'target-id', name: 'Sam', age: 30, distanceKm: null, distanceBand: null, location: '', profession: '', interests: '', about: '', image: '', online: false, isSaved: false }] as never);
    await expect(service.getProfile('viewer-id', 'target-id')).resolves.toMatchObject({ sexualOrientation: null });
  });

  it('defaults orientation visibility to false and preserves it across unrelated privacy updates', async () => {
    let savedSettings: Record<string, unknown> | null = null;
    const profilePrivacySetting = {
      findUnique: vi.fn(async () => savedSettings),
      upsert: vi.fn(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        savedSettings = { ...(savedSettings ?? create), ...update };
        return savedSettings;
      }),
    };
    const prisma = {
      profilePrivacySetting,
      areaExclusionZone: { findMany: vi.fn(async () => []) },
      profileContactHash: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      $queryRaw: vi.fn(async () => []),
      $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({ profilePrivacySetting, areaExclusionZone: { deleteMany: vi.fn() }, profileContactHash: prisma.profileContactHash })),
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);
    await expect(service.getPrivacySettings('owner-id')).resolves.toMatchObject({ showSexualOrientation: false });
    await expect(service.updatePrivacySettings('owner-id', { showSexualOrientation: true })).resolves.toMatchObject({ showSexualOrientation: true });
    await expect(service.updatePrivacySettings('owner-id', { neighbourhoodLockEnabled: true })).resolves.toMatchObject({ showSexualOrientation: true });
  });

  it('stores only HMAC digests for Contact Lock and deletes them when disabled', async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const upsert = vi.fn(async (_args: { where: { userId: string }; create: object; update: object }) => ({}));
    const deleteMany = vi.fn(async (_args: { where: { userId: string } }) => ({ count: 2 }));
    const createMany = vi.fn(async (_args: { data: { userId: string; digest: string }[] }) => ({ count: 1 }));
    const tx = { profilePrivacySetting: { upsert }, profileContactHash: { deleteMany, createMany } };
    const prisma = {
      profilePrivacySetting: { findUnique: vi.fn(async () => null) },
      areaExclusionZone: { findMany: vi.fn(async () => []) },
      $queryRaw: vi.fn(async () => []),
      $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: (values: string[]) => values.map(() => 'a'.repeat(64)) } as never);
    const rawContact = 'phone[IN]:9876543210';
    await service.updatePrivacySettings('viewer-id', { contactLockEnabled: true, contacts: [rawContact] });
    expect(createMany.mock.calls[0][0].data).not.toContain(rawContact);
    expect(createMany.mock.calls[0][0].data).toEqual([{ userId: 'viewer-id', digest: 'a'.repeat(64) }]);
    await service.updatePrivacySettings('viewer-id', { contactLockEnabled: false });
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'viewer-id' } });
  });

  it('persists multiple zones with independent radii and enforces the 25 km ceiling', async () => {
    const currentZone = { id: '00000000-0000-4000-8000-000000000001', areaLabel: 'Old locality', radiusKm: 5 };
    const executeRaw = vi.fn(async () => 1);
    const transactionRaw = vi.fn(async () => [{ zoneCount: 2, incompleteCount: 0 }]);
    const zoneFindMany = vi.fn(async () => [currentZone]);
    const zoneDeleteMany = vi.fn(async () => ({ count: 0 }));
    const prisma = {
      profilePrivacySetting: { findUnique: vi.fn(async () => null) },
      areaExclusionZone: { findMany: zoneFindMany },
      $queryRaw: vi.fn(async () => [
        { id: currentZone.id, areaLabel: 'Cambridge', latitude: 42.36, longitude: -71.1, radiusKm: 25 },
        { id: '00000000-0000-4000-8000-000000000002', areaLabel: 'Somerville', latitude: 42.39, longitude: -71.09, radiusKm: 12 },
      ]),
      $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback({
        profilePrivacySetting: { upsert: vi.fn(async () => ({})) },
        areaExclusionZone: { deleteMany: zoneDeleteMany },
        profileContactHash: { deleteMany: vi.fn(async () => ({ count: 0 })) },
        $executeRaw: executeRaw,
        $queryRaw: transactionRaw,
      })),
    };
    const service = new DiscoveryService(prisma as never, { contactDigests: () => [] } as never);
    const result = await service.updatePrivacySettings('viewer-id', {
      areaExclusionEnabled: true,
      areaExclusionZones: [
        { id: currentZone.id, areaLabel: 'Cambridge', latitude: 42.36, longitude: -71.1, radiusKm: 25 },
        { areaLabel: 'Somerville', latitude: 42.39, longitude: -71.09, radiusKm: 12 },
      ],
    });
    expect(zoneDeleteMany).toHaveBeenCalledWith({ where: { userId: 'viewer-id', id: { notIn: [currentZone.id] } } });
    expect(executeRaw).toHaveBeenCalledTimes(2);
    expect(transactionRaw).toHaveBeenCalledTimes(1);
    expect(result.areaExclusionZones).toHaveLength(2);
    await expect(service.updatePrivacySettings('viewer-id', {
      areaExclusionEnabled: true,
      areaExclusionZones: [{ areaLabel: 'Too large', latitude: 1, longitude: 1, radiusKm: 26 }],
    })).rejects.toMatchObject({ status: 400 });
  });
});
