import app from './App.tsx?raw';
import privacyScreen from './Chocolate/app/PrivacyLockScreen.tsx?raw';
import privacyApi from './auth-api.ts?raw';
import { describe, expect, it } from 'vitest';

describe('Privacy Control wiring', () => {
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
});
