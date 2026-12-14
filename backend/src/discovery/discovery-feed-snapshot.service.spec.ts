import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { DiscoveryService } from './discovery.service.js';
import { mayUseSyntheticBatchDiscoveryQaException } from './synthetic-profile-authorization.js';

const viewerId = '00000000-0000-4000-8000-000000000001';
const candidateIds = [
  '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000012',
  '00000000-0000-4000-8000-000000000013',
  '00000000-0000-4000-8000-000000000014',
];

function snapshotHarness(
  genderById: Record<string, string> = {},
  initialViewerPreferences = ['Everyone'],
  targetPreferencesById: Record<string, string[]> = {},
  viewerGenderIdentity = 'Woman',
  initialSavedMode: 'algorithmic' | 'browse' = 'algorithmic',
) {
  let viewerPreferences = [...initialViewerPreferences];
  const snapshotRows = new Map<string, Record<string, any>>();
  const pages = new Map<string, Record<string, any>>();
  const cursors = new Map<string, Record<string, any>>();
  const candidates = candidateIds.map(userId => ({
    userId,
    distanceBand: null,
    isSynthetic: false,
    location: null,
  }));
  const candidateProfiles = candidateIds.map((userId, index) => ({
    userId,
    displayName: `Candidate ${index}`,
    genderIdentity: genderById[userId] ?? 'Man',
    bio: null,
    owner: { dateOfBirth: new Date('1990-01-01') },
    interestedIn: (targetPreferencesById[userId] ?? ['Everyone']).map(value => ({ value })),
    interests: [{ value: 'Music' }],
    photos: [{ asset: { id: `photo-${index}` } }],
  }));
  const scoringProfiles = [
    { userId: viewerId, interests: [{ value: 'Music' }], lifestyles: [], values: [], conversationStyles: [], languages: [] },
    ...candidateIds.map(userId => ({ userId, interests: [{ value: 'Music' }], lifestyles: [], values: [], conversationStyles: [], languages: [] })),
  ];
  const findSnapshot = (id: string, userId?: string) => {
    const row = snapshotRows.get(id);
    return row && row.active && (!userId || row.userId === userId) ? row : null;
  };
  const tx = {
    $queryRaw: vi.fn(async () => [{ locked: 1 }]),
    discoveryFeedSnapshot: {
      findUnique: vi.fn(async ({ where }: any) => {
        const row = [...snapshotRows.values()].find(candidate => candidate.userId === where.userId_idempotencyKey.userId && candidate.idempotencyKey === where.userId_idempotencyKey.idempotencyKey);
        return row ?? null;
      }),
      findFirst: vi.fn(async ({ where }: any) => where.id
        ? findSnapshot(where.id, where.userId)
        : [...snapshotRows.values()].find(row => row.userId === where.userId && row.mode === where.mode && row.active === where.active && row.filterFingerprint === where.filterFingerprint) ?? null),
      create: vi.fn(async ({ data }: any) => {
        const row = { ...data, id: randomUUID(), createdAt: new Date(), updatedAt: new Date() };
        snapshotRows.set(row.id, row);
        return row;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const row of snapshotRows.values()) {
          if ((!where.userId || row.userId === where.userId) && (!where.id || row.id === where.id)
            && (!where.mode || row.mode === where.mode) && row.active === where.active) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const row = snapshotRows.get(where.id)!;
        Object.assign(row, data);
        return { positionOrdinal: row.positionOrdinal, positionRevision: row.positionRevision };
      }),
    },
    discoveryFeedSnapshotPage: {
      findUnique: vi.fn(async ({ where }: any) => pages.get(`${where.snapshotId_requestKey.snapshotId}:${where.snapshotId_requestKey.requestKey}`) ?? null),
      create: vi.fn(async ({ data }: any) => {
        const key = `${data.snapshotId}:${data.requestKey}`;
        const row = { ...data };
        pages.set(key, row);
        return row;
      }),
    },
    discoveryFeedSnapshotCursor: {
      findUnique: vi.fn(async ({ where }: any) => cursors.get(`${where.snapshotId_tokenHash.snapshotId}:${where.snapshotId_tokenHash.tokenHash}`) ?? null),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const key = `${where.snapshotId_tokenHash.snapshotId}:${where.snapshotId_tokenHash.tokenHash}`;
        const row = cursors.get(key) ?? { ...create };
        Object.assign(row, update);
        cursors.set(key, row);
        return row;
      }),
    },
  };
  const raw = vi.fn(async (query: TemplateStringsArray, ..._values: unknown[]) => {
    const sql = query.join(' ');
    if (sql.trimStart().startsWith('SELECT ROUND(ST_Y')) return [];
    if (sql.includes('SELECT u."id" AS "userId"')) return candidates;
    return [];
  });
  const prisma = {
    discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: initialSavedMode }]) },
    datingIntentSelection: { findMany: vi.fn(async () => ['serious', 'casual', 'flirting', 'exploring', 'marriage'].map(intent => ({ intent }))) },
    browsePreference: { findUnique: vi.fn(async () => null) },
    profile: {
      findUnique: vi.fn(async () => ({
        completedAt: new Date(), genderIdentity: viewerGenderIdentity, interestedIn: viewerPreferences.map(value => ({ value })),
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
        interests: [{ value: 'Music' }], lifestyles: [], values: [], conversationStyles: [], languages: [],
      })),
      findMany: vi.fn(async ({ include }: any) => include ? candidateProfiles : scoringProfiles),
    },
    user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
    $queryRaw: raw,
    $transaction: vi.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    discoveryFeedSnapshot: tx.discoveryFeedSnapshot,
    discoveryFeedSnapshotPage: tx.discoveryFeedSnapshotPage,
    discoveryFeedSnapshotCursor: tx.discoveryFeedSnapshotCursor,
  };
  return {
    service: new DiscoveryService(prisma as never, { contactDigests: () => [] } as never),
    snapshotRows, cursors, pages, candidates, raw,
    setViewerPreferences: (values: string[]) => { viewerPreferences = [...values]; },
  };
}

describe('persistent discovery feed snapshots', () => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousContactSecret = process.env.CONTACT_LOCK_HMAC_SECRET;
  const previousViewerAllowlist = process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS;

  afterEach(() => {
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousContactSecret === undefined) delete process.env.CONTACT_LOCK_HMAC_SECRET;
    else process.env.CONTACT_LOCK_HMAC_SECRET = previousContactSecret;
    if (previousViewerAllowlist === undefined) delete process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS;
    else process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = previousViewerAllowlist;
  });

  it('preserves distance and profile creation order instead of sorting snapshots by compatibility score', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows } = snapshotHarness();
    vi.spyOn(service as any, 'addCompatibilityScores').mockImplementation(async (...args: unknown[]) => {
      const profiles = args[1] as Array<{ id: string }>;
      return profiles.map((profile, index) => ({ ...profile, compatibilityPercentage: index * 25 }));
    });

    const result = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic',
      intent: 'casual',
      pageSize: candidateIds.length - 1,
      action: 'refresh',
      requestId: 'baseline-order-request-001',
    });

    expect(snapshotRows.get(result.snapshotId)?.orderedItems).toEqual(candidateIds.map(id => ({ id })));
    expect(result.profiles.map(profile => profile.id)).toEqual(candidateIds.slice(0, -1));
  });

  it('retains the ordered feed and position across resume, replays cursor pages, and scopes snapshots to their owner', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows, cursors } = snapshotHarness();
    const request = {
      mode: 'algorithmic' as const,
      intent: 'casual' as const,
      pageSize: 2,
      action: 'refresh' as const,
      requestId: 'refresh-request-000001',
    };

    const first = await service.startDiscoveryFeedSnapshot(viewerId, request);
    expect(first.profiles).toHaveLength(2);
    expect(first.profiles[0]).toMatchObject({
      compatibilityPercentage: 20,
      compatibilityStatus: 'available',
      compatibilityDimensions: {
        interests: { percentage: 100, status: 'available' },
        lifestyle: { percentage: null, status: 'insufficient_information' },
      },
      dimensionCoverage: { availableDimensions: 1, totalDimensions: 5, percentage: 20 },
    });
    expect(first.nextCursor).toBeTruthy();
    expect(snapshotRows.get(first.snapshotId)?.active).toBe(true);

    const savedPosition = await service.updateDiscoveryFeedSnapshotPosition(viewerId, first.snapshotId, {
      profileId: first.profiles[1].id as string,
      positionRevision: 1,
    });
    expect(savedPosition.positionOrdinal).toBe(1);
    const resumed = await service.startDiscoveryFeedSnapshot(viewerId, {
      ...request,
      action: 'resume',
      requestId: 'resume-request-000001',
    });
    expect(resumed.snapshotId).toBe(first.snapshotId);
    expect(resumed.profiles[0].id).toBe(first.profiles[1].id);

    const cursor = first.nextCursor!;
    const next = await service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, cursor);
    const retry = await service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, cursor);
    expect(next.profiles.map(profile => profile.id)).toEqual(first.profiles.length ? candidateIds.slice(2) : []);
    expect(retry.profiles.map(profile => profile.id)).toEqual(next.profiles.map(profile => profile.id));
    expect(retry.nextCursor).toBe(next.nextCursor);
    expect(cursors.size).toBeGreaterThan(0);

    // Model an expired or otherwise unavailable continuation token. The saved
    // feed remains available and resume issues a new continuation from position.
    cursors.clear();
    await expect(service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, cursor))
      .rejects.toMatchObject({ status: 400 });
    const recovered = await service.startDiscoveryFeedSnapshot(viewerId, {
      ...request,
      action: 'resume',
      requestId: 'resume-after-cursor-expiry',
    });
    expect(recovered.snapshotId).toBe(first.snapshotId);
    expect(recovered.profiles[0].id).toBe(first.profiles[1].id);
    expect(recovered.nextCursor).toBeTruthy();

    await expect(service.continueDiscoveryFeedSnapshot('00000000-0000-4000-8000-000000000002', first.snapshotId, cursor))
      .rejects.toMatchObject({ status: 404 });

    const refreshed = await service.startDiscoveryFeedSnapshot(viewerId, {
      ...request,
      action: 'refresh',
      requestId: 'refresh-request-000002',
    });
    expect(refreshed.snapshotId).not.toBe(first.snapshotId);
    expect(snapshotRows.get(first.snapshotId)?.active).toBe(false);
    await expect(service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, cursor))
      .rejects.toMatchObject({ status: 404 });
  });

  it('uses the saved profile preference for Dashboard snapshots', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows } = snapshotHarness({ [candidateIds[0]]: 'Woman' }, ['Women']);
    const savedPreferenceFeed = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: 2,
      action: 'refresh', requestId: 'saved-preference-feed-0001',
    });
    const savedPreferenceSnapshot = snapshotRows.get(savedPreferenceFeed.snapshotId)!;
    expect(savedPreferenceSnapshot.filterInputs).toMatchObject({
      effectiveGenderPreference: { source: 'profile', value: ['Women'] },
    });
    expect(savedPreferenceFeed.profiles.map(profile => profile.id)).toEqual([candidateIds[0]]);

    const cleared = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: 2,
      action: 'resume', requestId: 'saved-preference-resume-0001',
    });
    expect(cleared.snapshotId).toBe(savedPreferenceFeed.snapshotId);
    expect(snapshotRows.get(cleared.snapshotId)?.filterInputs).toMatchObject({
      effectiveGenderPreference: { source: 'profile', value: ['Women'] },
    });
  });

  it.each(['Women', 'Men'] as const)('persists saved profile preference %s as the resolved snapshot preference', async savedPreference => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows } = snapshotHarness({}, [savedPreference]);
    const result = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: 2,
      action: 'refresh', requestId: `saved-pref-${savedPreference}-000001`,
    });
    expect(snapshotRows.get(result.snapshotId)?.filterInputs).toMatchObject({
      effectiveGenderPreference: { source: 'profile', value: [savedPreference] },
    });
  });

  it('keeps pagination on the original saved preference and uses a changed preference for the next snapshot', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows, setViewerPreferences } = snapshotHarness({
      [candidateIds[0]]: 'Woman', [candidateIds[1]]: 'Woman',
    }, ['Women']);
    const original = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: 1,
      action: 'refresh', requestId: 'saved-women-snapshot-original-1',
    });
    expect(original.profiles.map(profile => profile.id)).toEqual([candidateIds[0]]);
    expect(original.nextCursor).toBeTruthy();

    setViewerPreferences(['Men']);
    const continued = await service.continueDiscoveryFeedSnapshot(viewerId, original.snapshotId, original.nextCursor!);
    expect(continued.profiles.map(profile => profile.id)).toEqual([candidateIds[1]]);
    expect(snapshotRows.get(original.snapshotId)?.filterInputs).toMatchObject({
      effectiveGenderPreference: { source: 'profile', value: ['Women'] },
    });

    const updated = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: 1,
      action: 'refresh', requestId: 'saved-men-snapshot-updated-1',
    });
    expect(updated.snapshotId).not.toBe(original.snapshotId);
    expect(updated.profiles.map(profile => profile.id)).toEqual([candidateIds[2]]);
    expect(snapshotRows.get(updated.snapshotId)?.filterInputs).toMatchObject({
      effectiveGenderPreference: { source: 'profile', value: ['Men'] },
    });
    expect(snapshotRows.get(original.snapshotId)?.active).toBe(false);
  });

  it('fingerprints saved profile preferences and age bounds', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows, setViewerPreferences } = snapshotHarness({}, ['Women']);
    const create = (requestId: string, minAge?: number) => service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', ...(minAge !== undefined ? { minAge } : {}), pageSize: 1, action: 'refresh', requestId,
    });
    const savedWomen = await create('fingerprint-saved-women-0001');
    setViewerPreferences(['Men']);
    const savedMen = await create('fingerprint-saved-men-00001');
    const ageFiltered = await create('fingerprint-age-filter-00001', 25);
    const fingerprints = [savedWomen, savedMen, ageFiltered]
      .map(result => snapshotRows.get(result.snapshotId)?.filterFingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });

  it('invalidates historical snapshots whose saved effective preference cannot be recovered', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows } = snapshotHarness();
    const first = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: 1,
      action: 'refresh', requestId: 'legacy-snapshot-compatibility-01',
    });
    const legacy = snapshotRows.get(first.snapshotId)!;
    const { effectiveGenderPreference: _unknown, ...oldInputs } = legacy.filterInputs;
    legacy.filterInputs = oldInputs;
    await expect(service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, first.nextCursor!))
      .rejects.toMatchObject({ status: 409 });
    expect(legacy.active).toBe(false);
  });

  it('invalidates historical snapshots that carried a dashboard gender override', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows } = snapshotHarness();
    const first = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: 1,
      action: 'refresh', requestId: 'legacy-gender-snapshot-0001',
    });
    const legacy = snapshotRows.get(first.snapshotId)!;
    legacy.filterInputs.effectiveGenderPreference = { source: 'dashboard', value: ['Everyone'] };
    await expect(service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, first.nextCursor!))
      .rejects.toMatchObject({ status: 409 });
    expect(legacy.active).toBe(false);
  });

  it.each(['serious', 'casual', 'flirting', 'exploring', 'marriage'] as const)('uses the saved profile preference in the %s snapshot', async intent => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, snapshotRows } = snapshotHarness({ [candidateIds[0]]: 'Woman' }, ['Women']);
    const result = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent,
      pageSize: 2, action: 'refresh', requestId: `intent-man-${intent}-000001`,
    });
    expect(snapshotRows.get(result.snapshotId)?.filterInputs).toMatchObject({
      intent, effectiveGenderPreference: { source: 'profile', value: ['Women'] },
    });
    expect(result.profiles.map(profile => profile.id)).toEqual([candidateIds[0]]);
  });

  it.each(
    (['algorithmic', 'browse'] as const).flatMap(mode =>
      (['serious', 'casual', 'flirting', 'exploring', 'marriage'] as const).flatMap(intent =>
        (['Women', 'Men'] as const).map(preference => ({ mode, intent, preference }))),
    ),
  )('keeps $mode/$intent snapshots within the viewer’s saved $preference preference and reciprocal compatibility', async ({ mode, intent, preference }) => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const selectedIdentity = preference === 'Women' ? 'Woman' : 'Man';
    const otherIdentity = preference === 'Women' ? 'Man' : 'Woman';
    const genderById = Object.fromEntries(candidateIds.map(id => [id, otherIdentity]));
    genderById[candidateIds[0]] = selectedIdentity;
    const { service, snapshotRows } = snapshotHarness(
      genderById,
      [preference],
      Object.fromEntries(candidateIds.map(id => [id, ['Men']])),
      'Man',
      mode,
    );
    const result = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode, intent, pageSize: candidateIds.length,
      action: 'refresh', requestId: `feed-${mode}-${intent}-${preference}-0001`,
    });
    const snapshot = snapshotRows.get(result.snapshotId)!;
    expect(snapshot.filterInputs).toMatchObject({ effectiveGenderPreference: { source: 'profile', value: [preference] } });
    expect(result.profiles.map(profile => profile.id)).toEqual([candidateIds[0]]);
    expect(snapshot.orderedItems).toEqual([{ id: candidateIds[0] }]);
  });

  it('keeps all supported non-binary profile identity values eligible for their matching saved preference', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const identities = ['Non-binary', 'Genderqueer', 'Another identity'];
    const genderById = Object.fromEntries(candidateIds.map((id, index) => [id, identities[index] ?? 'Man']));
    const { service } = snapshotHarness(
      genderById,
      ['Non-binary People'],
      Object.fromEntries(candidateIds.map(id => [id, ['Men']])),
      'Man',
    );
    const result = await service.startDiscoveryFeedSnapshot(viewerId, {
      mode: 'algorithmic', intent: 'casual', pageSize: candidateIds.length,
      action: 'refresh', requestId: 'saved-nonbinary-identities-0001',
    });
    expect(result.profiles.map(profile => profile.id)).toEqual(candidateIds.slice(0, 3));
  });

  it('revalidates cached snapshot pages before replaying profile content', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const { service, candidates } = snapshotHarness();
    const request = {
      mode: 'algorithmic' as const,
      intent: 'casual' as const,
      pageSize: 1,
      action: 'refresh' as const,
      requestId: 'snapshot-replay-revalidation-01',
    };
    const first = await service.startDiscoveryFeedSnapshot(viewerId, request);
    expect(first.profiles.map(profile => profile.id)).toEqual([candidateIds[0]]);

    // Model an existing snapshot whose cached candidate has since become synthetic.
    candidates[0].isSynthetic = true;
    const replay = await service.startDiscoveryFeedSnapshot(viewerId, request);
    expect(replay.profiles).toEqual([]);

    // Cursor delivery skips synthetic candidates, and replay checks its cached page again.
    candidates[1].isSynthetic = true;
    const next = await service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, first.nextCursor!);
    expect(next.profiles.map(profile => profile.id)).toEqual([candidateIds[2]]);
    candidates[2].isSynthetic = true;
    const nextReplay = await service.continueDiscoveryFeedSnapshot(viewerId, first.snapshotId, first.nextCursor!);
    expect(nextReplay.profiles).toEqual([]);
  });

  it('allows only the exact synthetic QA batch through cached snapshot revalidation', async () => {
    process.env.JWT_SECRET = 'persistent-feed-test-jwt-secret-32-bytes';
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = viewerId;
    const { service } = snapshotHarness();
    const profile = {
      id: candidateIds[0], name: 'QA candidate', age: 30, distanceKm: null, distanceBand: null, location: '',
      profession: '', interests: 'Music', about: 'Hello', image: '/media/photo', verified: false,
      cardMarker: 'Ⓢ' as const, online: false, isSaved: false,
    };
    let targetBatchId: string | null = 'chocolate-discovery-60-v1';
    const exceptionApplies = () => mayUseSyntheticBatchDiscoveryQaException(viewerId, true, targetBatchId);
    vi.spyOn(service as any, 'getEligibleFeed').mockImplementation(async () => exceptionApplies() ? [profile] : []);
    vi.spyOn(service as any, 'addCompatibilityScores').mockImplementation(async (...args: unknown[]) => args[1] as unknown[]);
    const request = {
      mode: 'algorithmic' as const,
      intent: 'casual' as const,
      pageSize: 1,
      action: 'refresh' as const,
      requestId: 'synthetic-qa-snapshot-allow-01',
    };
    const first = await service.startDiscoveryFeedSnapshot(viewerId, request);
    expect(first.profiles.map(profile => profile.id)).toEqual([candidateIds[0]]);

    targetBatchId = 'another-batch';
    const replay = await service.startDiscoveryFeedSnapshot(viewerId, request);
    expect(replay.profiles).toEqual([]);
  });
});
