import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('dashboard Matches section', () => {
  it('loads real matches and presents loading, empty, error, and refresh states', () => {
    expect(dashboard).toContain('const loadMatches = useCallback(async () =>');
    expect(dashboard).toContain('await getDiscoveryMatches()');
    expect(dashboard).toContain('matchesLoading');
    expect(dashboard).toContain('matchesError');
    expect(dashboard).toContain('Your next mutual connection starts here');
    expect(dashboard).toContain('Like privately saves a profile.');
    expect(dashboard).toContain('reciprocal Chocolate creates a Match.');
    expect(dashboard).not.toContain('When you both Like each other');
    expect(dashboard).toContain('Refresh matches');
  });

  it('shows API profile fields and opens the matched profile by its profile ID', () => {
    expect(dashboard).toContain('<AuthenticatedProfilePhoto uri={match.image} headers={imageHeaders} style={styles.matchDetailPhoto} />');
    expect(dashboard).toContain('{match.name}, {match.age}');
    expect(dashboard).toContain('{match.profession}');
    expect(dashboard).toContain('{match.location}');
    expect(dashboard).toContain('{match.interests}');
    expect(dashboard).toContain('{match.about}');
    expect(dashboard).toContain("void performAction(match, 'VIEW')");
  });

  it('requires confirmation before calling the existing unmatch API', () => {
    expect(dashboard).toContain("Alert.alert('Unmatch?',");
    expect(dashboard).toContain('await unmatchDiscoveryProfile(matchId)');
    expect(dashboard).toContain('onPress={() => confirmUnmatch(match)}');
  });
});
