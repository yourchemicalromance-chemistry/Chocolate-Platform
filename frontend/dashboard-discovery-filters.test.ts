import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import app from './App.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('Dashboard age filter dropdown', () => {
  const filterPanel = dashboard.split('styles.discoveryFiltersDropdownAnchor')[1]?.split('\n                    </View>\n                </View>')[0] ?? '';

  it('opens below the filter icon, stays within the screen width, and closes without applying on outside or close taps', () => {
    expect(filterPanel).toContain('setFilterVisible(visible => !visible)');
    expect(filterPanel).toContain('setIntentDropdownVisible(false)');
    expect(filterPanel).toContain('setDiscoveryDropdownVisible(false)');
    expect(filterPanel).toContain('discoveryFiltersDropdownWidth');
    expect(filterPanel).toContain('left: DASHBOARD_DISCOVERY_ACTION_WIDTH - discoveryFiltersDropdownWidth');
    expect(filterPanel).toContain('styles.discoveryFiltersDismiss');
    expect(filterPanel).toContain('onPress={() => setFilterVisible(false)}');
    expect(filterPanel).toContain('accessibilityLabel="Close discovery filters"');
    expect(dashboard).not.toContain('<Modal visible={filterVisible}');
    expect(dashboard).toContain('discoveryFiltersDropdownAnchor: { flexShrink: 0, zIndex: 22 }');
    expect(dashboard).toContain('discoveryFiltersDropdown: { maxHeight: Dimensions.get(\'window\').height * 0.72 }');
    expect(dashboard).toContain('discoveryFiltersDismiss: {');
    expect(dashboard).toContain('left: -Dimensions.get(\'window\').width');
    expect(dashboard).toContain('right: -Dimensions.get(\'window\').width');
  });

  it('keeps both age inputs and removes the Dashboard gender identity control', () => {
    expect(filterPanel).toContain('value={filterMinAge} onChangeText={setFilterMinAge} keyboardType="number-pad" maxLength={3}');
    expect(filterPanel).toContain('value={filterMaxAge} onChangeText={setFilterMaxAge} keyboardType="number-pad" maxLength={3}');
    expect(filterPanel).not.toContain('GENDER IDENTITY');
    expect(filterPanel).not.toContain('filterGender');
    expect(dashboard).not.toContain('setFilterGender');
  });

  it('keeps Clear, Apply, and the existing age and preference constraints', () => {
    expect(filterPanel).toContain('onPress={clearFeedFilters}');
    expect(filterPanel).toContain('onPress={applyFeedFilters}');
    expect(filterPanel).toContain('>AGE FILTER</Text>');
    expect(filterPanel).not.toContain('Filters apply within your existing age and meeting preferences.');

    const apply = dashboard.split('const applyFeedFilters = () => {')[1]?.split('const clearFeedFilters')[0] ?? '';
    expect(apply).toContain('minAge < 18 || minAge > 100');
    expect(apply).toContain('maxAge < 18 || maxAge > 100');
    expect(apply).toContain('minAge > maxAge');
    expect(apply).toContain('setFilterVisible(false)');

    const clear = dashboard.split('const clearFeedFilters = () => {')[1]?.split('const openFeature')[0] ?? '';
    expect(clear).toContain("setFilterMinAge('')");
    expect(clear).toContain("setFilterMaxAge('')");
    expect(clear).not.toContain('setFilterGender');
    expect(clear).toContain('setFeedFilters({})');
    expect(clear).toContain('setFilterVisible(false)');
  });

  it('applies only age bounds and clears them without a gender override', () => {
    const apply = dashboard.split('const applyFeedFilters = () => {')[1]?.split('const clearFeedFilters')[0] ?? '';
    expect(apply).not.toContain('genderIdentities');
    expect(apply).not.toContain('genderFilterApplied');
    expect(apply).not.toContain('genderIdentity');
    expect(apply).toContain('...(minAge !== undefined ? { minAge } : {})');
    expect(apply).toContain('...(maxAge !== undefined ? { maxAge } : {})');
    expect(apply).toContain('refreshAfterDashboardFiltersChange(nextFilters)');
    expect(apply).toContain('filterMinAge.trim()');
    expect(apply).toContain('filterMaxAge.trim()');
    expect(dashboard).toContain('startDiscoveryFeedSnapshot({ mode, intent, pageSize: DISCOVERY_FEED_PAGE_SIZE, filters, action: snapshotAction');
    expect(dashboard).toContain('filters: feedFilters,');

    const clear = dashboard.split('const clearFeedFilters = () => {')[1]?.split('const openFeature')[0] ?? '';
    expect(clear).toContain('setFeedFilters({})');
  });

  it('keeps applied dashboard filters in the app while intent screens unmount the dashboard', () => {
    expect(app).toContain('const [dashboardDiscoveryFilters, setDashboardDiscoveryFilters] = useState<DashboardDiscoveryFilters>({})');
    expect(app).toContain('activeDiscoveryFilters={dashboardDiscoveryFilters}');
    expect(app).toContain('onDiscoveryFiltersChange={applyDashboardDiscoveryFilters}');
    expect(app).toContain('loadDashboardDiscoveryFilters(AsyncStorage)');
    expect(app).toContain('if (!dashboardFiltersReady)');
    expect(app).toContain('dashboardFiltersRestoreFailed');
    expect(app).toContain('saveDashboardDiscoveryFilters(AsyncStorage, filters)');
    expect(app).toContain('clearDashboardDiscoveryFilters(AsyncStorage)');
    expect(app).toContain('setDashboardDiscoveryFilters({})');
    expect(dashboard).toContain('const [feedFilters, setFeedFilters] = useState<DashboardDiscoveryFilters>(activeDiscoveryFilters)');
    expect(dashboard).toContain('onDiscoveryFiltersChange?.(nextFilters)');
    expect(dashboard).toContain('onDiscoveryFiltersChange?.({})');
  });

  it('keeps compact age controls and the existing action hierarchy', () => {
    expect(dashboard).toContain('discoveryFiltersContent: { padding: 8, gap: 6 }');
    expect(dashboard).toContain('ageFilterInput: { height: 38');
    expect(dashboard).toContain('filterActionText: { fontSize: 10.5');
    expect(dashboard).toContain('filterClearButton: { minHeight: 36');
    expect(dashboard).toContain('filterApply: { minHeight: 36');
    expect(dashboard).not.toContain('filterGender');
  });
});
