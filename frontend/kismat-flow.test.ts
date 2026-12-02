import { describe, expect, it, vi } from 'vitest';
import { requestKismatProfile, runSingleFlight } from './kismat-flow';

describe('KISMAT reveal flow', () => {
  it('switches to KISMAT for the authenticated feed request and restores Dashboard mode', async () => {
    const order: string[] = [];
    const profile = { id: 'returned-profile' };
    const saveMode = vi.fn(async (mode: string) => { order.push(`save:${mode}`); });
    const getFeed = vi.fn(async (mode: string, query?: string, page?: number, pageSize?: number) => {
      order.push(`feed:${mode}:${String(query)}:${page}:${pageSize}`);
      return [profile];
    });

    await expect(requestKismatProfile('browse', { saveMode, getFeed })).resolves.toBe(profile);
    expect(order).toEqual(['save:kismat', 'feed:kismat:undefined:0:1', 'save:browse']);
    expect(getFeed).toHaveBeenCalledTimes(1);
  });

  it('restores the normal Dashboard mode when the feed request fails', async () => {
    const saveMode = vi.fn(async () => undefined);
    const getFeed = vi.fn(async () => { throw new Error('offline'); });

    await expect(requestKismatProfile('algorithmic', { saveMode, getFeed })).rejects.toThrow('offline');
    expect(saveMode.mock.calls).toEqual([['kismat'], ['algorithmic']]);
  });

  it('returns an empty result without inventing a profile', async () => {
    const profile = await requestKismatProfile('browse', {
      saveMode: async () => undefined,
      getFeed: async () => [],
    });

    expect(profile).toBeNull();
  });

  it('prevents duplicate work while a reveal is pending and unlocks afterward', async () => {
    const lock = { current: false };
    let resolveAction!: (value: string) => void;
    const action = vi.fn(() => new Promise<string>((resolve) => { resolveAction = resolve; }));

    const first = runSingleFlight(lock, action);
    const second = runSingleFlight(lock, action);
    await Promise.resolve();
    expect(action).toHaveBeenCalledTimes(1);
    expect(await second).toBeUndefined();
    resolveAction('revealed');
    await expect(first).resolves.toBe('revealed');
    expect(lock.current).toBe(false);
  });
});
