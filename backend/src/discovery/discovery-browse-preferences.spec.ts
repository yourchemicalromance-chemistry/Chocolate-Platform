import 'reflect-metadata';
import { BadRequestException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { validate } from 'class-validator';
import { INTERESTS, LIFESTYLES } from '../profile/dto/profile-onboarding.dto.js';
import { DiscoveryController } from './discovery.controller.js';
import { UpdateBrowsePreferencesDto } from './discovery.dto.js';
import { DiscoveryService } from './discovery.service.js';

type PreferenceInput = {
  minAge: number;
  maxAge: number;
  interests: (typeof INTERESTS[number])[];
  lifestyles: (typeof LIFESTYLES[number])[];
};
const preferences: PreferenceInput = { minAge: 24, maxAge: 38, interests: ['Music', 'Travel'], lifestyles: ['Active'] };

describe('Browse preference validation and persistence', () => {
  it('accepts existing profile preference values and rejects invented or invalid values', async () => {
    expect(await validate(Object.assign(new UpdateBrowsePreferencesDto(), preferences))).toHaveLength(0);
    expect(await validate(Object.assign(new UpdateBrowsePreferencesDto(), { ...preferences, interests: ['Coffee tasting'] }))).not.toHaveLength(0);
    expect(await validate(Object.assign(new UpdateBrowsePreferencesDto(), { ...preferences, lifestyles: ['Night owl'] }))).not.toHaveLength(0);
    expect(await validate(Object.assign(new UpdateBrowsePreferencesDto(), { ...preferences, minAge: 17 }))).not.toHaveLength(0);
    expect(INTERESTS).toContain('Music');
    expect(LIFESTYLES).toContain('Active');
  });

  it('loads defaults and persists a user-owned Browse preference record', async () => {
    let stored: (PreferenceInput & { userId: string }) | null = null;
    const findUnique = vi.fn(async () => stored);
    const upsert = vi.fn(async ({ create, update }: { create: PreferenceInput & { userId: string }; update: PreferenceInput }) => {
      stored = { userId: create.userId, ...update };
      return stored;
    });
    const service = new DiscoveryService({ browsePreference: { findUnique, upsert } } as never, {} as never);

    await expect(service.getBrowsePreferences('viewer-id')).resolves.toMatchObject({
      preferences: { minAge: 18, maxAge: 100, interests: [], lifestyles: [] },
      availableOptions: { interests: INTERESTS, lifestyles: LIFESTYLES },
    });
    await expect(service.updateBrowsePreferences('viewer-id', preferences)).resolves.toMatchObject({ preferences });
    expect(upsert).toHaveBeenCalledWith({
      where: { userId: 'viewer-id' },
      create: { userId: 'viewer-id', ...preferences },
      update: preferences,
    });
    await expect(service.getBrowsePreferences('viewer-id')).resolves.toMatchObject({ preferences });
  });

  it('clears only Browse filtering preferences and does not update Profile Creation data', async () => {
    const profileUpdate = vi.fn();
    const browseUpsert = vi.fn(async ({ create, update }: { create: PreferenceInput & { userId: string }; update: PreferenceInput }) => ({ userId: create.userId, ...update }));
    const service = new DiscoveryService({ browsePreference: { upsert: browseUpsert }, profile: { update: profileUpdate } } as never, {} as never);
    const cleared: PreferenceInput = { minAge: 24, maxAge: 38, interests: [], lifestyles: [] };

    await expect(service.updateBrowsePreferences('viewer-id', cleared)).resolves.toMatchObject({ preferences: cleared });
    expect(browseUpsert).toHaveBeenCalledWith({
      where: { userId: 'viewer-id' },
      create: { userId: 'viewer-id', ...cleared },
      update: cleared,
    });
    expect(profileUpdate).not.toHaveBeenCalled();
  });

  it('rejects an age range whose minimum is above its maximum', async () => {
    const service = new DiscoveryService({ browsePreference: { upsert: vi.fn() } } as never, {} as never);
    await expect(service.updateBrowsePreferences('viewer-id', { ...preferences, minAge: 39 }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Browse preference endpoints', () => {
  it('registers Browse preference reads and writes at the frontend path with GET and PUT', () => {
    expect(Reflect.getMetadata(PATH_METADATA, DiscoveryController)).toBe('discovery');
    expect(Reflect.getMetadata(PATH_METADATA, DiscoveryController.prototype.browsePreferences)).toBe('browse-preferences');
    expect(Reflect.getMetadata(METHOD_METADATA, DiscoveryController.prototype.browsePreferences)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, DiscoveryController.prototype.updateBrowsePreferences)).toBe('browse-preferences');
    expect(Reflect.getMetadata(METHOD_METADATA, DiscoveryController.prototype.updateBrowsePreferences)).toBe(RequestMethod.PUT);
  });

  it('always scopes reads and writes to the authenticated user', async () => {
    const service = {
      getBrowsePreferences: vi.fn(async () => ({ preferences })),
      updateBrowsePreferences: vi.fn(async () => ({ preferences })),
    };
    const controller = new DiscoveryController(service as never);
    const request = { user: { id: 'authenticated-viewer' } } as never;
    const input = Object.assign(new UpdateBrowsePreferencesDto(), preferences);

    await controller.browsePreferences(request);
    await controller.updateBrowsePreferences(request, input);
    expect(service.getBrowsePreferences).toHaveBeenCalledWith('authenticated-viewer');
    expect(service.updateBrowsePreferences).toHaveBeenCalledWith('authenticated-viewer', input);
  });
});

describe('Browse feed criteria', () => {
  it('applies saved age, interest and lifestyle criteria to Browse pages in SQL', async () => {
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => []);
    const findUnique = vi.fn(async () => ({ ...preferences }));
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'browse' }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      browsePreference: { findUnique },
      profile: { findUnique: vi.fn(async () => ({
        completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
      })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);

    await expect(service.getFeed('viewer-id', { mode: 'browse', intent: 'casual', page: 1, pageSize: 10 })).resolves.toEqual([]);
    expect(findUnique).toHaveBeenCalledWith({ where: { userId: 'viewer-id' } });
    const browseQueryCall = raw.mock.calls.at(-1);
    if (!browseQueryCall) throw new Error('Expected a Browse candidate query.');
    const query = JSON.stringify(browseQueryCall);
    expect(query).toContain('CURRENT_DATE - (');
    expect(query).toContain('browse_interest');
    expect(query).toContain('browse_lifestyle');
    expect(query).toContain('candidate_intent');
    expect(query).toContain('ANY(');
    expect(query).toContain('Music');
    expect(query).toContain('Active');
    expect(query).toContain('LIMIT');
    expect(query).toContain('OFFSET');
    const parameters = browseQueryCall.slice(1).map(value => JSON.stringify(value));
    const candidateIntentParameter = parameters.findIndex(value => value.includes('candidate_intent'));
    expect(candidateIntentParameter).toBeGreaterThanOrEqual(0);
    const pageParameter = parameters.findIndex(value => value.includes('LIMIT'));
    expect(pageParameter).toBeGreaterThan(candidateIntentParameter);
  });

  it('omits Interest and Lifestyle filters from Browse pages after selections are cleared', async () => {
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => []);
    const findUnique = vi.fn(async () => ({ ...preferences, interests: [], lifestyles: [] }));
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'browse' }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      browsePreference: { findUnique },
      profile: { findUnique: vi.fn(async () => ({
        completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
      })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);

    await expect(service.getFeed('viewer-id', { mode: 'browse', intent: 'casual', page: 0, pageSize: 30 })).resolves.toEqual([]);
    expect(findUnique).toHaveBeenCalledWith({ where: { userId: 'viewer-id' } });
    const query = JSON.stringify(raw.mock.calls.at(-1));
    expect(query).not.toContain('browse_interest');
    expect(query).not.toContain('browse_lifestyle');
  });

  it('does not apply saved Browse preferences to Algorithmic feeds', async () => {
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => []);
    const findUnique = vi.fn(async () => ({ ...preferences }));
    const profile = { findUnique: vi.fn(async () => ({
      completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
      owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
    })) };
    const user = { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) };
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'algorithmic' }]) },
      datingIntentSelection: { findMany: vi.fn(async () => [{ intent: 'casual' }]) },
      browsePreference: { findUnique }, profile, user, $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);

    await service.getFeed('viewer-id', { mode: 'algorithmic', intent: 'casual' });
    expect(findUnique).not.toHaveBeenCalled();
    const algorithmicQueryCall = raw.mock.calls.at(-1);
    if (!algorithmicQueryCall) throw new Error('Expected an Algorithmic candidate query.');
    expect((algorithmicQueryCall[0] as TemplateStringsArray).join(' ')).not.toContain('browse_interest');
  });

  it('does not apply saved Browse preferences to location-search feeds', async () => {
    const raw = vi.fn(async (_query: TemplateStringsArray, ..._values: unknown[]): Promise<unknown[]> => [])
      .mockResolvedValueOnce([{ latitude: 13, longitude: 80, radiusKm: 50, areaLabel: 'Chennai' }])
      .mockResolvedValueOnce([]);
    const findUnique = vi.fn(async () => ({ ...preferences }));
    const service = new DiscoveryService({
      discoveryModeSelection: { findMany: vi.fn(async () => [{ mode: 'browse' }]) },
      browsePreference: { findUnique },
      profile: { findUnique: vi.fn(async () => ({
        completedAt: new Date(), genderIdentity: 'Woman', interestedIn: [{ value: 'Everyone' }],
        owner: { accountStatus: 'ACTIVE', dateOfBirth: new Date('1990-01-01') },
      })) },
      user: { findUnique: vi.fn(async () => ({ email: 'viewer@example.test', mobileNumber: null })) },
      $queryRaw: raw,
    } as never, { contactDigests: () => [] } as never);

    await service.getFeed('viewer-id', { mode: 'browse', locationFilter: 'search' });
    expect(findUnique).not.toHaveBeenCalled();
    const locationQueryCall = raw.mock.calls.at(-1);
    if (!locationQueryCall) throw new Error('Expected a location-search candidate query.');
    expect((locationQueryCall[0] as TemplateStringsArray).join(' ')).not.toContain('browse_interest');
    expect((locationQueryCall[0] as TemplateStringsArray).join(' ')).not.toContain('browse_lifestyle');
  });
});
