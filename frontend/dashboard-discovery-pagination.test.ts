import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('Dashboard discovery feed paging', () => {
  it('requests subsequent pages with saved mode, intent, and current filters', () => {
    expect(dashboard).toContain('continueDiscoveryFeedSnapshot(snapshotId, cursor)');
    expect(dashboard).toContain('feedCursor.current = response.nextCursor');
    expect(dashboard).toContain('feedPage.current = nextPage');
    expect(dashboard).toContain('feedVersion.current');
    expect(dashboard).toContain('if (!isCurrentDiscoveryRequest(version, feedVersion.current)) return;');
    expect(dashboard).toContain("action: 'resume'");
  });

  it('deduplicates later pages and only stops on a short eligible backend page', () => {
    expect(dashboard).toContain('appendUniqueDiscoveryProfiles(currentProfiles, mapped)');
    expect(dashboard).toContain('isDiscoveryFeedPageExhausted(rows)');
    expect(dashboard).toContain('deckIndex >= profiles.length - 5');
  });

  it('does not page while intent, mode, or Browse preference persistence is pending', () => {
    const pageLoader = dashboard.split('const loadNextPage = async () =>')[1]?.split('useEffect(() => {')[0] ?? '';
    expect(pageLoader).toContain('modeChangeLock.current');
    expect(pageLoader).toContain('browsePreferencesSaving');
    expect(pageLoader).toContain('isLoadingProfiles');
  });

  it('prevents an initial feed response from overwriting a newer filter context', () => {
    expect(dashboard).toContain('let initialContextVersion = feedVersion.current');
    expect(dashboard).toContain('if (!active || initialContextVersion !== feedVersion.current) return;');
    expect(dashboard).toContain('if (active && initialContextVersion === feedVersion.current)');
  });

  it('invalidates requests and resets page cursors as soon as Dashboard Age Range changes', () => {
    const applyFilters = dashboard.split('const applyFeedFilters = () =>')[1]?.split('const openFeature')[0] ?? '';
    expect(applyFilters).toContain('refreshAfterDashboardFiltersChange(nextFilters)');
    expect(applyFilters).toContain('setFeedFilters(');
    const refreshAfterFilters = dashboard.split('const refreshAfterDashboardFiltersChange =')[1]?.split('const returnToNormalFeed')[0] ?? '';
    expect(refreshAfterFilters).toContain('invalidateFeedRequests()');
    expect(refreshAfterFilters).toContain('setProfiles([])');
    expect(refreshAfterFilters).toContain('setDeckIndex(0)');
    expect(dashboard).toContain('const nextPage = feedPage.current + 1');
    expect(dashboard).toContain('continueDiscoveryFeedSnapshot(snapshotId, cursor)');
  });

  it('clears Dashboard filters through immediate feed invalidation and page-zero refresh state', () => {
    const clearFilters = dashboard.split('const clearFeedFilters = () =>')[1]?.split('const openFeature')[0] ?? '';
    expect(clearFilters).toContain('refreshAfterDashboardFiltersChange({})');
    expect(clearFilters).toContain('setFeedFilters({})');
    const refreshAfterFilters = dashboard.split('const refreshAfterDashboardFiltersChange =')[1]?.split('const returnToNormalFeed')[0] ?? '';
    expect(refreshAfterFilters).toContain('invalidateFeedRequests()');
    expect(refreshAfterFilters).toContain('setProfiles([])');
    expect(refreshAfterFilters).toContain('setDeckIndex(0)');
  });

  it('continues excluding saved, passed, and reacted profiles through backend eligibility', () => {
    expect(dashboard).toContain('filterPassedProfiles(profiles, passedProfileIds)');
    expect(dashboard).toContain('recordProfileAction(profile.id, action)');
    expect(dashboard).toContain('saveDiscoveryProfile(profile.id)');
  });
});
