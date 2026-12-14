import { describe, expect, it } from 'vitest';
import { appendUniqueDiscoveryProfiles, isDiscoveryFeedPageExhausted } from './discovery-feed-pagination';

describe('discovery feed page handling', () => {
  it('keeps unique profiles from later pages while preserving feed order', () => {
    expect(appendUniqueDiscoveryProfiles(
      [{ id: 'first' }, { id: 'second' }],
      [{ id: 'second' }, { id: 'third' }],
    )).toEqual([{ id: 'first' }, { id: 'second' }, { id: 'third' }]);
  });

  it('marks a short backend-filtered page exhausted only after the backend fills eligible pages', () => {
    expect(isDiscoveryFeedPageExhausted([{ id: 'one' }], 30)).toBe(true);
    expect(isDiscoveryFeedPageExhausted(Array.from({ length: 30 }, (_, index) => ({ id: String(index) })), 30)).toBe(false);
  });
});
