import { describe, expect, it, vi } from 'vitest';
import { replaceDiscoveryProfiles, resetDashboardDiscovery, resolveSavedDashboardIntent } from './discovery-refresh';

describe('Dashboard discovery reset', () => {
  it('resolves saved intents deterministically without trusting database row order', () => {
    expect(resolveSavedDashboardIntent(['serious', 'casual'])).toBe('casual');
    expect(resolveSavedDashboardIntent(['casual', 'serious'], 'serious')).toBe('serious');
    expect(resolveSavedDashboardIntent(['marriage', 'exploring'])).toBe('exploring');
    expect(resolveSavedDashboardIntent([])).toBeUndefined();
  });

  it('persists Casual Dating and Algorithmic, then requests the matching feed without writing Browse preferences', async () => {
    const lock = { current: false };
    const calls: string[] = [];
    const freshProfiles = [{ id: 'fresh-profile' }];
    const saveIntent = vi.fn(async (intent: string) => { calls.push(`intent:${intent}`); });
    const saveMode = vi.fn(async (mode: string) => { calls.push(`mode:${mode}`); });
    const fetchFeed = vi.fn(async (mode: string, intent: string) => {
      calls.push(`feed:${mode}:${intent}`);
      return freshProfiles;
    });

    await expect(resetDashboardDiscovery(lock, { saveIntent, saveMode, fetchFeed })).resolves.toEqual(freshProfiles);
    expect(calls).toEqual([
      'intent:casual',
      'mode:algorithmic',
      'feed:algorithmic:casual',
    ]);
    expect(lock.current).toBe(false);
  });

  it('replaces old page results with the fresh feed', () => {
    const previous = [{ id: 'stale-a' }, { id: 'stale-b' }];
    const fresh = [{ id: 'fresh-a' }];

    expect(replaceDiscoveryProfiles(previous, fresh)).toEqual(fresh);
    expect(replaceDiscoveryProfiles(previous, fresh)).not.toContainEqual({ id: 'stale-a' });
  });

  it('allows only one in-flight reset and releases the lock after completion', async () => {
    const lock = { current: false };
    let resolveFeed!: (profiles: string[]) => void;
    const fetchFeed = vi.fn((_mode: string, _intent: string) => new Promise<string[]>((resolve) => { resolveFeed = resolve; }));
    const operations = {
      saveIntent: vi.fn(async () => undefined),
      saveMode: vi.fn(async () => undefined),
      fetchFeed,
    };

    const first = resetDashboardDiscovery(lock, operations);
    const duplicate = await resetDashboardDiscovery(lock, operations);
    expect(duplicate).toBeUndefined();
    expect(operations.saveIntent).toHaveBeenCalledOnce();
    expect(operations.saveMode).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(fetchFeed).toHaveBeenCalledOnce());
    expect(fetchFeed).toHaveBeenCalledOnce();

    resolveFeed(['fresh']);
    await expect(first).resolves.toEqual(['fresh']);
    expect(lock.current).toBe(false);
  });

  it('releases the lock after failures so the user can retry', async () => {
    const lock = { current: false };
    const operations = {
      saveIntent: vi.fn(async () => undefined),
      saveMode: vi.fn(async () => undefined),
      fetchFeed: vi.fn(async (): Promise<string[]> => { throw new Error('offline'); }),
    };

    await expect(resetDashboardDiscovery(lock, operations)).rejects.toThrow('offline');
    expect(lock.current).toBe(false);
    operations.fetchFeed.mockResolvedValueOnce([]);
    await expect(resetDashboardDiscovery(lock, operations)).resolves.toEqual([]);
  });

  it('fetches the feed without waiting for the Browse preferences endpoint', async () => {
    const lock = { current: false };
    const fetchFeed = vi.fn(async () => []);
    const reset = resetDashboardDiscovery(lock, {
      saveIntent: vi.fn(async () => undefined),
      saveMode: vi.fn(async () => undefined),
      fetchFeed,
    });

    await expect(reset).resolves.toEqual([]);
    expect(fetchFeed).toHaveBeenCalledOnce();
  });
});
