import { describe, expect, it } from 'vitest';
import app from './App.tsx?raw';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import savedProfiles from './Chocolate/app/ChocolateSavedProfilesScreen.tsx?raw';
import profileExperience from './Chocolate/app/ChocolateProfileExperienceScreen.tsx?raw';

describe('Saved Profiles screen wiring', () => {
  it('opens from the active dashboard and returns through app navigation', () => {
    expect(dashboard).toContain("if (feature === 'Saved Profiles') { onOpenSavedProfiles?.(); return; }");
    expect(app).toContain("navigateTo('savedProfiles')");
    expect(app).toContain('<ChocolateSavedProfilesScreen onBack={goBack} onOpenProfile={openDiscover} />');
  });

  it('uses the authenticated SavedProfile API and refreshes the list after removal', () => {
    expect(savedProfiles).toContain('getDiscoverySaved(0, PAGE_SIZE)');
    expect(savedProfiles).toContain('getDiscoverySaved(nextPage, PAGE_SIZE)');
    expect(savedProfiles).toContain('await removeSavedDiscoveryProfile(profile.id)');
    expect(savedProfiles).toContain('await refresh()');
    expect(savedProfiles).toContain('onOpenProfile(profile.id)');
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
});
