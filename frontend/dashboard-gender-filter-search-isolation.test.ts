import app from './App.tsx?raw';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import nearby from './Chocolate/app/NearbyScreen.tsx?raw';
import locationSearch from './Chocolate/app/LocationSearchScreen.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('Dashboard filters isolate feed refreshes without changing Nearby or Location Search', () => {
  it('keeps Nearby Search results available for normal dashboard seeding', () => {
    expect(nearby).toContain("source: 'nearby'");
    expect(app).toContain('onResults={(result) => saveDiscoverySearchResults(result, searchResultsGeneration)}');
    expect(app).toContain('initialDiscoverySearch={dashboardFiltersInvoked ? undefined : pendingDiscoverySearch}');
    expect(dashboard).toContain('uniqueDiscoveryProfiles(initialDiscoverySearch.profiles)');
  });

  it('keeps Location Search results available for normal dashboard seeding', () => {
    expect(locationSearch).toContain("source: 'location-search'");
    expect(app).toContain('onResults={(result) => saveDiscoverySearchResults(result, searchResultsGeneration)} activeSearch={pendingDiscoverySearch}');
    expect(app).toContain('initialDiscoverySearch={dashboardFiltersInvoked ? undefined : pendingDiscoverySearch}');
    expect(dashboard).toContain('uniqueDiscoveryProfiles(initialDiscoverySearch.profiles)');
  });

  it('preserves initial search seeding unless Dashboard filters have been applied', () => {
    expect(app).toContain('initialDiscoverySearch={dashboardFiltersInvoked ? undefined : pendingDiscoverySearch}');
    expect(app).toContain('setPendingDiscoverySearch(result)');
    expect(app).toContain('setDashboardFiltersInvoked(false)');
    expect(dashboard).toContain('if (initialDiscoverySearch !== undefined)');
    expect(dashboard).toContain('uniqueDiscoveryProfiles(initialDiscoverySearch.profiles)');
    expect(dashboard).toContain('setProfiles(profiles.map(convert))');
    expect(app).toContain('onResults={(result) => saveDiscoverySearchResults(result, searchResultsGeneration)}');
    expect(app).toContain('onResults={(result) => saveDiscoverySearchResults(result, searchResultsGeneration)} activeSearch={pendingDiscoverySearch}');
  });

  it('keeps search request invalidation wired to age Apply or Clear', () => {
    const apply = dashboard.split('const applyFeedFilters = () => {')[1]?.split('const clearFeedFilters')[0] ?? '';
    const clear = dashboard.split('const clearFeedFilters = () => {')[1]?.split('const openFeature')[0] ?? '';
    expect(apply).toContain('onDashboardFiltersInvoked?.()');
    expect(clear).toContain('onDashboardFiltersInvoked?.()');
    expect(app).toContain('onDashboardFiltersInvoked={markDashboardFiltersInvoked}');
    const marker = app.split('const markDashboardFiltersInvoked = useCallback')[1]?.split('const loadPrivacySettings')[0] ?? '';
    expect(marker).toContain('setDashboardFiltersInvoked(true)');
    expect(marker).not.toContain('setPendingDiscoverySearch');
  });

  it('starts a fresh snapshot with the newly applied filters and current intent', () => {
    const apply = dashboard.split('const applyFeedFilters = () => {')[1]?.split('const clearFeedFilters')[0] ?? '';
    const refresh = dashboard.split('const refreshFeed = useCallback')[1]?.split('const scheduleBrowsePreferencesUpdate')[0] ?? '';
    expect(apply.indexOf('onDashboardFiltersInvoked?.()')).toBeLessThan(apply.indexOf('setFeedFilters(nextFilters)'));
    expect(apply).toContain('refreshAfterDashboardFiltersChange(nextFilters)');
    expect(dashboard.split('const refreshAfterDashboardFiltersChange =')[1]?.split('const returnToNormalFeed')[0] ?? '').toContain('invalidateFeedRequests()');
    expect(refresh).toContain('filters: DashboardDiscoveryFilters = feedFilters');
    expect(refresh).toContain('intent: DatingIntent | undefined = savedIntentRef.current');
    expect(refresh).toContain('startDiscoveryFeedSnapshot({ mode, intent, pageSize: DISCOVERY_FEED_PAGE_SIZE, filters, action: snapshotAction');
    expect(dashboard).toContain('filters: feedFilters,');
    expect(dashboard).toContain('if (initialDiscoverySearch) return;');
  });

  it('rejects an older Nearby or Location result callback after Dashboard filters are applied', () => {
    expect(app).toContain('requestGeneration: number');
    expect(app).toContain('shouldAcceptDiscoverySearchResults(requestGeneration, discoverySearchGeneration.current)');
    expect(app).toContain('discoverySearchGeneration.current += 1');
    expect(app).toContain('onResults={(result) => saveDiscoverySearchResults(result, searchResultsGeneration)}');
  });

  it('keeps Nearby, Location Search and intent-switch wiring intact', () => {
    expect(app).toContain('onResults={(result) => saveDiscoverySearchResults(result, searchResultsGeneration)}');
    expect(app).toContain('onResults={(result) => saveDiscoverySearchResults(result, searchResultsGeneration)} activeSearch={pendingDiscoverySearch}');
    const intentChange = dashboard.split('const response = await saveDatingIntents([option.id]);')[1]?.split('} catch (error) {')[0] ?? '';
    expect(intentChange).toContain('if (!partnerSearchQueryRef.current.trim() && !initialDiscoverySearch)');
    expect(intentChange).toContain('await refreshFeed(undefined, selectedDiscoveryMode)');
  });

  it('keeps initialDiscoverySearch seeding normal until Dashboard filters are applied', () => {
    expect(app).toContain('const [dashboardFiltersInvoked, setDashboardFiltersInvoked] = useState(false)');
    expect(app).toContain('setDashboardFiltersInvoked(true)');
    expect(app).toContain('initialDiscoverySearch={dashboardFiltersInvoked ? undefined : pendingDiscoverySearch}');
    expect(app).toContain('setDashboardFiltersInvoked(false)');
    expect(dashboard).toContain('if (initialDiscoverySearch !== undefined)');
  });

  it('retains the discovery request version guard for responses from older feeds', () => {
    expect(dashboard).toContain('if (!isCurrentDiscoveryRequest(version, feedVersion.current)) return;');
    expect(dashboard).toContain('invalidateFeedRequests()');
  });

  it('exits partner search and immediately refreshes with the applied filters and current intent', () => {
    const refreshAfterFilters = dashboard.split('const refreshAfterDashboardFiltersChange =')[1]?.split('const returnToNormalFeed')[0] ?? '';
    const apply = dashboard.split('const applyFeedFilters = () => {')[1]?.split('const clearFeedFilters')[0] ?? '';
    expect(refreshAfterFilters).toContain('partnerSearchGeneration.current += 1');
    expect(refreshAfterFilters).toContain('partnerSearchLock.current = false');
    expect(refreshAfterFilters).toContain("partnerSearchQueryRef.current = ''");
    expect(refreshAfterFilters).toContain('setPartnerSearchQuery(\'\')');
    expect(refreshAfterFilters).toContain('invalidateFeedRequests()');
    expect(refreshAfterFilters).toContain("refreshFeed(undefined, selectedDiscoveryMode, filters, savedIntentRef.current, 'refresh')");
    expect(apply).toContain('refreshAfterDashboardFiltersChange(nextFilters)');
  });

  it('exits partner search and refreshes with cleared filters on Clear', () => {
    const clear = dashboard.split('const clearFeedFilters = () => {')[1]?.split('const openFeature')[0] ?? '';
    expect(clear).toContain('setFeedFilters({})');
    expect(clear).toContain('refreshAfterDashboardFiltersChange({})');
  });

  it('invalidates pending partner-search responses and protects newer search state', () => {
    const refresh = dashboard.split('const refreshFeed = useCallback')[1]?.split('const scheduleBrowsePreferencesUpdate')[0] ?? '';
    const filterRefresh = dashboard.split('const refreshAfterDashboardFiltersChange =')[1]?.split('const returnToNormalFeed')[0] ?? '';
    expect(refresh).toContain('partnerSearchGeneration.current');
    expect(refresh).toContain('partnerGeneration !== partnerSearchGeneration.current');
    expect(refresh).toContain('partnerGeneration === partnerSearchGeneration.current');
    expect(filterRefresh).toContain('partnerSearchGeneration.current += 1');
    expect(filterRefresh).toContain('const requestVersion = feedVersion.current;');
  });

  it('keeps ordinary partner search on its existing direct-search path', () => {
    const refresh = dashboard.split('const refreshFeed = useCallback')[1]?.split('const scheduleBrowsePreferencesUpdate')[0] ?? '';
    expect(refresh).toContain('searchDirectDiscoveryUsers(query)');
    expect(refresh).toContain('if (isPartnerSearch && partnerSearchLock.current) return;');
  });
});
