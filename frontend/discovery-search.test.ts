import { describe, expect, it } from 'vitest';
import { calculateDistanceKm, clearNearbySearchContext, formatDistanceKm, getSearchDistanceLabel, shouldAcceptDiscoverySearchResults, type DiscoverySearchResultSet, type SearchCoordinates } from './discovery-search';
import type { DiscoveryProfile } from './auth-api';

const profile = (overrides: Partial<DiscoveryProfile> & Partial<SearchCoordinates> = {}): DiscoveryProfile => ({
  id: 'candidate', name: 'Sam', age: 28, distanceKm: null, distanceBand: 'Within 10 km', location: '',
  profession: '', interests: '', about: '', image: '', online: false, isSaved: false, ...overrides,
});

describe('search distance calculations', () => {
  it('calculates great-circle distance from the supplied reference coordinates', () => {
    expect(calculateDistanceKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 })).toBeCloseTo(111.195, 2);
  });

  it('formats precise coordinate distances and preserves an API band if coordinates are absent', () => {
    expect(formatDistanceKm(5.234)).toBe('5.2 km away');
    expect(getSearchDistanceLabel(profile({ latitude: 0, longitude: 1 }), { latitude: 0, longitude: 0 })).toBe('111.2 km away');
    expect(getSearchDistanceLabel(profile({ distanceKm: 4.7 }), { latitude: 0, longitude: 0 })).toBe('4.7 km away');
    expect(getSearchDistanceLabel(profile(), { latitude: 0, longitude: 0 })).toBe('Within 10 km');
    expect(getSearchDistanceLabel(profile({ distanceBand: null }), { latitude: 0, longitude: 0 })).toBe('Distance unavailable');
  });
});

describe('nearby search clearing', () => {
  const nearbySearch: DiscoverySearchResultSet = {
    profiles: [], source: 'nearby', referenceCoordinates: { latitude: 10, longitude: 20 }, radiusKm: 25,
  };
  const locationSearch: DiscoverySearchResultSet = {
    profiles: [], source: 'location-search', referenceCoordinates: { latitude: 30, longitude: 40 }, radiusKm: 50,
  };

  it('clears Nearby context while preserving Location Search context', () => {
    expect(clearNearbySearchContext(nearbySearch)).toBeUndefined();
    expect(clearNearbySearchContext(locationSearch)).toBe(locationSearch);
    expect(clearNearbySearchContext(undefined)).toBeUndefined();
  });
});

describe('discovery search result generations', () => {
  it('rejects a search response started before Gender Filters clears its source context', () => {
    const requestGeneration = 4;
    const generationAfterApplyingFilters = 5;
    expect(shouldAcceptDiscoverySearchResults(requestGeneration, generationAfterApplyingFilters)).toBe(false);
    expect(shouldAcceptDiscoverySearchResults(generationAfterApplyingFilters, generationAfterApplyingFilters)).toBe(true);
  });
});
