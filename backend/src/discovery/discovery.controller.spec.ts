import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { DiscoveryController } from './discovery.controller.js';
import { DirectUserSearchDto, DiscoveryFeedQueryDto } from './discovery.dto.js';

describe('DiscoveryController authenticated ownership', () => {
  it('uses the authenticated principal for discovery and ignores caller supplied ownership', async () => {
    const service = { getFeed: vi.fn(async () => []) };
    const controller = new DiscoveryController(service as never);
    const request = { user: { id: 'authenticated-user-id' } } as never;
    const query = Object.assign(new DiscoveryFeedQueryDto(), { mode: 'browse' as const, query: 'Mira' });
    await controller.feed(request, query);
    expect(service.getFeed).toHaveBeenCalledWith('authenticated-user-id', query);
  });

  it('resets synthetic discovery impressions only for the authenticated principal', async () => {
    const service = { resetSyntheticImpressions: vi.fn(async () => ({ resetCount: 3 })) };
    const controller = new DiscoveryController(service as never);
    const request = { user: { id: 'authenticated-user-id' } } as never;
    await expect(controller.resetSyntheticImpressions(request)).resolves.toEqual({ resetCount: 3 });
    expect(service.resetSyntheticImpressions).toHaveBeenCalledWith('authenticated-user-id');
  });

  it('uses the authenticated principal for direct search and never accepts a caller-supplied owner', async () => {
    const service = { directSearch: vi.fn(async () => []) };
    const controller = new DiscoveryController(service as never);
    const request = { user: { id: 'authenticated-user-id' } } as never;
    const input = Object.assign(new DirectUserSearchDto(), { query: '+91 98765 43210', userId: 'other-user-id' });
    await expect(controller.directSearch(request, input)).resolves.toEqual([]);
    expect(service.directSearch).toHaveBeenCalledExactlyOnceWith('authenticated-user-id', '+91 98765 43210', undefined);
  });

  it('applies the JWT guard at controller scope', () => {
    const guards = Reflect.getMetadata('__guards__', DiscoveryController) as unknown[];
    expect(guards).toHaveLength(2);
  });
});
