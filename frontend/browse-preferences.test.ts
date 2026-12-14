import { describe, expect, it, vi } from 'vitest';
import { persistBrowsePreferencesAndRefreshIfLatest, resetBrowsePreferenceSelections, shouldExpandBrowsePreferences, stepBrowseAgeRange, toggleBrowsePreference, visibleBrowsePreferenceChips } from './browse-preferences';
import { INTERESTS, LIFESTYLES } from './Chocolate/profile-preference-options';

const initial = { minAge: 25, maxAge: 35, interests: ['Travel'], lifestyles: ['Active'] };

describe('Browse preferences controls', () => {
  it('expands only for Browse mode', () => {
    expect(shouldExpandBrowsePreferences('Browse')).toBe(true);
    expect(shouldExpandBrowsePreferences('Algorithmic')).toBe(false);
    expect(shouldExpandBrowsePreferences('KISMAT')).toBe(false);
  });

  it('steps age bounds without allowing invalid age ranges', () => {
    expect(stepBrowseAgeRange(initial, 'minAge', 1)).toMatchObject({ minAge: 26, maxAge: 35 });
    expect(stepBrowseAgeRange(initial, 'maxAge', -1)).toMatchObject({ minAge: 25, maxAge: 34 });
    expect(stepBrowseAgeRange({ ...initial, minAge: 35 }, 'minAge', 1)).toMatchObject({ minAge: 36, maxAge: 36 });
    expect(stepBrowseAgeRange({ ...initial, maxAge: 25 }, 'maxAge', -1)).toMatchObject({ minAge: 24, maxAge: 24 });
    expect(stepBrowseAgeRange({ ...initial, minAge: 18 }, 'minAge', -1).minAge).toBe(18);
    expect(stepBrowseAgeRange({ ...initial, maxAge: 100 }, 'maxAge', 1).maxAge).toBe(100);
  });

  it('adds and removes multiple interests or lifestyle values', () => {
    expect(toggleBrowsePreference(['Travel'], 'Music')).toEqual(['Travel', 'Music']);
    expect(toggleBrowsePreference(['Travel', 'Music'], 'Travel')).toEqual(['Music']);
  });

  it('renders every Profile Creation interest and lifestyle label only while its section is expanded', () => {
    const interestLabels = INTERESTS.map(option => option.label);
    const lifestyleLabels = LIFESTYLES.map(option => option.label);

    expect(visibleBrowsePreferenceChips(false, interestLabels, [])).toEqual([]);
    expect(visibleBrowsePreferenceChips(false, lifestyleLabels, [])).toEqual([]);
    expect(visibleBrowsePreferenceChips(true, interestLabels, []).map(option => option.label)).toEqual(interestLabels);
    expect(visibleBrowsePreferenceChips(true, lifestyleLabels, []).map(option => option.label)).toEqual(lifestyleLabels);
  });

  it('keeps independent multi-selections when sections collapse and reopen', () => {
    const interestLabels = INTERESTS.map(option => option.label);
    const lifestyleLabels = LIFESTYLES.map(option => option.label);
    const interests = toggleBrowsePreference(toggleBrowsePreference([], 'Music'), 'Travel');
    const lifestyles = toggleBrowsePreference(toggleBrowsePreference([], 'Active'), 'Social');

    expect(visibleBrowsePreferenceChips(false, interestLabels, interests)).toEqual([]);
    expect(visibleBrowsePreferenceChips(false, lifestyleLabels, lifestyles)).toEqual([]);
    expect(visibleBrowsePreferenceChips(true, interestLabels, interests).filter(option => option.selected).map(option => option.label)).toEqual(['Music', 'Travel']);
    expect(visibleBrowsePreferenceChips(true, lifestyleLabels, lifestyles).filter(option => option.selected).map(option => option.label)).toEqual(['Active', 'Social']);
  });

  it('persists empty Browse selections before applying neutral selected states while retaining age bounds', async () => {
    let local = { ...initial };
    const persist = vi.fn(async (preferences: typeof initial) => ({ preferences }));
    await resetBrowsePreferenceSelections(initial, persist, preferences => { local = preferences; });

    expect(persist).toHaveBeenCalledWith({ minAge: 25, maxAge: 35, interests: [], lifestyles: [] });
    expect(local).toEqual({ minAge: 25, maxAge: 35, interests: [], lifestyles: [] });
    expect(visibleBrowsePreferenceChips(true, ['Travel', 'Music'], local.interests).every(option => !option.selected)).toBe(true);
    expect(visibleBrowsePreferenceChips(true, ['Active', 'Social'], local.lifestyles).every(option => !option.selected)).toBe(true);
  });

  it('does not clear local Browse selections when the reset request fails or is not confirmed', async () => {
    let local = { ...initial };
    const apply = (preferences: typeof initial) => { local = preferences; };
    await expect(resetBrowsePreferenceSelections(initial, async () => { throw new Error('offline'); }, apply)).rejects.toThrow('offline');
    await expect(resetBrowsePreferenceSelections(initial, async () => ({ preferences: initial }), apply)).rejects.toThrow('reset was not confirmed');
    expect(local).toEqual(initial);
  });

  it('does not refresh with an older preference after a newer selection is made', async () => {
    let latestVersion = 1;
    let finishOldSave!: () => void;
    const oldSave = new Promise<void>(resolve => { finishOldSave = resolve; });
    const oldRefresh = vi.fn(async () => undefined);
    const newerRefresh = vi.fn(async () => undefined);
    const oldUpdate = persistBrowsePreferencesAndRefreshIfLatest(1, () => latestVersion, () => oldSave, oldRefresh);
    latestVersion = 2;
    finishOldSave();

    await expect(oldUpdate).resolves.toBe(false);
    await expect(persistBrowsePreferencesAndRefreshIfLatest(2, () => latestVersion, async () => undefined, newerRefresh)).resolves.toBe(true);
    expect(oldRefresh).not.toHaveBeenCalled();
    expect(newerRefresh).toHaveBeenCalledOnce();
  });
});
