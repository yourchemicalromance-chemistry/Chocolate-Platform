import { BadRequestException } from '@nestjs/common';
import { MatchStatus, NotificationType, ProfileReactionType } from '../generated/prisma/client.js';
import { DiscoveryService } from './discovery.service.js';

function actionHarness() {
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
    user: { findUnique: vi.fn(async () => ({ isSynthetic: false })) },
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
  const prisma = {
    user: { findUnique: vi.fn(async () => ({ isSynthetic: false })) },
    $transaction: vi.fn(async (work: (client: unknown) => Promise<unknown>) => {
      try { return await work(tx); }
      finally { releases.shift()?.(); }
    }),
  };
  const visibility = { canAccessProfile: vi.fn(async () => true) };
  const service = new DiscoveryService(prisma as never, visibility as never);
  return { service, prisma, tx, visibility, reactions, matches, notifications, history };
}

describe('DiscoveryService profile actions', () => {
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
    const service = new DiscoveryService({ savedProfile: { deleteMany } } as never, {} as never);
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
});
