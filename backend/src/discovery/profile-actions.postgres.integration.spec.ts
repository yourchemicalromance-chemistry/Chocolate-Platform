import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, NotificationType, ProfileReactionType } from '../generated/prisma/client.js';
import { DiscoveryService } from './discovery.service.js';

function requireLocalTestDatabaseUrl(): string | null {
  const raw = process.env.CHOCOLATE_TEST_DATABASE_URL;
  if (!raw) return null;

  const url = new URL(raw);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, '')).toLowerCase();
  const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!localHosts.has(hostname) || !databaseName.includes('test')) {
    throw new Error('PostgreSQL integration tests require CHOCOLATE_TEST_DATABASE_URL to use a local host and a database name containing "test". DATABASE_URL is never used.');
  }
  return raw;
}

const testDatabaseUrl = requireLocalTestDatabaseUrl();
const postgresDescribe = testDatabaseUrl ? describe : describe.skip;
const prisma = testDatabaseUrl
  ? new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl }) })
  : null;
const testUserIds = new Set<string>();
const visibility = { canAccessProfile: async () => true };
const service = prisma ? new DiscoveryService(prisma as never, visibility as never) : null;

async function createPair(): Promise<[string, string]> {
  if (!prisma) throw new Error('PostgreSQL test database is not configured.');
  const firstUserId = randomUUID();
  const secondUserId = randomUUID();
  testUserIds.add(firstUserId);
  testUserIds.add(secondUserId);
  const createdAt = new Date();
  const dateOfBirth = new Date('1990-01-01T00:00:00.000Z');
  await prisma.user.createMany({
    data: [firstUserId, secondUserId].map((id, index) => ({
      id,
      fullName: `Chocolate Integration ${index}`,
      email: `chocolate-integration-${id}@example.test`,
      mobileNumber: `+1${id.replaceAll('-', '').slice(0, 10)}`,
      dateOfBirth,
      is18PlusDeclared: true,
      ageDeclarationAt: createdAt,
    })),
  });
  return [firstUserId, secondUserId];
}

postgresDescribe(testDatabaseUrl
  ? 'DiscoveryService Chocolate actions (PostgreSQL)'
  : 'DiscoveryService Chocolate actions (PostgreSQL; configure CHOCOLATE_TEST_DATABASE_URL)', () => {
  beforeAll(async () => { await prisma!.$connect(); });
  afterEach(async () => {
    if (testUserIds.size) {
      await prisma!.user.deleteMany({ where: { id: { in: [...testUserIds] } } });
      testUserIds.clear();
    }
  });
  afterAll(async () => { await prisma!.$disconnect(); });

  it('creates one persistent match and one notification of each event per user under concurrent reciprocal requests and retries', async () => {
    const [userA, userB] = await createPair();

    await Promise.all([
      service!.action(userA, userB, { action: ProfileReactionType.CHOCOLATE }),
      service!.action(userB, userA, { action: ProfileReactionType.CHOCOLATE }),
    ]);
    await Promise.all([
      service!.action(userA, userB, { action: ProfileReactionType.CHOCOLATE }),
      service!.action(userB, userA, { action: ProfileReactionType.CHOCOLATE }),
      service!.action(userA, userB, { action: ProfileReactionType.CHOCOLATE }),
    ]);

    const matches = await prisma!.match.findMany({
      where: { firstUserId: userA < userB ? userA : userB, secondUserId: userA < userB ? userB : userA },
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      firstUserId: userA < userB ? userA : userB,
      secondUserId: userA < userB ? userB : userA,
      status: 'ACTIVE',
    });

    const notifications = await prisma!.notification.findMany({
      where: { recipientId: { in: [userA, userB] } },
      orderBy: [{ recipientId: 'asc' }, { type: 'asc' }],
    });
    expect(notifications).toHaveLength(4);
    expect(notifications.filter(row => row.type === NotificationType.CHOCOLATE)).toHaveLength(2);
    expect(notifications.filter(row => row.type === NotificationType.MATCH)).toHaveLength(2);
    for (const recipientId of [userA, userB]) {
      expect(notifications.filter(row => row.recipientId === recipientId)).toHaveLength(2);
    }
  });

  it('keeps one-sided and repeated same-direction Chocolate pending without creating a match', async () => {
    const [userA, userB] = await createPair();
    await Promise.all(Array.from({ length: 4 }, () =>
      service!.action(userA, userB, { action: ProfileReactionType.CHOCOLATE }),
    ));

    expect(await prisma!.match.count({
      where: { firstUserId: userA < userB ? userA : userB, secondUserId: userA < userB ? userB : userA },
    })).toBe(0);
    expect(await prisma!.profileReaction.count({
      where: { actorId: userA, targetId: userB, action: ProfileReactionType.CHOCOLATE },
    })).toBe(1);
    expect(await prisma!.notification.count({
      where: { recipientId: userB, type: NotificationType.CHOCOLATE },
    })).toBe(1);
    expect(await prisma!.notification.count({
      where: { recipientId: { in: [userA, userB] }, type: NotificationType.MATCH },
    })).toBe(0);
  });
});
