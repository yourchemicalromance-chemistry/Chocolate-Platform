import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('Dashboard discovery refresh control', () => {
  const refresh = dashboard.split('const refreshDiscoveryFeed = async () =>')[1]?.split('const showSocialPanel')[0] ?? '';

  it('refreshes the current mode and intent with a fresh snapshot without writing Browse preferences', () => {
    expect(refresh).toContain("const refreshSnapshot = mode === 'algorithmic' || mode === 'browse'");
    expect(refresh).toContain("refreshSnapshot ? undefined : partnerSearchQuery.trim() || undefined");
    expect(refresh).toContain("if (refreshSnapshot && partnerSearchQuery.trim()) setPartnerSearchQuery('')");
    expect(refresh).toContain('invalidateFeedRequests()');
    expect(refresh).toContain('selectedDiscoveryMode');
    expect(refresh).toContain('feedFilters');
    expect(refresh).toContain('savedIntentRef.current');
    expect(refresh).toContain("'refresh'");
    expect(refresh).not.toContain('saveBrowsePreferences');
    expect(refresh).not.toContain('saveDatingIntents');
    expect(refresh).not.toContain('saveDiscoveryModes');
    expect(refresh).toContain('setDiscoveryRefreshError');
    expect(refresh).toContain('setIsLoadingProfiles(false)');
    expect(refresh).toContain('setIsDiscoveryRefreshing(false)');
    expect(dashboard).toContain('accessibilityLabel="Refresh discovery"');
    expect(dashboard).toContain('accessibilityLabel="Retry discovery refresh"');
    expect(dashboard).toContain('onPress={() => { void refreshDiscoveryFeed(); }}');
  });

  it('persists an intent before updating the UI, invalidates the feed, resets paging and fetches page zero', () => {
    const selector = dashboard.split('{SEARCH_INTENT_OPTIONS.map((option) => {')[1]?.split('{DISCOVERY_MODE_OPTIONS.map((option) => {')[0] ?? '';
    expect(selector).toContain('await saveDatingIntents([option.id])');
    expect(selector).toContain('if (!response.intents.includes(option.id)) throw new Error');
    expect(selector).toContain('savedIntentRef.current = option.id');
    expect(selector).toContain('invalidateFeedRequests()');
    expect(selector).toContain('await refreshFeed(undefined, selectedDiscoveryMode)');
    expect(selector.indexOf('await saveDatingIntents([option.id])')).toBeLessThan(selector.indexOf('savedIntentRef.current = option.id'));
    expect(selector.indexOf('savedIntentRef.current = option.id')).toBeLessThan(selector.indexOf('invalidateFeedRequests()'));
  });

  it('loads saved intent deterministically and persists a default before resuming the initial feed snapshot', () => {
    const initialLoad = dashboard.split('const [modes, savedIntents]')[1]?.split('}).catch(error => { if (active) Alert.alert')[0] ?? '';
    expect(initialLoad).toContain('if (!savedIntents) throw new Error');
    expect(initialLoad).toContain('resolveSavedDashboardIntent(savedIntents.intents, preferredIntent)');
    expect(initialLoad).toContain('await saveDatingIntents([savedIntent])');
    expect(initialLoad.indexOf('savedIntentRef.current = savedIntent')).toBeLessThan(initialLoad.indexOf('startDiscoveryFeedSnapshot({'));
    expect(initialLoad).toContain("action: 'resume'");
    expect(initialLoad).toContain('feed.nextCursor');
  });

  it('invalidates stale requests and replaces the old feed instead of appending', () => {
    expect(refresh).toContain('invalidateFeedRequests()');
    expect(dashboard).toContain('feedVersion.current += 1;');
    expect(dashboard).toContain('pageLoadLock.current = false;');
    expect(dashboard).toContain('feedPage.current = 0;');
    expect(refresh).toContain('setProfiles([])');
    expect(refresh).toContain('refreshFeed(');
    expect(refresh).not.toContain('appendUniqueDiscoveryProfiles');
  });

  it('shows loading feedback, prevents duplicate taps, and exposes a retry on failure', () => {
    expect(dashboard).toContain('accessibilityLabel="Refresh discovery"');
    expect(dashboard).toContain('<ActivityIndicator size="small" color={GOLD} />');
    expect(refresh).toContain('if (modeChangeLock.current || isLoadingProfiles || isDiscoveryRefreshing) return;');
    expect(refresh).toContain('setIsLoadingProfiles(false)');
    expect(dashboard).toContain('accessibilityLabel="Retry discovery refresh"');
    expect(refresh).toContain('setDiscoveryRefreshError(error instanceof Error ? error.message :');
  });
});
