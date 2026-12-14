import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import modes from './discovery-mode.ts?raw';
import { describe, expect, it } from 'vitest';

describe('Dashboard discovery control labels', () => {
  it('keeps the longest intent and mode labels at a fixed readable size', () => {
    const selectorRow = dashboard.split('<View style={styles.contextPillsRow}>')[1]?.split('{discoveryRefreshError ? (')[0] ?? '';
    expect(dashboard).toContain("title: 'Serious Relationship'");
    expect(modes).toContain("title: 'Algorithmic'");
    expect(dashboard).toContain('numberOfLines={2} style={styles.contextText}');
    expect(dashboard).toContain('contextText: { flex: 1, minWidth: 0, fontSize: 11.5 }');
    expect(dashboard).toContain('contextPillsRow: { width: \'100%\', flexDirection: \'row\'');
    expect(dashboard).toContain('getDashboardDiscoveryPillWidth(windowWidth)');
    expect(selectorRow).toContain('style={styles.dashboardDiscoveryFiltersButton}');
    expect(dashboard).not.toContain('contextActionsRow');
    expect(selectorRow).not.toContain('styles.discoveryRefreshButton');
    expect(dashboard).not.toContain('contextPillsRowStacked');
  });
});
