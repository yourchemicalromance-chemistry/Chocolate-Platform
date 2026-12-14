import { afterEach, describe, expect, it, vi } from 'vitest';
import { areDiscoveryPreferencesCompatible, areMeetingPreferencesCompatible, DiscoveryPrivacyService, normalizeContact, resolveEffectiveDiscoveryGenderPreference, validateContactLockSecret } from './discovery-privacy.service.js';
const AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID = '00000000-0000-4000-8000-000000000001';
import { ServiceUnavailableException } from '@nestjs/common';

describe('DiscoveryPrivacyService', () => {
  it('applies temporary gender selection while preserving candidate-side meeting preference', () => {
    const candidate = (gender: string, preferences: string[]) => areDiscoveryPreferencesCompatible(['Women'], 'Man', preferences, gender, [gender]);
    expect(candidate('Man', ['Men'])).toBe(true);
    expect(candidate('Woman', ['Men'])).toBe(true);
    expect(candidate('Non-binary', ['Men'])).toBe(true);
    expect(candidate('Man', ['Everyone'])).toBe(true);
    expect(candidate('Man', ['Women'])).toBe(false);
    expect(areDiscoveryPreferencesCompatible(['Women'], 'Man', ['Men'], 'Woman', ['Man'])).toBe(false);
    expect(areDiscoveryPreferencesCompatible(['Women'], 'Man', ['Women'], 'Woman', ['Man'])).toBe(false);
  });
  it('uses saved bilateral meeting preferences when the temporary selection is Any', () => {
    expect(areDiscoveryPreferencesCompatible(['Women'], 'Man', ['Men'], 'Woman')).toBe(true);
    expect(areDiscoveryPreferencesCompatible(['Men'], 'Man', ['Men'], 'Woman')).toBe(false);
  });
  it.each([
    ['Women', ['Man'], true, 'Man', ['Everyone'], true],
    ['Women', [], true, 'Woman', ['Men'], true],
    ['Women', [], true, 'Man', ['Men'], true],
    ['Men', ['Woman'], true, 'Woman', ['Men'], true],
    ['Everyone', ['Man'], true, 'Man', ['Men'], true],
    ['Women', ['Man'], false, 'Man', ['Men'], true],
    ['Women', [], false, 'Woman', ['Men'], true],
    ['Women', [], false, 'Man', ['Women'], false],
  ])('resolves saved %s and dashboard identities %j (applied=%s) for candidate %s', (saved, selected, applied, targetGender, targetPreference, expected) => {
    const matches = areDiscoveryPreferencesCompatible([saved], 'Man', targetPreference, targetGender, selected, applied);
    expect(matches).toBe(expected);
  });
  it('treats explicit dashboard Any as an override while preserving candidate reciprocity', () => {
    expect(resolveEffectiveDiscoveryGenderPreference(['Women'], [], true)).toEqual({ source: 'dashboard', value: ['Everyone'] });
    expect(areDiscoveryPreferencesCompatible(['Women'], 'Man', ['Men'], 'Man', [], true)).toBe(true);
    expect(areDiscoveryPreferencesCompatible(['Women'], 'Man', ['Women'], 'Man', [], true)).toBe(false);
    expect(areDiscoveryPreferencesCompatible(['Women'], 'Man', ['Men'], 'Woman', [], false)).toBe(true);
  });
  afterEach(() => { delete process.env.CONTACT_LOCK_HMAC_SECRET; delete process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS; });
  it('normalizes emails and phone values for matching without retaining raw input', () => {
    expect(normalizeContact(' Ada@Example.test ')).toBe('email:ada@example.test');
    expect(normalizeContact('+91 (98765) 43210')).toBe('phone:+919876543210');
    expect(normalizeContact('123')).toBe('');
    expect(normalizeContact('phone[US]:202-555-0123')).toBe('phone:+12025550123');
    expect(normalizeContact('phone[GB]:020 7031 3000')).toBe('phone:+442070313000');
    expect(normalizeContact('phone[US]:not-a-number')).toBe('');
  });
  it('rejects missing, weak and known placeholder HMAC secrets', () => {
    for (const secret of [undefined, 'short', 'replace-with-a-real-contact-lock-secret-123']) {
      expect(() => validateContactLockSecret(secret)).toThrow(ServiceUnavailableException);
    }
    expect(validateContactLockSecret('r4ndom-long-secret-material-9X!q')).toBe('r4ndom-long-secret-material-9X!q');
  });
  it('validates the HMAC secret during Nest module startup without revealing it', () => {
    const service = new DiscoveryPrivacyService({} as never);
    delete process.env.CONTACT_LOCK_HMAC_SECRET;
    expect(() => service.onModuleInit()).toThrow(ServiceUnavailableException);
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    expect(() => service.onModuleInit()).not.toThrow();
  });
  it('creates stable, deduplicated keyed digests and does not return contact values', () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const service = new DiscoveryPrivacyService({} as never);
    const first = service.contactDigests(['Ada@Example.test', 'ada@example.test', '+91 98765 43210']);
    expect(first).toHaveLength(4);
    expect(first.every(value => /^[a-f0-9]{64}$/.test(value))).toBe(true);
    expect(first).toEqual(service.contactDigests(['ada@example.test', '+919876543210']));
  });
  it.each([false, true])('reads Undiscoverable Mode for self-search when enabled=%s', async enabled => {
    const findUnique = vi.fn().mockResolvedValue({ undiscoverableEnabled: enabled });
    const service = new DiscoveryPrivacyService({ profilePrivacySetting: { findUnique } } as never);

    await expect(service.isUndiscoverable('viewer-id')).resolves.toBe(enabled);
    expect(findUnique).toHaveBeenCalledExactlyOnceWith({
      where: { userId: 'viewer-id' },
      select: { undiscoverableEnabled: true },
    });
  });
  it('keeps general self-profile visibility unchanged', async () => {
    const userBlockFind = vi.fn();
    const profileFind = vi.fn();
    const userFind = vi.fn().mockResolvedValue({ isSynthetic: false });
    const service = new DiscoveryPrivacyService({
      userBlock: { findFirst: userBlockFind },
      profile: { findUnique: profileFind },
      user: { findUnique: userFind },
    } as never);

    await expect(service.canAccessProfile('viewer-id', 'viewer-id')).resolves.toBe(true);
    expect(userBlockFind).not.toHaveBeenCalled();
    expect(profileFind).not.toHaveBeenCalled();
    expect(userFind).toHaveBeenCalledExactlyOnceWith({ where: { id: 'viewer-id' }, select: { isSynthetic: true } });
  });
  it('uses server-side visibility filters before authorizing profile media', async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => [{ allowed: false }]);
    const adult = new Date(); adult.setFullYear(adult.getFullYear() - 30);
    const profile = { completedAt: new Date(), displayName: 'Profile', genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }], owner: { accountStatus: 'ACTIVE', dateOfBirth: adult, email: 'viewer@example.test', mobileNumber: null, humanVerifications: [{ id: 'verified' }] }, photos: [{ id: 'photo' }] };
    const service = new DiscoveryPrivacyService({ userBlock: { findFirst: vi.fn().mockResolvedValue(null) }, profile: { findUnique: vi.fn().mockResolvedValue(profile) }, $queryRaw: raw } as never);
    await expect(service.canAccessProfile('viewer-id', 'owner-id')).resolves.toBe(false);
    const sql = raw.mock.calls[0][0].join(' ');
    expect(sql).toContain('undiscoverableEnabled');
    expect(sql).toContain('areaExclusionEnabled');
    expect(sql).toContain('AreaExclusionZone');
    expect(sql).toContain('zone."radiusKm" * 1000');
    expect(sql).toContain('neighbourhoodLockEnabled');
    expect(sql).toContain('AND viewer_loc."location" IS NOT NULL');
    expect(sql).not.toContain('search_loc');
    expect(sql).toContain('ProfileContactHash');
    expect(sql).toContain('ST_DWithin');
    expect(sql).not.toContain('viewer_privacy');
    expect(sql).toContain('ROUND(ST_X(gl."location"::geometry)');
    expect(sql).toContain("'AGE_INTERVIEW_VIDEO'");
    expect(sql).toContain("'PROFILE_PHOTO'");
  });
  it('allows synthetic profile detail and media visibility only for the one authorized viewer', async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const adult = new Date(); adult.setFullYear(adult.getFullYear() - 30);
    const base = {
      completedAt: new Date(), displayName: 'Profile', genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
      owner: { accountStatus: 'ACTIVE', dateOfBirth: adult, email: null, mobileNumber: null, isSynthetic: false, humanVerifications: [{ id: 'verified' }] },
      photos: [{ id: 'photo' }],
    };
    const profiles = (viewerId: string) => vi.fn(async ({ where }: { where: { userId: string } }) =>
      where.userId === viewerId ? base : { ...base, owner: { ...base.owner, isSynthetic: true } },
    );
    const rawDenied = vi.fn(async () => [{ allowed: true }]);
    const deniedService = new DiscoveryPrivacyService({
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) }, profile: { findUnique: profiles('ordinary-viewer') }, $queryRaw: rawDenied,
    } as never);
    await expect(deniedService.canAccessProfile('ordinary-viewer', 'synthetic-profile')).resolves.toBe(false);
    expect(rawDenied).not.toHaveBeenCalled();

    const rawAllowed = vi.fn(async () => [{ allowed: true }]);
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID;
    const allowedService = new DiscoveryPrivacyService({
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) }, profile: { findUnique: profiles(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID) }, $queryRaw: rawAllowed,
    } as never);
    await expect(allowedService.canAccessProfile(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID, 'synthetic-profile')).resolves.toBe(true);
    expect(rawAllowed).toHaveBeenCalledOnce();
  });
  it('applies the batch QA exception to direct profile and media eligibility without verification records', async () => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID;
    const adult = new Date(); adult.setFullYear(adult.getFullYear() - 30);
    const viewer = {
      completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
      owner: { accountStatus: 'ACTIVE', dateOfBirth: adult, email: null, mobileNumber: null, isSynthetic: false },
    };
    const target = {
      completedAt: new Date(), displayName: 'Synthetic QA', genderIdentity: 'Man', interestedIn: [{ value: 'Everyone' }],
      owner: { accountStatus: 'ACTIVE', dateOfBirth: adult, isSynthetic: true, syntheticBatchId: 'chocolate-discovery-60-v1', humanVerifications: [] },
      photos: [{ id: 'ready-photo' }],
    };
    const profileFind = vi.fn(async ({ where }: { where: { userId: string } }) => where.userId === AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID ? viewer : target);
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]) => [{ allowed: true }]);
    const service = new DiscoveryPrivacyService({
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) }, profile: { findUnique: profileFind }, $queryRaw: raw,
    } as never);
    await expect(service.canAccessProfile(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID, 'synthetic-target')).resolves.toBe(true);
    expect(target.owner.humanVerifications).toEqual([]);
    expect(raw.mock.calls[0][0].join(' ')).toContain('u."syntheticBatchId"');
    expect(raw.mock.calls[0]).toContain(true);
    expect(raw.mock.calls[0]).toContain('chocolate-discovery-60-v1');

    const wrongBatch = { ...target, owner: { ...target.owner, syntheticBatchId: 'another-batch' } };
    const deniedRaw = vi.fn(async () => [{ allowed: true }]);
    const denied = new DiscoveryPrivacyService({
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) },
      profile: { findUnique: vi.fn(async ({ where }: { where: { userId: string } }) => where.userId === AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID ? viewer : wrongBatch) },
      $queryRaw: deniedRaw,
    } as never);
    await expect(denied.canAccessProfile(AUTHORIZED_SYNTHETIC_PROFILE_VIEWER_ID, 'synthetic-target')).resolves.toBe(false);
    expect(deniedRaw).not.toHaveBeenCalled();
  });
  it('does not allow synthetic accounts to view genuine profiles', async () => {
    const adult = new Date(); adult.setFullYear(adult.getFullYear() - 30);
    const syntheticViewer = { completedAt: new Date(), interestedIn: [{ value: 'Everyone' }], genderIdentity: 'Woman', owner: { accountStatus: 'ACTIVE', dateOfBirth: adult, isSynthetic: true } };
    const service = new DiscoveryPrivacyService({
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) },
      profile: { findUnique: vi.fn().mockResolvedValue(syntheticViewer) },
    } as never);
    await expect(service.canAccessProfile('synthetic-account', 'genuine-account')).resolves.toBe(false);
  });
  it('hides a profile immediately when either user has blocked the other', async () => {
    const profileFind = vi.fn();
    const service = new DiscoveryPrivacyService({
      userBlock: { findFirst: vi.fn().mockResolvedValue({ blockerId: 'target-id' }) },
      profile: { findUnique: profileFind },
    } as never);
    await expect(service.canAccessProfile('viewer-id', 'target-id')).resolves.toBe(false);
    expect(profileFind).not.toHaveBeenCalled();
  });
  it('does not interpret Prefer not to say as an all-genders preference', () => {
    expect(areMeetingPreferencesCompatible(['Prefer not to say'], 'Woman', ['Everyone'], 'Man')).toBe(false);
    expect(areMeetingPreferencesCompatible(['Everyone'], 'Woman', ['Women'], 'Woman')).toBe(true);
    expect(areMeetingPreferencesCompatible(['Men'], 'Woman', ['Women'], 'Man')).toBe(true);
    expect(areMeetingPreferencesCompatible(['Women'], 'Woman', ['Men'], 'Woman')).toBe(false);
  });
  it('keeps bilateral compatibility independent of sexual orientation', () => {
    const viewer = { genderIdentity: 'Woman', interestedIn: ['Men'], sexualOrientation: 'LESBIAN' };
    const target = { genderIdentity: 'Man', interestedIn: ['Women'], sexualOrientation: 'GAY' };
    const compatible = () => areMeetingPreferencesCompatible(viewer.interestedIn, viewer.genderIdentity, target.interestedIn, target.genderIdentity);
    expect(compatible()).toBe(true);
    viewer.sexualOrientation = 'PREFER_NOT_TO_SAY';
    target.sexualOrientation = 'ANOTHER';
    expect(compatible()).toBe(true);
    target.interestedIn = ['Men'];
    expect(compatible()).toBe(false);
  });
  it.each([
    ['inactive account', { accountStatus: 'SUSPENDED' }, {}],
    ['underage account', { dateOfBirth: new Date('2010-01-01') }, {}],
    ['target account disabled', {}, { owner: { accountStatus: 'SUSPENDED' } }],
    ['target underage', {}, { owner: { dateOfBirth: new Date('2010-01-01') } }],
    ['missing approved verification', {}, { verifications: [] }],
    ['missing ready profile photo', {}, { photos: [] }],
    ['incompatible gender preferences', {}, { interestedIn: [{ value: 'Men' }] }],
  ])('denies direct profile and photo eligibility when %s changes', async (_label, viewerChanges, targetChanges) => {
    process.env.CONTACT_LOCK_HMAC_SECRET = 'r4ndom-long-contact-secret-material-9X!q';
    const adult = new Date(); adult.setFullYear(adult.getFullYear() - 30);
    const base = {
      completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
      owner: { accountStatus: 'ACTIVE', dateOfBirth: adult, email: null, mobileNumber: null, humanVerifications: [{ id: 'verified' }] },
      photos: [{ id: 'photo' }], displayName: 'Profile',
    };
    const viewer = { ...base, owner: { ...base.owner, ...viewerChanges } };
    const target = { ...base, owner: { ...base.owner, ...(targetChanges as any).owner }, ...(targetChanges as any) };
    if ('verifications' in (targetChanges as object)) target.owner.humanVerifications = [];
    const profileFind = vi.fn().mockResolvedValueOnce(viewer).mockResolvedValueOnce(target);
    const service = new DiscoveryPrivacyService({ userBlock: { findFirst: vi.fn().mockResolvedValue(null) }, profile: { findUnique: profileFind } } as never);
    await expect(service.canAccessProfile('viewer-id', 'target-id')).resolves.toBe(false);
  });
});
