import { describe, expect, it } from 'vitest';
import app from './App.tsx?raw';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import kismat from './Chocolate/app/ChocolateKismatScreen.tsx?raw';

describe('dedicated KISMAT discovery screen', () => {
  it('routes the Dashboard entry points to the dedicated screen', () => {
    expect(app).toContain("| 'kismat'");
    expect(app).toContain('<ChocolateKismatScreen onBack={goBack} previousMode={kismatPreviousMode} filters={kismatDiscoveryFilters} />');
    expect(dashboard).toContain("onOpenKismat?.(modeId(selectedDiscoveryMode)");
    expect(dashboard).toContain("DISCOVERY_MODE_CHOICES.filter(option => option.id !== 'kismat')");
    expect(dashboard).not.toContain("if (option.id === 'kismat')");
    expect(dashboard).toContain("{ title: 'KISMAT', icon: 'sparkles-outline' }");
    expect(dashboard).toContain("onPress={() => openFeature(chip.title)}");
    expect(dashboard).toContain("if (feature === 'Kismat' || feature === 'KISMAT' || feature === 'Kismat Connect')");
    expect(app).toContain("if (option === 'Kismat')");
  });

  it('does not request a profile on screen open and binds fetching to explicit reveal', () => {
    const beforeRevealHandler = kismat.split('const reveal = () =>')[0] ?? '';
    const revealHandler = kismat.split('const reveal = () =>')[1]?.split('const reactToProfile')[0] ?? '';

    expect(beforeRevealHandler).not.toContain('requestKismatProfile(');
    expect(revealHandler).toContain('runSingleFlight(revealLock');
    expect(revealHandler).toContain('requestKismatProfile(previousMode');
    expect(kismat).toContain('label="REVEAL MY KISMAT" onPress={reveal}');
    expect(kismat).toContain('setProfile(selected)');
  });

  it('uses existing reactions, returns to landing after success, and provides empty and retry states', () => {
    expect(kismat).toContain('recordProfileAction(profile.id, action, filters.genderIdentities, filters.genderFilterApplied)');
    expect(kismat).toContain("reactToProfile('LIKE')");
    expect(kismat).toContain("reactToProfile('CHOCOLATE')");
    expect(kismat).not.toContain("reactToProfile('PASS')");
    expect(kismat).toContain("setState('landing')");
    expect(kismat).toContain('Your next connection hasn’t appeared yet.');
    expect(kismat).toContain('label="TRY AGAIN" onPress={reveal}');
  });

  it('keeps the dedicated KISMAT flow separate and normalizes a legacy KISMAT feed preference', () => {
    expect(dashboard).toContain("preferredMode === 'kismat' ? 'algorithmic' : preferredMode");
    expect(dashboard).toContain("{ label: 'Kismat', icon: 'sparkles-outline' }");
    expect(dashboard).toContain("if (feature === 'Kismat' || feature === 'KISMAT' || feature === 'Kismat Connect')");
    expect(dashboard).toContain('getDiscoveryFeed(mode, undefined, 0, DISCOVERY_FEED_PAGE_SIZE, filters, intent)');
    expect(app).toContain('onDiscoveryModeChange={setActiveDiscoveryMode}');
  });
});
