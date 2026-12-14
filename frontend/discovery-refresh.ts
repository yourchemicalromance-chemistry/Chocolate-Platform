import type { DatingIntent } from './auth-api';
import type { DiscoveryMode } from './discovery-mode';

export const DEFAULT_DISCOVERY_INTENT: DatingIntent = 'casual';
export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = 'algorithmic';
const DASHBOARD_INTENT_PRIORITY: DatingIntent[] = ['casual', 'serious', 'flirting', 'exploring', 'marriage'];

export function resolveSavedDashboardIntent(saved: readonly DatingIntent[], preferred?: DatingIntent): DatingIntent | undefined {
  if (preferred && saved.includes(preferred)) return preferred;
  return DASHBOARD_INTENT_PRIORITY.find(intent => saved.includes(intent));
}

export async function resetDashboardDiscovery<T>(
  lock: { current: boolean },
  operations: {
    saveIntent: (intent: DatingIntent) => Promise<unknown>;
    saveMode: (mode: DiscoveryMode) => Promise<unknown>;
    fetchFeed: (mode: DiscoveryMode, intent: DatingIntent) => Promise<T[]>;
  },
): Promise<T[] | undefined> {
  if (lock.current) return undefined;
  lock.current = true;
  try {
    await operations.saveIntent(DEFAULT_DISCOVERY_INTENT);
    await operations.saveMode(DEFAULT_DISCOVERY_MODE);
    return await operations.fetchFeed(DEFAULT_DISCOVERY_MODE, DEFAULT_DISCOVERY_INTENT);
  } finally {
    lock.current = false;
  }
}

export function replaceDiscoveryProfiles<T>(_current: T[], fresh: T[]): T[] {
  return [...fresh];
}
