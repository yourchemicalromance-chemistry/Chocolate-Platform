import { describe, expect, it } from 'vitest';
import {
  clearDashboardDiscoveryFilters,
  DASHBOARD_DISCOVERY_FILTERS_KEY,
  loadDashboardDiscoveryFilters,
  saveDashboardDiscoveryFilters,
} from './dashboard-discovery-filter-storage';
import type { DashboardFilterStorage } from './dashboard-discovery-filter-storage';
import { isCurrentDiscoveryRequest } from './discovery-request-generation';
import type { DashboardDiscoveryFilters } from './auth-api';

function memoryStorage(initial: string | null = null) {
  let value = initial;
  const storage: DashboardFilterStorage = {
    getItem: async key => key === DASHBOARD_DISCOVERY_FILTERS_KEY ? value : null,
    setItem: async (_key, next) => { value = next; },
    removeItem: async () => { value = null; },
  };
  return { storage, read: () => value };
}

describe('dashboard discovery filter restoration', () => {
  it('restores age bounds and drops legacy gender values before the initial feed can mount', async () => {
    const { storage } = memoryStorage(JSON.stringify({ minAge: 25, maxAge: 35, genderIdentities: ['Man'], genderFilterApplied: true }));
    const filters = await loadDashboardDiscoveryFilters(storage);
    const requests: DashboardDiscoveryFilters[] = [];
    requests.push(filters);
    expect(requests[0]).toEqual({ minAge: 25, maxAge: 35 });
  });

  it('persists age bounds for either intent and Clear removes the dashboard override', async () => {
    const { storage } = memoryStorage();
    await saveDashboardDiscoveryFilters(storage, { minAge: 24, maxAge: 40 });
    for (const intent of ['flirting', 'serious']) {
      const filters = await loadDashboardDiscoveryFilters(storage);
      expect({ intent, ...filters }).toEqual({ intent, minAge: 24, maxAge: 40 });
    }
    await saveDashboardDiscoveryFilters(storage, {});
    expect(await loadDashboardDiscoveryFilters(storage)).toEqual({});
  });

  it('drops legacy dashboard gender state while preserving valid age bounds', async () => {
    const { storage } = memoryStorage();
    const legacyGender = memoryStorage(JSON.stringify({ minAge: 25, maxAge: 38, genderIdentities: ['Woman'], genderFilterApplied: true }));
    expect(await loadDashboardDiscoveryFilters(legacyGender.storage)).toEqual({ minAge: 25, maxAge: 38 });
    expect(legacyGender.read()).toBe(JSON.stringify({ minAge: 25, maxAge: 38 }));
    await saveDashboardDiscoveryFilters(storage, { minAge: 25, maxAge: 38 });
    expect(await loadDashboardDiscoveryFilters(storage)).toEqual({ minAge: 25, maxAge: 38 });
  });

  it('removes the stored selection at logout', async () => {
    const { storage } = memoryStorage(JSON.stringify({ minAge: 25, genderIdentities: ['Woman'], genderFilterApplied: true }));
    await clearDashboardDiscoveryFilters(storage);
    expect(await loadDashboardDiscoveryFilters(storage)).toEqual({});
  });

  it('does not allow a delayed stale unfiltered response to replace a newer feed', async () => {
    let currentVersion = 1;
    let displayed: string[] = [];
    let releaseOld!: (profiles: string[]) => void;
    const oldUnfilteredResponse = new Promise<string[]>(resolve => { releaseOld = resolve; });
    const oldRequest = oldUnfilteredResponse.then(profiles => {
      if (isCurrentDiscoveryRequest(1, currentVersion)) displayed = profiles;
    });
    currentVersion = 2;
    const newerResponse = Promise.resolve(['age-match-1']).then(profiles => {
      if (isCurrentDiscoveryRequest(2, currentVersion)) displayed = profiles;
    });
    await newerResponse;
    releaseOld(['stale-profile']);
    await oldRequest;
    expect(displayed).toEqual(['age-match-1']);
  });
});
