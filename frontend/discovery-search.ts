import type { DiscoveryProfile } from './auth-api';

export type SearchCoordinates = { latitude: number; longitude: number };
export type DiscoverySearchSource = 'nearby' | 'location-search';

export type DiscoverySearchResultSet = {
  profiles: DiscoveryProfile[];
  source: DiscoverySearchSource;
  referenceCoordinates: SearchCoordinates;
  userCoordinates?: SearchCoordinates;
  radiusKm: number;
  locationLabel?: string;
};

export function shouldAcceptDiscoverySearchResults(requestGeneration: number, activeGeneration: number): boolean {
  return requestGeneration === activeGeneration;
}

export function clearNearbySearchContext(
  activeSearch: DiscoverySearchResultSet | undefined,
): DiscoverySearchResultSet | undefined {
  return activeSearch?.source === 'nearby' ? undefined : activeSearch;
}

export function isUsableCoordinates(value: unknown): value is SearchCoordinates {
  if (typeof value !== 'object' || value === null) return false;
  const coordinates = value as Partial<SearchCoordinates>;
  return typeof coordinates.latitude === 'number'
    && Number.isFinite(coordinates.latitude)
    && coordinates.latitude >= -90
    && coordinates.latitude <= 90
    && typeof coordinates.longitude === 'number'
    && Number.isFinite(coordinates.longitude)
    && coordinates.longitude >= -180
    && coordinates.longitude <= 180;
}

export function getProfileCoordinates(profile: DiscoveryProfile): SearchCoordinates | null {
  const coordinates = profile as unknown as Partial<SearchCoordinates>;
  return isUsableCoordinates(coordinates)
    ? { latitude: coordinates.latitude, longitude: coordinates.longitude }
    : null;
}

export function calculateDistanceKm(from: SearchCoordinates, to: SearchCoordinates): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const fromLatitude = radians(from.latitude);
  const toLatitude = radians(to.latitude);
  const haversine = Math.min(1, Math.max(0,
    Math.sin(latitudeDelta / 2) ** 2
      + Math.cos(fromLatitude) * Math.cos(toLatitude) * Math.sin(longitudeDelta / 2) ** 2,
  ));
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function formatDistanceKm(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return 'Distance unavailable';
  if (distanceKm < 0.1) return 'Under 0.1 km away';
  return `${distanceKm.toFixed(1)} km away`;
}

export function getSearchDistanceLabel(profile: DiscoveryProfile, reference: SearchCoordinates): string {
  const coordinates = getProfileCoordinates(profile);
  if (coordinates) return formatDistanceKm(calculateDistanceKm(reference, coordinates));
  if (typeof profile.distanceKm === 'number' && Number.isFinite(profile.distanceKm) && profile.distanceKm >= 0) {
    return formatDistanceKm(profile.distanceKm);
  }
  return profile.distanceBand ?? 'Distance unavailable';
}

export function uniqueDiscoveryProfiles(profiles: DiscoveryProfile[]): DiscoveryProfile[] {
  const seen = new Set<string>();
  return profiles.filter(profile => {
    if (!profile || typeof profile.id !== 'string' || seen.has(profile.id)) return false;
    seen.add(profile.id);
    return true;
  });
}
