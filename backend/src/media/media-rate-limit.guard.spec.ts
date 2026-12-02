import { HttpException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { MediaRateLimitGuard } from './media-rate-limit.guard.js';

function executionContext({
  userId,
  method = 'GET',
  routePath,
}: { userId: string; method?: string; routePath: string }): ExecutionContext {
  const request = {
    user: { id: userId },
    method,
    route: { path: routePath },
    path: routePath,
  };
  return { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
}

describe('MediaRateLimitGuard', () => {
  it('allows a full discovery page of authenticated profile photos', () => {
    const guard = new MediaRateLimitGuard();
    const context = executionContext({
      userId: 'viewer-1',
      routePath: '/media/discovery-profiles/:targetId/:assetId/content',
    });

    expect(() => {
      for (let request = 0; request < 30; request += 1) guard.canActivate(context);
    }).not.toThrow();
  });

  it('keeps the existing stricter limit for other media routes', () => {
    const guard = new MediaRateLimitGuard();
    const context = executionContext({ userId: 'viewer-2', routePath: '/media/:assetId/content' });

    for (let request = 0; request < 12; request += 1) expect(guard.canActivate(context)).toBe(true);
    expect(() => guard.canActivate(context)).toThrow(HttpException);
  });
});
