import app from './App.tsx?raw';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import privacyScreen from './Chocolate/app/PrivacyLockScreen.tsx?raw';
import privacyApi from './auth-api.ts?raw';
import { describe, expect, it } from 'vitest';

describe('Privacy Control wiring', () => {
  it('keeps privacy controls reachable from the Dashboard card and hamburger menu', () => {
    const header = dashboard.split('{/* Header */}')[1]?.split('style={styles.bottomAmbientFade}')[0] ?? '';
    const floatingControl = dashboard.split('{/* Privacy controls */}')[1]?.split('{/* Premium */}')[0] ?? '';
    const drawerItems = dashboard.split('const drawerItems = [')[1]?.split('] as const')[0] ?? '';
    const privacyNavigation = app.split('const openPrivacySettings = useCallback(() => {')[1]?.split('}, [loadPrivacySettings, navigateTo]);')[0] ?? '';
    const privacyRoute = app.split("if (screen === 'privacyLock') {")[1]?.split("if (screen === 'videoReviews')")[0] ?? '';

    expect(header).toContain('accessibilityLabel="Open navigation menu"');
    expect(header).toContain('accessibilityLabel="Reset discovery to Casual Dating and Algorithmic"');
    expect(header).toContain('accessibilityLabel="Notifications"');
    expect(header).not.toContain('Privacy settings');
    expect(header).not.toContain('shield-checkmark-outline');

    expect(floatingControl).toContain('accessibilityLabel="Open Privacy Controls"');
    expect(floatingControl).toContain('onPress={() => onOpenPrivacyLock?.()}');
    expect(floatingControl).toContain('shield-checkmark-outline');
    expect(drawerItems).toContain("{ label: 'Privacy Controls', icon: 'shield-checkmark-outline' }");
    expect(dashboard).toContain("if (feature === 'Privacy Controls') { onOpenPrivacyLock?.(); return; }");

    expect(app).toContain('onOpenPrivacyLock={openPrivacySettings}');
    expect(privacyNavigation).toContain("navigateTo('privacyLock')");
    expect(privacyRoute).toContain('<PrivacyLockScreen');
    expect(privacyRoute).toContain('onBack={goBack}');
  });

  it('loads persisted settings and only commits them after a successful save', () => {
    expect(app).toContain('const openPrivacySettings = useCallback(() => {');
    expect(app).toContain('onOpenPrivacyLock={openPrivacySettings}');
    expect(app).toContain('getDiscoveryPrivacy()');
    expect(app).toContain('updateDiscoveryPrivacy(');
    expect(privacyScreen).toContain('loading?: boolean');
    expect(privacyScreen).toContain('loadError?: string');
    expect(privacyScreen).toContain('onSettingsChange(savedSettings)');
    expect(privacyScreen).toContain('setDraft(settings)');
    expect(privacyApi).toContain("'/discovery/privacy'");
  });

  it('requires consent before reading and sending contact details', () => {
    expect(privacyScreen).toContain('Use contacts for Contact Lock?');
    expect(privacyScreen).toContain('No contacts were read or sent.');
    expect(privacyScreen.indexOf('await askContactConsent()')).toBeLessThan(privacyScreen.indexOf('Contacts.requestPermissionsAsync()'));
    expect(privacyScreen).toContain('extra.contacts = [...new Set(values)]');
  });

  it('supports geocoded zones with per-zone radii capped at 25 km', () => {
    expect(privacyScreen).toContain('Location.geocodeAsync(query)');
    expect(privacyScreen).toContain('Location.reverseGeocodeAsync(point)');
    expect(privacyScreen).toContain('Search locality');
    expect(privacyScreen).toContain('removeZoneDraft(index)');
    expect(privacyScreen).toContain('>Remove</Text>');
    expect(privacyScreen).toContain('Math.min(25, value + 1)');
    expect(privacyScreen).toContain('zone.radiusKm > 25');
    expect(privacyScreen).toContain('areaExclusionZones');
    expect(privacyScreen).toContain('existing 3 km neighbourhood boundary');
    expect(privacyScreen).toContain('Changes take effect after saving.');
  });

  it('keeps all four privacy controls on the existing screen', () => {
    expect(privacyScreen).toContain('title="Contact Lock"');
    expect(privacyScreen).toContain('title="Area Exclusion"');
    expect(privacyScreen).toContain('title="Neighbourhood Lock"');
    expect(privacyScreen).toContain('title="Undiscoverable Mode"');
    expect(app).toContain('<PrivacyLockScreen');
    expect(app).toContain('onBack={goBack}');
  });
});
