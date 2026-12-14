import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiscoveryService } from './discovery.service.js';
const AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID = '00000000-0000-4000-8000-000000000001';

const storedPhone = '+919876543210';

function resultProfile(userId = 'visible-user') {
  return {
    userId,
    displayName: 'Alice Example',
    bio: 'Enjoys thoughtful conversations.',
    interests: [{ value: 'Books' }],
    owner: { dateOfBirth: new Date('1990-01-01'), isSynthetic: false },
    photos: [{ asset: { id: 'public-photo-id' } }],
  };
}

function harness(options: {
  phoneUser?: { id: string; accountStatus: string; isSynthetic: boolean } | null;
  nameCandidates?: Array<{ userId: string }>;
  allowed?: boolean;
  undiscoverable?: boolean;
  profiles?: ReturnType<typeof resultProfile>[];
} = {}) {
  const rawQuery = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => options.nameCandidates ?? []);
  const findUniqueUser = vi.fn(async () => options.phoneUser ?? null);
  const findManyProfiles = vi.fn(async () => options.profiles ?? [resultProfile()]);
  const canAccessProfile = vi.fn(async (_viewerId: string, _targetId: string) => options.allowed ?? true);
  const isUndiscoverable = vi.fn(async (_userId: string) => options.undiscoverable ?? false);
  const service = new DiscoveryService({
    user: { findUnique: findUniqueUser },
    profile: { findMany: findManyProfiles },
    $queryRaw: rawQuery,
  } as never, { canAccessProfile, isUndiscoverable } as never);
  return { service, rawQuery, findUniqueUser, findManyProfiles, canAccessProfile, isUndiscoverable };
}

describe('DiscoveryService.directSearch', () => {
  afterEach(() => { vi.restoreAllMocks(); delete process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS; });

  it('normalizes a name prefix, checks visibility, and returns only public profile-card fields', async () => {
    const { service, rawQuery, canAccessProfile } = harness({
      nameCandidates: [{ userId: 'hidden-user' }, { userId: 'visible-user' }],
      profiles: [resultProfile()],
    });
    canAccessProfile.mockImplementation(async (_viewerId, targetId) => targetId === 'visible-user');

    const result = await service.directSearch('viewer-id', '  ALICE   ');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'visible-user', name: 'Alice Example', interests: 'Books' });
    expect(result[0]).toMatchObject({ compatibilityPercentage: null, compatibilityStatus: 'insufficient_information' });
    expect(result[0].compatibilityDimensions?.languages).toEqual({ percentage: null, status: 'insufficient_information' });
    expect(result[0]).not.toHaveProperty('mobileNumber');
    expect(JSON.stringify(result)).not.toContain(storedPhone);
    expect(canAccessProfile).toHaveBeenNthCalledWith(1, 'viewer-id', 'hidden-user', undefined);
    expect(canAccessProfile).toHaveBeenNthCalledWith(2, 'viewer-id', 'visible-user', undefined);
    expect(rawQuery.mock.calls[0][0].join('')).toContain('regexp_replace');
    expect(rawQuery.mock.calls[0][1]).toBe(false);
    expect(rawQuery.mock.calls[0][2]).toBe('alice%');
    expect(rawQuery.mock.calls[0][0].join('')).not.toMatch(/mobileNumber|fullName/);
  });

  it('carries the temporary gender selection through search visibility and photo access URLs', async () => {
    const { service, canAccessProfile } = harness({ nameCandidates: [{ userId: 'visible-user' }] });
    const results = await service.directSearch('viewer-id', 'Alice', ['Man', 'Non-binary']);
    expect(canAccessProfile).toHaveBeenCalledExactlyOnceWith('viewer-id', 'visible-user', ['Man', 'Non-binary']);
    expect(results[0].image).toContain('?genderIdentities=Man%2CNon-binary');
  });

  it('normalizes phone input with the registration region and performs an exact indexed lookup', async () => {
    const { service, findUniqueUser, canAccessProfile } = harness({
      phoneUser: { id: 'phone-user', accountStatus: 'ACTIVE', isSynthetic: false },
      profiles: [resultProfile('phone-user')],
    });

    const result = await service.directSearch('viewer-id', '98765 43210');

    expect(findUniqueUser).toHaveBeenCalledExactlyOnceWith({
      where: { mobileNumber: storedPhone },
      select: { id: true, accountStatus: true, isSynthetic: true },
    });
    expect(canAccessProfile).toHaveBeenCalledExactlyOnceWith('viewer-id', 'phone-user', undefined);
    expect(result).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(storedPhone);
    expect(result[0]).not.toHaveProperty('mobileNumber');
  });

  it.each([
    ['short partial number', '+91 9876'],
    ['invalid number', '+999 123456789'],
  ])('returns the generic empty result for an %s without querying accounts', async (_label, query) => {
    const { service, findUniqueUser, rawQuery } = harness();
    await expect(service.directSearch('viewer-id', query)).resolves.toEqual([]);
    expect(findUniqueUser).not.toHaveBeenCalled();
    expect(rawQuery).not.toHaveBeenCalled();
  });

  it('does not use partial phone matching', async () => {
    const { service, findUniqueUser, rawQuery } = harness();
    await expect(service.directSearch('viewer-id', '987654')).resolves.toEqual([]);
    expect(findUniqueUser).not.toHaveBeenCalled();
    expect(rawQuery).not.toHaveBeenCalled();
  });

  it('returns the same generic empty response for a nonexistent and inaccessible phone match', async () => {
    const nonexistent = harness({ phoneUser: null });
    const inaccessible = harness({
      phoneUser: { id: 'restricted-user', accountStatus: 'ACTIVE', isSynthetic: false },
      allowed: false,
    });

    await expect(nonexistent.service.directSearch('viewer-id', storedPhone)).resolves.toEqual([]);
    await expect(inaccessible.service.directSearch('viewer-id', storedPhone)).resolves.toEqual([]);
  });

  it.each([
    'Contact Lock',
    'Area Exclusion',
    'Neighbourhood Lock',
    'Undiscoverable Mode',
    'user blocks',
    'verification or account eligibility',
  ])('does not return a name match rejected by existing %s visibility checks', async () => {
    const { service, canAccessProfile } = harness({
      nameCandidates: [{ userId: 'restricted-user' }],
      allowed: false,
    });

    await expect(service.directSearch('viewer-id', 'Alice')).resolves.toEqual([]);
    expect(canAccessProfile).toHaveBeenCalledExactlyOnceWith('viewer-id', 'restricted-user', undefined);
  });

  it('does not return a phone match rejected by existing visibility checks', async () => {
    const { service, canAccessProfile } = harness({
      phoneUser: { id: 'restricted-user', accountStatus: 'ACTIVE', isSynthetic: false },
      allowed: false,
    });
    await expect(service.directSearch('viewer-id', storedPhone)).resolves.toEqual([]);
    expect(canAccessProfile).toHaveBeenCalledExactlyOnceWith('viewer-id', 'restricted-user', undefined);
  });

  it('keeps another undiscoverable account hidden through the shared visibility check', async () => {
    const hiddenName = harness({ nameCandidates: [{ userId: 'hidden-user' }], allowed: false });
    const hiddenPhone = harness({
      phoneUser: { id: 'hidden-user', accountStatus: 'ACTIVE', isSynthetic: false },
      allowed: false,
    });

    await expect(hiddenName.service.directSearch('viewer-id', 'Alice')).resolves.toEqual([]);
    await expect(hiddenPhone.service.directSearch('viewer-id', storedPhone)).resolves.toEqual([]);
    expect(hiddenName.canAccessProfile).toHaveBeenCalledExactlyOnceWith('viewer-id', 'hidden-user', undefined);
    expect(hiddenPhone.canAccessProfile).toHaveBeenCalledExactlyOnceWith('viewer-id', 'hidden-user', undefined);
    expect(hiddenName.isUndiscoverable).not.toHaveBeenCalled();
    expect(hiddenPhone.isUndiscoverable).not.toHaveBeenCalled();
  });

  it('returns the authenticated user for an exact phone match when Undiscoverable Mode is off', async () => {
    const self = harness({
      phoneUser: { id: 'viewer-id', accountStatus: 'ACTIVE', isSynthetic: false },
      profiles: [resultProfile('viewer-id')],
    });

    const result = await self.service.directSearch('viewer-id', storedPhone);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'viewer-id', name: 'Alice Example' });
    expect(JSON.stringify(result)).not.toContain(storedPhone);
    expect(result[0]).not.toHaveProperty('mobileNumber');
    expect(self.isUndiscoverable).toHaveBeenCalledExactlyOnceWith('viewer-id');
    expect(self.canAccessProfile).not.toHaveBeenCalled();
  });

  it('hides an exact self phone match when Undiscoverable Mode is on', async () => {
    const self = harness({
      phoneUser: { id: 'viewer-id', accountStatus: 'ACTIVE', isSynthetic: false },
      undiscoverable: true,
      profiles: [resultProfile('viewer-id')],
    });

    await expect(self.service.directSearch('viewer-id', storedPhone)).resolves.toEqual([]);
    expect(self.isUndiscoverable).toHaveBeenCalledExactlyOnceWith('viewer-id');
    expect(self.findManyProfiles).not.toHaveBeenCalled();
  });

  it('returns the authenticated user for a name match when Undiscoverable Mode is off', async () => {
    const self = harness({ nameCandidates: [{ userId: 'viewer-id' }], profiles: [resultProfile('viewer-id')] });

    const result = await self.service.directSearch('viewer-id', 'Alice');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'viewer-id', name: 'Alice Example' });
    expect(self.isUndiscoverable).toHaveBeenCalledExactlyOnceWith('viewer-id');
    expect(self.canAccessProfile).not.toHaveBeenCalled();
  });

  it('hides a name self-match when Undiscoverable Mode is on', async () => {
    const self = harness({ nameCandidates: [{ userId: 'viewer-id' }], undiscoverable: true });

    await expect(self.service.directSearch('viewer-id', 'Alice')).resolves.toEqual([]);
    expect(self.isUndiscoverable).toHaveBeenCalledExactlyOnceWith('viewer-id');
    expect(self.findManyProfiles).not.toHaveBeenCalled();
  });

  it('does not expose inactive or synthetic phone matches', async () => {
    const inactive = harness({ phoneUser: { id: 'user-id', accountStatus: 'SUSPENDED', isSynthetic: false } });
    const synthetic = harness({ phoneUser: { id: 'user-id', accountStatus: 'ACTIVE', isSynthetic: true } });

    await expect(inactive.service.directSearch('viewer-id', storedPhone)).resolves.toEqual([]);
    await expect(synthetic.service.directSearch('viewer-id', storedPhone)).resolves.toEqual([]);
    expect(inactive.canAccessProfile).not.toHaveBeenCalled();
    expect(synthetic.canAccessProfile).not.toHaveBeenCalled();
  });

  it('allows the sole authorized viewer to resolve a synthetic phone match without exposing contact data', async () => {
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID;
    const profile = { ...resultProfile('synthetic-user'), owner: { dateOfBirth: new Date('1990-01-01'), isSynthetic: true } };
    const { service, canAccessProfile } = harness({
      phoneUser: { id: 'synthetic-user', accountStatus: 'ACTIVE', isSynthetic: true },
      profiles: [profile],
      allowed: true,
    });
    const result = await service.directSearch(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID, storedPhone);
    expect(result).toMatchObject([{ id: 'synthetic-user', verified: false }]);
    expect(canAccessProfile).toHaveBeenCalledExactlyOnceWith(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID, 'synthetic-user', undefined);
    expect(JSON.stringify(result)).not.toContain(storedPhone);
  });

  it('enforces the direct-search result limit', async () => {
    const ids = Array.from({ length: 25 }, (_, index) => ({ userId: `user-${index}` }));
    const { service, rawQuery } = harness({ nameCandidates: ids });
    await service.directSearch('viewer-id', 'Alice');
    expect(JSON.stringify(rawQuery.mock.calls[0])).toContain('20');
  });
});
