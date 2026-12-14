import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('Find Your Partner search bar', () => {
  const searchBar = dashboard.split('{/* Find your partner */}')[1]?.split('{/* Places */}')[0] ?? '';

  it('does not include the discovery filters control', () => {
    expect(searchBar).toContain('styles.findPartnerSearch');
    expect(searchBar).not.toContain('options-outline');
    expect(searchBar).not.toContain('Discovery filters');
  });

  it('keeps the Dashboard discovery filters accessible outside the search bar', () => {
    expect(dashboard).toContain('accessibilityLabel="Dashboard discovery filters"');
    expect(dashboard).toContain('setFilterVisible(visible => !visible)');
    expect(dashboard).toContain('filterVisible && (');
    expect(dashboard).not.toContain('<Modal visible={filterVisible}');
    expect(dashboard).toContain('MIN AGE');
    expect(dashboard).not.toContain('GENDER IDENTITY');
  });

  it('routes Find Your Partner searches through direct search and not the discovery feed', () => {
    expect(dashboard).toContain('searchDirectDiscoveryUsers(query)');
    expect(dashboard).toContain('const mapped = query ? rows : profilesForDiscoveryMode(rows, mode);');
    expect(dashboard).toContain('if (partnerSearchQuery.trim() || pageLoadLock.current');
    expect(dashboard).toContain('Search by name or phone number...');
  });

  it('shows loading feedback and blocks edits while a direct search is pending', () => {
    expect(searchBar).toContain('ActivityIndicator size="small" color={GOLD}');
    expect(searchBar).toContain('Searching...');
    expect(searchBar).toContain('editable={!partnerSearchLoading}');
    expect(dashboard).toContain('if (isPartnerSearch && partnerSearchLock.current) return;');
    expect(dashboard).toContain('partnerSearchLock.current = true;');
    expect(dashboard).toContain('partnerSearchLock.current = false;');
  });

  it('connects loading and retryable error feedback to the direct-search request lifecycle', () => {
    const refreshFeed = dashboard.split('const refreshFeed = useCallback')[1]?.split('const handlePartnerSearchChange')[0] ?? '';

    expect(refreshFeed).toContain('setPartnerSearchLoading(true)');
    expect(refreshFeed).toContain('await searchDirectDiscoveryUsers(query)');
    expect(refreshFeed).toContain('setPartnerSearchError(true)');
    expect(refreshFeed).toContain('setPartnerSearchLoading(false)');
    expect(searchBar).toContain('Search couldn’t be completed.');
    expect(searchBar).toContain('Try again');
    expect(searchBar).toContain('refreshFeed(partnerSearchQuery.trim())');
  });
});
