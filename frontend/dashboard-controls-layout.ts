export const DASHBOARD_DISCOVERY_CONTENT_INSET = 32;
export const DASHBOARD_DISCOVERY_CONTROL_GAP = 6;
export const DASHBOARD_DISCOVERY_ACTION_WIDTH = 34;
export const DASHBOARD_DISCOVERY_DROPDOWN_MIN_WIDTH = 190;
export const NOTIFICATION_DRAWER_MAX_WIDTH = 440;
export const NOTIFICATION_DRAWER_WIDTH_RATIO = 0.86;

export type DashboardDiscoveryControlsLayout = 'inline';

export function getDashboardDiscoveryControlsLayout(_windowWidth: number): DashboardDiscoveryControlsLayout {
  return 'inline';
}

export function getDashboardDiscoveryPillWidth(windowWidth: number): number {
  const availableWidth = Math.max(0, windowWidth - DASHBOARD_DISCOVERY_CONTENT_INSET);
  const reservedWidth = DASHBOARD_DISCOVERY_ACTION_WIDTH + DASHBOARD_DISCOVERY_CONTROL_GAP * 2;
  return Math.max(0, availableWidth - reservedWidth) / 2;
}

export function getDashboardDiscoveryDropdownLayout(windowWidth: number): { width: number; left: number } {
  const pillWidth = getDashboardDiscoveryPillWidth(windowWidth);
  const safeWidth = Math.max(0, windowWidth - DASHBOARD_DISCOVERY_CONTENT_INSET);
  const width = Math.min(Math.max(pillWidth, DASHBOARD_DISCOVERY_DROPDOWN_MIN_WIDTH), safeWidth);
  const left = Math.min(
    0,
    windowWidth
      - DASHBOARD_DISCOVERY_CONTENT_INSET
      - pillWidth
      - DASHBOARD_DISCOVERY_CONTROL_GAP
      - width,
  );

  return { width, left };
}

export function getNotificationDrawerWidth(windowWidth: number): number {
  return Math.min(Math.round(windowWidth * NOTIFICATION_DRAWER_WIDTH_RATIO), NOTIFICATION_DRAWER_MAX_WIDTH);
}
