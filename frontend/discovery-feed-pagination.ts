export const DISCOVERY_FEED_PAGE_SIZE = 30;

export function appendUniqueDiscoveryProfiles<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const seen = new Set(current.map(profile => profile.id));
  return [...current, ...incoming.filter(profile => {
    if (seen.has(profile.id)) return false;
    seen.add(profile.id);
    return true;
  })];
}

export function isDiscoveryFeedPageExhausted<T>(rows: T[], pageSize = DISCOVERY_FEED_PAGE_SIZE): boolean {
  return rows.length < pageSize;
}
