import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import app from './App.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('Dashboard social drawer', () => {
  const drawer = dashboard.split('<Modal visible={notificationVisible}')[1]?.split('</Modal>')[0] ?? '';

  it('slides in from the right over a dimmed, still-visible dashboard', () => {
    expect(drawer).toContain('animationType="none"');
    expect(drawer).toContain('socialDrawerBackdropOpacity');
    expect(drawer).toContain('socialDrawerTranslateX');
    expect(dashboard).toContain("socialDrawerModalRoot: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end'");
    expect(dashboard).toContain('getNotificationDrawerWidth(windowWidth)');
  });

  it('closes from the close control, backdrop, Android back, and a right swipe', () => {
    expect(drawer).toContain('onRequestClose={closeSocialDrawer}');
    expect(drawer).toContain('onPress={closeSocialDrawer}');
    expect(dashboard).toContain('PanResponder.create');
    expect(dashboard).toContain('gesture.dx > notificationDrawerWidth * 0.24');
  });

  it('retains the existing tabs, API calls, and loading and error branches', () => {
    expect(drawer).toContain("(['chocolates', 'matches', 'savedProfiles'] as const)");
    expect(dashboard).toContain('getIncomingDiscoveryChocolates()');
    expect(dashboard).toContain('getDiscoveryNotifications()');
    expect(dashboard).toContain('getDiscoverySaved(0, SAVED_PROFILES_PAGE_SIZE)');
    expect(drawer).toContain('socialBusy ?');
    expect(drawer).toContain('socialError ?');
    expect(drawer).toContain('You&apos;re all caught up');
  });

  it('shows exactly three pills in every panel and keeps Notifications available from the bell', () => {
    const socialTabs = drawer.split('<View style={styles.socialTabs}>')[1]?.split('</View>')[0] ?? '';
    expect(socialTabs).toContain("(['chocolates', 'matches', 'savedProfiles'] as const).map(panel =>");
    expect(socialTabs).not.toContain('notifications');
    expect(socialTabs).toContain('onPress={() => void showSocialPanel(panel)}');
    expect(socialTabs).toContain('socialPanel === panel && styles.socialTabActive');
    expect(socialTabs).toContain("panel === 'chocolates' ? 'CHOCOLATE' : panel === 'matches' ? 'MATCHES' : 'SAVED PROFILES'");
    expect(drawer).toContain(": 'Notifications'}</Text>");
    expect(dashboard).toContain('accessibilityLabel="Notifications" onPress={() => void showSocialPanel(\'notifications\')}');
    expect(dashboard).toContain('{notificationRows.some(item => !item.read) && <View style={styles.notificationDot} />}');
    expect(dashboard).toContain('notificationDot: {');
    expect(drawer).toContain('!item.read && <View style={styles.socialUnreadDot} />');
  });

  it('lists only saved profiles with refresh, empty state, load more, and unsave', () => {
    expect(drawer).toContain("socialPanel === 'savedProfiles'");
    expect(drawer).toContain('savedSocialProfiles.map(profile =>');
    expect(drawer).toContain('getDiscoveryPhotoUrl(profile.image)');
    expect(drawer).toContain("showSocialPanel('savedProfiles')");
    expect(drawer).toContain('loadMoreSavedSocialProfiles()');
    expect(drawer).toContain('unsaveSocialProfile(profile)');
    expect(drawer).toContain('Profiles you save with Save Profile will appear here.');
    expect(dashboard).toContain('await removeSavedDiscoveryProfile(profile.id)');
    expect(dashboard).toContain('setSavedSocialProfiles(current => current.filter(row => row.id !== profile.id))');
  });

  it('opens saved profiles in the full profile route and reopens the list after Back', () => {
    expect(drawer).toContain('onOpenSavedProfile?.(profile.id, profile.cardMarker === \'Ⓢ\')');
    expect(app).toContain("setResumeSocialPanel('savedProfiles')");
    expect(app).toContain('openDiscover(profileId, isSyntheticTarget)');
    expect(app).toContain('mode="other"');
    expect(app).toContain('targetId={selectedProfileId ?? undefined}');
    expect(app).toContain('resumeSocialPanel={resumeSocialPanel}');
    expect(dashboard).toContain('void showSocialPanel(resumeSocialPanel)');
    expect(dashboard).toContain('savedSocialScrollRef.current?.scrollTo({ y: savedProfilesScrollPosition, animated: false })');
    expect(dashboard).toContain('onMomentumScrollEnd={event => onSavedProfilesScrollPositionChange?.(event.nativeEvent.contentOffset.y)}');
    expect(app).toContain('savedProfilesScrollPosition={savedProfilesScrollPosition}');
  });
});
