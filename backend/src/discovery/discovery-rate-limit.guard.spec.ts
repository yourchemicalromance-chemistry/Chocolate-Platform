import { describe, expect, it, vi } from 'vitest';
import { DiscoveryRateLimitGuard } from './discovery-rate-limit.guard.js';

describe('DiscoveryRateLimitGuard', () => {
  function context(path: string, method: string, body: Record<string, unknown> = {}) {
    return { switchToHttp: () => ({ getRequest: () => ({ user: { id: 'authenticated-user' }, path, method, body }) }) } as never;
  }

  it('applies per-user request and coarse-origin limits to nearby searches', async () => {
    const limits = { consume: vi.fn(async () => undefined), consumeOrigin: vi.fn(async () => undefined) };
    const guard = new DiscoveryRateLimitGuard(limits as never);
    await expect(guard.canActivate(context('/discovery/nearby', 'POST', { latitude: 13.081, longitude: 80.271 }))).resolves.toBe(true);
    expect(limits.consume).toHaveBeenCalledWith('authenticated-user', 'nearby:hour', 10, 3600);
    expect(limits.consume).toHaveBeenCalledWith('authenticated-user', 'nearby:day', 30, 86400);
    expect(limits.consumeOrigin).toHaveBeenCalledWith('authenticated-user', 13.081, 80.271);
  });

  it('allows 30 authenticated location-search POSTs per 15 minutes without charging preference or origin quotas', async () => {
    const limits = { consume: vi.fn(async () => undefined), consumeOrigin: vi.fn(async () => undefined) };
    const guard = new DiscoveryRateLimitGuard(limits as never);
    await expect(guard.canActivate(context('/discovery/location-search', 'POST', { latitude: 28.67, longitude: 77.43 }))).resolves.toBe(true);
    expect(limits.consume).toHaveBeenCalledExactlyOnceWith('authenticated-user', 'location-search:15m', 30, 900);
    expect(limits.consumeOrigin).not.toHaveBeenCalled();
  });

  it('does not count location-search preference reads against the search allowance', async () => {
    const limits = { consume: vi.fn(async () => undefined), consumeOrigin: vi.fn(async () => undefined) };
    const guard = new DiscoveryRateLimitGuard(limits as never);
    await expect(guard.canActivate(context('/discovery/location-search', 'GET'))).resolves.toBe(true);
    expect(limits.consume).toHaveBeenCalledWith('authenticated-user', 'route:GET:/discovery/location-search', 60, 60);
    expect(limits.consume).not.toHaveBeenCalledWith('authenticated-user', 'location-search:15m', expect.any(Number), 900);
    expect(limits.consumeOrigin).not.toHaveBeenCalled();
  });

  it('rate limits discovery feeds using the authenticated principal', async () => {
    const limits = { consume: vi.fn(async () => undefined), consumeOrigin: vi.fn(async () => undefined) };
    const guard = new DiscoveryRateLimitGuard(limits as never);
    await guard.canActivate(context('/discovery/feed', 'GET'));
    expect(limits.consume).toHaveBeenCalledWith('authenticated-user', 'feed:minute', 20, 60);
    expect(limits.consume).toHaveBeenCalledWith('authenticated-user', 'feed:hour', 120, 3600);
  });

  it('keeps per-card position checkpoints separate from feed-page request limits', async () => {
    const limits = { consume: vi.fn(async () => undefined), consumeOrigin: vi.fn(async () => undefined) };
    const guard = new DiscoveryRateLimitGuard(limits as never);
    await guard.canActivate(context('/discovery/feed-snapshots/snapshot-id/position', 'PUT'));
    expect(limits.consume).toHaveBeenCalledExactlyOnceWith('authenticated-user', 'feed-position:minute', 60, 60);
  });

  it('applies strict per-user minute and hourly budgets to direct user search', async () => {
    const limits = { consume: vi.fn(async () => undefined), consumeOrigin: vi.fn(async () => undefined) };
    const guard = new DiscoveryRateLimitGuard(limits as never);
    await expect(guard.canActivate(context('/discovery/direct-search', 'POST'))).resolves.toBe(true);
    expect(limits.consume).toHaveBeenCalledWith('authenticated-user', 'direct-search:minute', 10, 60);
    expect(limits.consume).toHaveBeenCalledWith('authenticated-user', 'direct-search:hour', 60, 3600);
    expect(limits.consumeOrigin).not.toHaveBeenCalled();
  });
});
