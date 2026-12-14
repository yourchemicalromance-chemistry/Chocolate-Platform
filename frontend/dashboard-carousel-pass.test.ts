import { describe, expect, it } from 'vitest';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import kismat from './Chocolate/app/ChocolateKismatScreen.tsx?raw';
import profile from './Chocolate/app/ChocolateProfileExperienceScreen.tsx?raw';
import app from './App.tsx?raw';

describe('discovery carousel Pass behavior', () => {
  const momentumHandlerStart = dashboard.indexOf('onMomentumScrollEnd={(event) => {');
  const momentumHandlerEnd = dashboard.indexOf('\n                            }}', momentumHandlerStart);
  const momentumHandler = dashboard.slice(momentumHandlerStart, momentumHandlerEnd);

  it('only navigates to the snapped card and does not send an action request', () => {
    expect(momentumHandlerStart).toBeGreaterThanOrEqual(0);
    expect(momentumHandlerEnd).toBeGreaterThan(momentumHandlerStart);
    expect(momentumHandler).toContain('setDeckIndex(nextIndex)');
    expect(momentumHandler).not.toMatch(/recordProfileAction|performAction|PASS/);
  });

  it('removes Pass controls from Algorithmic, Browse, and KISMAT discovery cards', () => {
    expect(dashboard).not.toContain('Pass on ${profile.name}');
    expect(dashboard).not.toContain("performAction(profile, 'PASS')");
    expect(kismat).not.toContain('ReactionButton label="PASS"');
    expect(kismat).not.toContain("reactToProfile('PASS')");
  });

  it('keeps the confirmed removal action on the full profile page', () => {
    expect(profile).toContain('Remove from Discovery');
    expect(profile).toContain("await recordProfileAction(detail.id, 'PASS')");
    expect(profile).toContain('requestDiscoveryRemovalConfirmation(');
    expect(profile).toContain('onProfileRemovedFromDiscovery?.(detail.id)');
    expect(profile).toContain('Synthetic profiles cannot be removed from discovery. No changes were made.');
  });

  it('filters successful removals and resumes the active snapshot without a local position offset', () => {
    expect(dashboard).toContain('filterPassedProfiles(profiles, passedProfileIds)');
    expect(app).toContain('passedProfileIds={passedDiscoveryProfileIds}');
    expect(app).toContain('setPassedDiscoveryProfileIds(current => current.includes(profileId) ? current : [...current, profileId])');
    expect(dashboard).toContain("action: 'resume'");
    expect(dashboard).toContain('setDeckIndex(0)');
    expect(dashboard).not.toContain('initialDeckIndex');
  });
});
