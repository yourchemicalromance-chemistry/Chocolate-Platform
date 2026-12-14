import { BadRequestException } from '@nestjs/common';
import { MatchStatus, NotificationType, ProfileReactionType } from '../generated/prisma/client.js';
import { DiscoveryService } from './discovery.service.js';
import { afterEach, beforeEach } from 'vitest';
const AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID = '00000000-0000-4000-8000-000000000001';

function actionHarness(options: { syntheticActorIds?: string[]; syntheticTargetIds?: string[] } = {}) {
  const syntheticActorIds = new Set(options.syntheticActorIds ?? []);
  const syntheticTargetIds = new Set(options.syntheticTargetIds ?? []);
  const userRow = (id: string) => ({
    accountStatus: 'ACTIVE',
    isSynthetic: syntheticActorIds.has(id) || syntheticTargetIds.has(id),
  });
  const reactions = new Map<string, { id: string; actorId: string; targetId: string; action: ProfileReactionType; createdAt: Date }>();
  const matches: Array<{ id: string; firstUserId: string; secondUserId: string; generation: number; status: MatchStatus }> = [];
  const notifications = new Map<string, { recipientId: string; actorId: string; type: NotificationType; dedupeKey: string; matchId?: string }>();
  const history: unknown[] = [];
  let pendingLock = Promise.resolve();

  const key = (actorId: string, targetId: string, action: ProfileReactionType) => `${actorId}:${targetId}:${action}`;
  const tx = {
    $queryRaw: vi.fn(async () => {
      const previous = pendingLock;
      let unlock!: () => void;
      pendingLock = new Promise<void>(resolve => { unlock = resolve; });
      await previous;
      releases.push(unlock);
      return [{ locked: 1 }];
    }),
    userBlock: { findFirst: vi.fn(async () => null) },
    user: { findUnique: vi.fn(async ({ where }: any) => userRow(where.id)) },
    profileReaction: {
      findUnique: vi.fn(async ({ where }: any) => {
        const row = where.actorId_targetId_action;
        return reactions.get(key(row.actorId, row.targetId, row.action)) ?? null;
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      upsert: vi.fn(async ({ where, create }: any) => {
        const row = where.actorId_targetId_action;
        const reactionKey = key(row.actorId, row.targetId, row.action);
        const existing = reactions.get(reactionKey);
        if (existing) return existing;
        const created = { id: `reaction-${reactions.size + 1}`, ...create, createdAt: new Date() };
        reactions.set(reactionKey, created);
        return created;
      }),
    },
    profileReactionHistory: { create: vi.fn(async ({ data }: any) => { history.push(data); return {}; }) },
    savedProfile: { upsert: vi.fn(async () => ({})) },
    notification: {
      upsert: vi.fn(async ({ where, create }: any) => {
        const row = create ?? where;
        const notificationKey = `${row.recipientId}:${row.dedupeKey}`;
        if (!notifications.has(notificationKey)) notifications.set(notificationKey, row);
        return notifications.get(notificationKey);
      }),
    },
    match: {
      findFirst: vi.fn(async ({ where }: any) => {
        const pairMatches = matches.filter(match => match.firstUserId === where.firstUserId && match.secondUserId === where.secondUserId);
        if (where.status) return pairMatches.find(match => match.status === where.status) ?? null;
        return [...pairMatches].sort((a, b) => b.generation - a.generation)[0] ?? null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const match = { id: `match-${matches.length + 1}`, ...data, status: MatchStatus.ACTIVE };
        matches.push(match);
        return match;
      }),
    },
  };
  const releases: Array<() => void> = [];
  const savedProfile = {
    upsert: vi.fn(async () => ({})),
    deleteMany: vi.fn(async () => ({ count: 1 })),
  };
  const prisma = {
    user: { findUnique: vi.fn(async ({ where }: any) => userRow(where.id)) },
    savedProfile,
    $transaction: vi.fn(async (work: (client: unknown) => Promise<unknown>) => {
      try { return await work(tx); }
      finally { releases.shift()?.(); }
    }),
  };
  const visibility = { canAccessProfile: vi.fn(async () => true) };
  const service = new DiscoveryService(prisma as never, visibility as never);
  return { service, prisma, tx, visibility, reactions, matches, notifications, history, savedProfile };
}

describe('DiscoveryService profile actions', () => {
  beforeEach(() => { process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID; });
  afterEach(() => { delete process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS; });
  it('saves unlimited Likes privately without reaction history, notification, or match writes', async () => {
    const { service, tx, prisma } = actionHarness();
    for (let index = 0; index < 100; index += 1) {
      await expect(service.action('viewer', `profile-${index}`, { action: ProfileReactionType.LIKE }))
        .resolves.toEqual({ action: ProfileReactionType.LIKE, mutualMatch: false });
    }
    expect(tx.savedProfile.upsert).toHaveBeenCalledTimes(100);
    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
    expect(tx.profileReactionHistory.create).not.toHaveBeenCalled();
    expect(tx.notification.upsert).not.toHaveBeenCalled();
    expect(tx.match.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(100);
  });

  it('allows the authorized account to Like a synthetic profile as a private save only', async () => {
    const { service, tx, matches, notifications } = actionHarness({ syntheticTargetIds: ['synthetic-target'] });
    await expect(service.action(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target', { action: ProfileReactionType.LIKE }))
      .resolves.toEqual({ action: ProfileReactionType.LIKE, mutualMatch: false });

    expect(tx.savedProfile.upsert).toHaveBeenCalledWith({
      where: { ownerId_targetId: { ownerId: AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, targetId: 'synthetic-target' } },
      create: { ownerId: AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, targetId: 'synthetic-target' },
      update: {},
    });
    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
    expect(tx.notification.upsert).not.toHaveBeenCalled();
    expect(matches).toHaveLength(0);
    expect(notifications.size).toBe(0);
  });

  it('allows directed Chocolate to a synthetic profile but never matches on synthetic reciprocity', async () => {
    const { service, tx, reactions, matches, notifications } = actionHarness({ syntheticTargetIds: ['synthetic-target'] });
    // Simulate legacy synthetic reaction data. It must not count as genuine reciprocity.
    reactions.set(`synthetic-target:${AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID}:${ProfileReactionType.CHOCOLATE}`, {
      id: 'legacy-synthetic-reaction',
      actorId: 'synthetic-target',
      targetId: AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID,
      action: ProfileReactionType.CHOCOLATE,
      createdAt: new Date(),
    });

    await expect(service.action(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target', { action: ProfileReactionType.CHOCOLATE }))
      .resolves.toEqual({ action: ProfileReactionType.CHOCOLATE, mutualMatch: false });

    expect(reactions.get(`${AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID}:synthetic-target:${ProfileReactionType.CHOCOLATE}`))
      .toMatchObject({ actorId: AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, targetId: 'synthetic-target' });
    expect(tx.notification.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ recipientId: 'synthetic-target', actorId: AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, type: NotificationType.CHOCOLATE }),
    }));
    expect(tx.match.create).not.toHaveBeenCalled();
    expect(tx.notification.upsert.mock.calls.some(([input]) => input.create.type === NotificationType.MATCH)).toBe(false);
    expect(matches).toHaveLength(0);
    expect(notifications.size).toBe(1);
  });

  it('allows the authorized account to save and unsave a synthetic profile', async () => {
    const { service, tx, savedProfile } = actionHarness({ syntheticTargetIds: ['synthetic-target'] });
    await expect(service.saveProfile(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target'))
      .resolves.toEqual({ saved: true });
    await expect(service.unsaveProfile(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target'))
      .resolves.toEqual({ saved: false });

    expect(savedProfile.upsert).toHaveBeenCalledOnce();
    expect(savedProfile.deleteMany).toHaveBeenCalledWith({
      where: { ownerId: AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, targetId: 'synthetic-target' },
    });
    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
    expect(tx.notification.upsert).not.toHaveBeenCalled();
    expect(tx.match.create).not.toHaveBeenCalled();
  });

  it('does not extend the synthetic interaction exception to Pass or View actions', async () => {
    const { service, tx } = actionHarness({ syntheticTargetIds: ['synthetic-target'] });
    await expect(service.action(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target', { action: ProfileReactionType.PASS }))
      .rejects.toMatchObject({ status: 404 });
    await expect(service.action(AUTHORIZED_SYNTHETIC_PROFILE_INTERACTOR_ID, 'synthetic-target', { action: ProfileReactionType.VIEW }))
      .rejects.toMatchObject({ status: 404 });
    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
    expect(tx.savedProfile.upsert).not.toHaveBeenCalled();
    expect(tx.notification.upsert).not.toHaveBeenCalled();
    expect(tx.match.create).not.toHaveBeenCalled();
  });

  it('rejects another genuine account from Like, Chocolate, Save, and Unsave on synthetic profiles', async () => {
    const { service, tx, savedProfile, matches, notifications } = actionHarness({ syntheticTargetIds: ['synthetic-target'] });
    const otherGenuineAccount = 'another-genuine-user';

    await expect(service.action(otherGenuineAccount, 'synthetic-target', { action: ProfileReactionType.LIKE }))
      .rejects.toMatchObject({ status: 404 });
    await expect(service.action(otherGenuineAccount, 'synthetic-target', { action: ProfileReactionType.CHOCOLATE }))
      .rejects.toMatchObject({ status: 404 });
    await expect(service.saveProfile(otherGenuineAccount, 'synthetic-target')).rejects.toMatchObject({ status: 404 });
    await expect(service.unsaveProfile(otherGenuineAccount, 'synthetic-target')).rejects.toMatchObject({ status: 404 });

    expect(tx.savedProfile.upsert).not.toHaveBeenCalled();
    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
    expect(tx.notification.upsert).not.toHaveBeenCalled();
    expect(tx.match.create).not.toHaveBeenCalled();
    expect(savedProfile.upsert).not.toHaveBeenCalled();
    expect(savedProfile.deleteMany).not.toHaveBeenCalled();
    expect(matches).toHaveLength(0);
    expect(notifications.size).toBe(0);
  });

  it('blocks synthetic actors from reacting, saving, or removing saved profiles', async () => {
    const { service, tx, savedProfile, matches, notifications } = actionHarness({ syntheticActorIds: ['synthetic-actor'] });

    await expect(service.action('synthetic-actor', 'genuine-target', { action: ProfileReactionType.LIKE }))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.action('synthetic-actor', 'genuine-target', { action: ProfileReactionType.CHOCOLATE }))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.saveProfile('synthetic-actor', 'genuine-target')).rejects.toMatchObject({ status: 403 });
    await expect(service.unsaveProfile('synthetic-actor', 'genuine-target')).rejects.toMatchObject({ status: 403 });

    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
    expect(tx.savedProfile.upsert).not.toHaveBeenCalled();
    expect(tx.notification.upsert).not.toHaveBeenCalled();
    expect(tx.match.create).not.toHaveBeenCalled();
    expect(savedProfile.upsert).not.toHaveBeenCalled();
    expect(savedProfile.deleteMany).not.toHaveBeenCalled();
    expect(matches).toHaveLength(0);
    expect(notifications.size).toBe(0);
  });

  it('leaves Chocolate pending after one direction, sends one notification on retries, and does not match repeated same direction', async () => {
    const { service, tx, reactions, matches, notifications } = actionHarness();
    const results = await Promise.all([
      service.action('alice', 'bea', { action: ProfileReactionType.CHOCOLATE }),
      service.action('alice', 'bea', { action: ProfileReactionType.CHOCOLATE }),
    ]);
    expect(results).toEqual([
      { action: ProfileReactionType.CHOCOLATE, mutualMatch: false },
      { action: ProfileReactionType.CHOCOLATE, mutualMatch: false },
    ]);
    expect(reactions.size).toBe(1);
    expect(matches).toHaveLength(0);
    expect([...notifications.values()]).toEqual([expect.objectContaining({ recipientId: 'bea', actorId: 'alice', type: NotificationType.CHOCOLATE })]);
    expect(tx.notification.upsert).toHaveBeenCalledTimes(1);
  });

  it('creates exactly one persistent match and two match notifications for concurrent reciprocal Chocolates', async () => {
    const { service, tx, matches, notifications } = actionHarness();
    const results = await Promise.all([
      service.action('alice', 'bea', { action: ProfileReactionType.CHOCOLATE }),
      service.action('bea', 'alice', { action: ProfileReactionType.CHOCOLATE }),
    ]);
    expect(results.some(result => result.mutualMatch)).toBe(true);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ firstUserId: 'alice', secondUserId: 'bea', status: MatchStatus.ACTIVE });
    expect([...notifications.values()].filter(row => row.type === NotificationType.CHOCOLATE)).toHaveLength(2);
    expect([...notifications.values()].filter(row => row.type === NotificationType.MATCH)).toHaveLength(2);

    await service.action('bea', 'alice', { action: ProfileReactionType.CHOCOLATE });
    expect(matches).toHaveLength(1);
    expect(tx.match.create).toHaveBeenCalledOnce();
    expect([...notifications.values()].filter(row => row.type === NotificationType.MATCH)).toHaveLength(2);
  });

  it('does not create a match when the acting user has no incoming Chocolate', async () => {
    const { service, matches, notifications } = actionHarness();
    await expect(service.action('bea', 'alice', { action: ProfileReactionType.CHOCOLATE }))
      .resolves.toEqual({ action: ProfileReactionType.CHOCOLATE, mutualMatch: false });
    expect(matches).toHaveLength(0);
    expect([...notifications.values()].filter(row => row.type === NotificationType.MATCH)).toHaveLength(0);
  });

  it('rejects new legacy Super Like requests while retaining the stored enum for history', async () => {
    const { service, prisma, tx } = actionHarness();
    await expect(service.action('alice', 'bea', { action: ProfileReactionType.SUPER_LIKE }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.profileReaction.upsert).not.toHaveBeenCalled();
  });

  it('removes a saved profile without creating a Pass or Chocolate action', async () => {
    const deleteMany = vi.fn(async () => ({ count: 1 }));
    const service = new DiscoveryService({
      user: { findUnique: vi.fn(async () => ({ isSynthetic: false })) },
      savedProfile: { deleteMany },
    } as never, {} as never);
    await expect(service.unsaveProfile('alice', 'bea')).resolves.toEqual({ saved: false });
    expect(deleteMany).toHaveBeenCalledWith({ where: { ownerId: 'alice', targetId: 'bea' } });
  });

  it('allows free users to view incoming Chocolate profiles subject to visibility', async () => {
    const findMany = vi.fn(async () => [{ actorId: 'alice' }]);
    const service = new DiscoveryService({ profileReaction: { findMany } } as never, { canAccessProfile: vi.fn(async () => true) } as never);
    vi.spyOn(service as any, 'getFeedForProfiles').mockResolvedValue([{ id: 'alice', name: 'Alice' }]);
    await expect(service.getIncomingChocolates('bea')).resolves.toEqual([{ id: 'alice', name: 'Alice', reaction: ProfileReactionType.CHOCOLATE }]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {
      targetId: 'bea', action: ProfileReactionType.CHOCOLATE,
      actor: { is: { isSynthetic: false, reactionsSent: { none: { targetId: 'bea', action: ProfileReactionType.CHOCOLATE } } } },
    } }));
  });

  it('includes the sender name in Chocolate notifications only while profile visibility allows it', async () => {
    const notification = {
      id: 'notification-1', recipientId: 'bea', actorId: 'alice', matchId: null,
      type: NotificationType.CHOCOLATE, dedupeKey: 'chocolate:alice:bea', readAt: null,
      createdAt: new Date('2026-12-01T12:00:00Z'),
      actor: { id: 'alice', isSynthetic: false, profile: { displayName: 'Alice' } },
    };
    const prisma = { userBlock: { findMany: vi.fn(async () => []) }, notification: { findMany: vi.fn(async () => [notification]) } };
    const visibility = { canAccessProfile: vi.fn(async () => true as boolean) };
    const service = new DiscoveryService(prisma as never, visibility as never);
    await expect(service.getNotifications('bea')).resolves.toEqual([expect.objectContaining({
      type: NotificationType.CHOCOLATE, profileId: 'alice', actorName: 'Alice', matchId: null,
    })]);

    visibility.canAccessProfile.mockResolvedValue(false);
    await expect(service.getNotifications('bea')).resolves.toEqual([expect.objectContaining({ profileId: null, actorName: null })]);
  });

  it('hides legacy notifications from synthetic actors and matches involving synthetic profiles', async () => {
    const prisma = {
      userBlock: { findMany: vi.fn(async () => []) },
      notification: { findMany: vi.fn(async () => [
        { id: 'synthetic-actor-notification', actorId: 'synthetic', actor: { isSynthetic: true }, match: null, type: NotificationType.CHOCOLATE, readAt: null, createdAt: new Date(), matchId: null },
        { id: 'synthetic-match-notification', actorId: 'alice', actor: { isSynthetic: false }, match: { firstUser: { isSynthetic: false }, secondUser: { isSynthetic: true } }, type: NotificationType.MATCH, readAt: null, createdAt: new Date(), matchId: 'synthetic-match' },
      ]) },
    };
    const service = new DiscoveryService(prisma as never, { canAccessProfile: vi.fn(async () => true) } as never);
    await expect(service.getNotifications('bea')).resolves.toEqual([]);
  });

  it('does not let an account mutate a legacy notification from a synthetic actor', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const service = new DiscoveryService({ notification: {
      findFirst: vi.fn(async () => ({ actor: { isSynthetic: true }, match: null })),
      updateMany,
    } } as never, {} as never);
    await expect(service.markNotificationRead('bea', 'synthetic-notification')).resolves.toEqual({ read: false });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
