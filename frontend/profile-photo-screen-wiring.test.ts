import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import profileDetail from './Chocolate/app/ChocolateProfileExperienceScreen.tsx?raw';
import profileCreation from './Chocolate/app/ChocolateProfileBasicsScreen2.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('profile-photo screen integration', () => {
  it('uses one authenticated loader for discovery and matched profile cards', () => {
    expect(dashboard).toContain("import { AuthenticatedProfilePhoto } from '../../components/AuthenticatedProfilePhoto'");
    expect(dashboard).toContain('<AuthenticatedProfilePhoto uri={profile.image} headers={imageHeaders}');
    expect(dashboard).toContain('<AuthenticatedProfilePhoto uri={profile.image} headers={imageHeaders} style={styles.matchPhoto}');
    expect(dashboard).toContain('await resetSyntheticDiscoveryImpressions()');
  });

  it('uses the same loader for full profile gallery and owner photo rail', () => {
    expect(profileDetail).toContain("import { AuthenticatedProfilePhoto } from '../../components/AuthenticatedProfilePhoto'");
    expect(profileDetail).toContain('<AuthenticatedProfilePhoto uri={activePhoto.uri} headers={headers}');
    expect(profileDetail).toContain('<AuthenticatedProfilePhoto uri={photo.uri} headers={headers}');
  });

  it('uses the same loader for profile creation photo previews', () => {
    expect(profileCreation).toContain("import { AuthenticatedProfilePhoto } from '../../components/AuthenticatedProfilePhoto'");
    expect(profileCreation).toContain('<AuthenticatedProfilePhoto uri={photo.uri} headers={photoHeaders}');
  });
});
