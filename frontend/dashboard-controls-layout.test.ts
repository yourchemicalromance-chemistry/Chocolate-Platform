import { describe, expect, it } from 'vitest';
import { DASHBOARD_DISCOVERY_ACTION_WIDTH, DASHBOARD_DISCOVERY_CONTROL_GAP, DASHBOARD_DISCOVERY_CONTENT_INSET, DASHBOARD_DISCOVERY_DROPDOWN_MIN_WIDTH, getDashboardDiscoveryControlsLayout, getDashboardDiscoveryDropdownLayout, getDashboardDiscoveryPillWidth, getNotificationDrawerWidth } from './dashboard-controls-layout';

describe('Dashboard responsive controls and drawer sizing', () => {
  it.each([320, 360, 390, 510, 768])('keeps two equal selector pills inline at %s px', (width) => {
    const pillWidth = getDashboardDiscoveryPillWidth(width);
    const expectedContentWidth = width - DASHBOARD_DISCOVERY_CONTENT_INSET;

    expect(getDashboardDiscoveryControlsLayout(width)).toBe('inline');
    expect(pillWidth).toBe((expectedContentWidth - DASHBOARD_DISCOVERY_ACTION_WIDTH - DASHBOARD_DISCOVERY_CONTROL_GAP * 2) / 2);
    expect(pillWidth * 2 + DASHBOARD_DISCOVERY_ACTION_WIDTH + DASHBOARD_DISCOVERY_CONTROL_GAP * 2).toBe(expectedContentWidth);
  });

  it.each([320, 360, 390, 412])('keeps the expanded discovery dropdown inside the mobile safe width at %s px', (screenWidth) => {
    const pillWidth = getDashboardDiscoveryPillWidth(screenWidth);
    const dropdown = getDashboardDiscoveryDropdownLayout(screenWidth);
    const intentDropdownWidth = Math.max(pillWidth, DASHBOARD_DISCOVERY_DROPDOWN_MIN_WIDTH);
    const anchorLeft = DASHBOARD_DISCOVERY_CONTENT_INSET / 2 + pillWidth + DASHBOARD_DISCOVERY_CONTROL_GAP;
    const dropdownLeft = anchorLeft + dropdown.left;
    const safeInset = DASHBOARD_DISCOVERY_CONTENT_INSET / 2;

    expect(dropdown.width).toBe(Math.min(
      intentDropdownWidth,
      screenWidth - DASHBOARD_DISCOVERY_CONTENT_INSET,
    ));
    expect(dropdown.width).toBeLessThanOrEqual(intentDropdownWidth);
    expect(dropdownLeft).toBeGreaterThanOrEqual(safeInset);
    expect(dropdownLeft + dropdown.width).toBeLessThanOrEqual(screenWidth - safeInset);
  });

  it('keeps the notification drawer responsive and leaves the dashboard visible', () => {
    expect(getNotificationDrawerWidth(320)).toBe(275);
    expect(getNotificationDrawerWidth(320)).toBeLessThan(320);
    expect(getNotificationDrawerWidth(900)).toBe(440);
  });
});
