import { describe, expect, it } from 'vitest';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import kismat from './Chocolate/app/ChocolateKismatScreen.tsx?raw';
import profileExperience from './Chocolate/app/ChocolateProfileExperienceScreen.tsx?raw';
import chocolateIcon from './Chocolate/components/ChocolatePieceIcon.tsx?raw';
import api from './auth-api.ts?raw';

describe('Like and Chocolate profile interaction wiring', () => {
  it('uses Like for a private saved profile and Chocolate as a separate pending action', () => {
    expect(dashboard).toContain("action: 'LIKE' | 'CHOCOLATE' | 'PASS' | 'VIEW'");
    expect(dashboard).toContain("if (action === 'LIKE')");
    expect(dashboard).toContain('setSavedProfiles(current => current.includes(profile.id) ? current : [...current, profile.id])');
    expect(dashboard).toContain("if (action === 'CHOCOLATE')");
    expect(dashboard).toContain('is pending until they respond');
    expect(dashboard).toContain('Would you like to send Chocolate in return?');
    expect(dashboard).toContain("recordProfileAction(profile.id, 'CHOCOLATE')");
    expect(profileExperience).toContain("if (action === 'LIKE')");
    expect(profileExperience).toContain("recordProfileAction(detail.id, action)");
  });

  it('keeps KISMAT on the same Like and Chocolate semantics', () => {
    expect(kismat).toContain("reactToProfile('LIKE')");
    expect(kismat).toContain("reactToProfile('CHOCOLATE')");
    expect(kismat).toContain('is pending until they respond');
  });

  it('uses a code drawn chocolate piece and exposes the new API type and incoming route', () => {
    expect(chocolateIcon).toContain('<Rect');
    expect(chocolateIcon).toContain('<Path');
    expect(api).toContain("'LIKE' | 'CHOCOLATE' | 'PASS' | 'VIEW'");
    expect(api).toContain('/discovery/chocolates/incoming');
  });
});
