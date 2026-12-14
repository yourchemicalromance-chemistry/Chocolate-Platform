import { describe, expect, it } from 'vitest';
import app from './App.tsx?raw';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import savedProfiles from './Chocolate/app/ChocolateSavedProfilesScreen.tsx?raw';
import profileExperience from './Chocolate/app/ChocolateProfileExperienceScreen.tsx?raw';
import authenticatedPhoto from './components/AuthenticatedProfilePhoto.tsx?raw';

describe('Saved Profiles screen wiring', () => {
  it('opens from the active dashboard and returns through app navigation', () => {
    expect(dashboard).toContain("if (feature === 'Saved Profiles') { onOpenSavedProfiles?.(); return; }");
    expect(app).toContain("navigateTo('savedProfiles')");
    expect(app).toContain('onOpenProfile={(profileId, isSyntheticTarget) => openDiscover(profileId, isSyntheticTarget)}');
  });

  it('uses the authenticated SavedProfile API and refreshes the list after removal', () => {
    expect(savedProfiles).toContain('getDiscoverySaved(0, PAGE_SIZE)');
    expect(savedProfiles).toContain('getDiscoverySaved(nextPage, PAGE_SIZE)');
    expect(savedProfiles).toContain('await removeSavedDiscoveryProfile(profile.id)');
    expect(savedProfiles).toContain('await refresh()');
    expect(savedProfiles).toContain("onOpenProfile(profile.id, profile.cardMarker === 'Ⓢ')");
    expect(profileExperience).toContain('await removeSavedDiscoveryProfile(detail.id)');
  });

  it('renders loading, empty, retry, pagination and private-save states without requesting contact details', () => {
    expect(savedProfiles).toContain('Loading your saved profiles');
    expect(savedProfiles).toContain('Like privately saves a profile here');
    expect(savedProfiles).toContain('TRY AGAIN');
    expect(savedProfiles).toContain('LOAD MORE');
    expect(savedProfiles).toContain('Only you can see the profiles you save.');
    expect(savedProfiles).not.toMatch(/mobileNumber|phoneNumber|email/);
  });

  it('keeps the saved drawer photo, profile text and actions in separate aligned columns', () => {
    expect(dashboard).toContain('<View style={styles.savedSocialPhotoFrame}>');
    expect(dashboard).toContain('<View style={styles.savedSocialProfileInfo}>');
    expect(dashboard).toContain('style={styles.savedSocialChevron}');
    expect(dashboard).toContain('style={styles.savedSocialUnsaveButton}');
    expect(dashboard).toContain('numberOfLines={1} style={styles.savedSocialProfileName}>{profile.name}, {profile.age}');
    expect(dashboard).toContain('numberOfLines={1} style={styles.savedSocialProfileDetail}>{profile.location}</Text>');
    expect(dashboard).toContain('numberOfLines={1} style={styles.savedSocialProfileDetail}>{profile.interests}</Text>');
    expect(dashboard).toContain("savedSocialPhotoFrame: { width: 48, height: 48, flexShrink: 0, borderRadius: radii.pill, overflow: 'hidden' }");
    expect(dashboard).toContain("savedSocialProfileOpen: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }");
    expect(dashboard).toContain('savedSocialProfileInfo: { flex: 1, minWidth: 0, gap: 3 }');
    expect(authenticatedPhoto).toContain('resizeMode="cover"');
  });
});
