import type { DiscoveryFeedFilters, DiscoveryMode } from './auth-api';

type KismatRequestDependencies<TProfile> = {
  saveMode: (mode: DiscoveryMode) => Promise<unknown>;
  getFeed: (mode: DiscoveryMode, query?: string, page?: number, pageSize?: number, filters?: DiscoveryFeedFilters) => Promise<TProfile[]>;
};

/** Uses the existing saved-mode-gated feed API, restoring Dashboard's mode afterwards. */
export async function requestKismatProfile<TProfile>(
  previousMode: DiscoveryMode,
  dependencies: KismatRequestDependencies<TProfile>,
  filters: DiscoveryFeedFilters = {},
): Promise<TProfile | null> {
  let switchedToKismat = false;
  try {
    await dependencies.saveMode('kismat');
    switchedToKismat = true;
    const profiles = await dependencies.getFeed('kismat', undefined, 0, 1, filters);
    return profiles[0] ?? null;
  } finally {
    if (switchedToKismat) {
      await dependencies.saveMode(previousMode === 'kismat' ? 'algorithmic' : previousMode);
    }
  }
}

export function runSingleFlight<T>(lock: { current: boolean }, action: () => Promise<T>): Promise<T | undefined> {
  if (lock.current) return Promise.resolve(undefined);
  lock.current = true;
  return Promise.resolve().then(action).finally(() => { lock.current = false; });
}
