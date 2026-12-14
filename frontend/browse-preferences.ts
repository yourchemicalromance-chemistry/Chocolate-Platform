import type { BrowsePreferenceValues } from './auth-api';

export type BrowseAgeBound = 'minAge' | 'maxAge';

export function shouldExpandBrowsePreferences(mode: string): boolean {
  return mode.toLowerCase() === 'browse';
}

export function toggleBrowsePreference(values: string[], value: string): string[] {
  return values.includes(value) ? values.filter(item => item !== value) : [...values, value];
}

export function visibleBrowsePreferenceChips(
  expanded: boolean,
  availableOptions: readonly string[],
  selectedValues: readonly string[],
): Array<{ label: string; selected: boolean }> {
  if (!expanded) return [];
  return availableOptions.map(label => ({ label, selected: selectedValues.includes(label) }));
}

export async function persistBrowsePreferencesAndRefreshIfLatest<T>(
  version: number,
  getLatestVersion: () => number,
  persist: () => Promise<T>,
  refresh: () => Promise<unknown>,
): Promise<boolean> {
  await persist();
  if (version !== getLatestVersion()) return false;
  await refresh();
  return true;
}

export async function resetBrowsePreferenceSelections(
  current: BrowsePreferenceValues,
  persist: (preferences: BrowsePreferenceValues) => Promise<{ preferences: BrowsePreferenceValues }>,
  applyPersisted: (preferences: BrowsePreferenceValues) => void,
): Promise<BrowsePreferenceValues> {
  const reset = { ...current, interests: [], lifestyles: [] };
  const response = await persist(reset);
  const persisted = response?.preferences;
  if (!persisted || !Array.isArray(persisted.interests) || !Array.isArray(persisted.lifestyles)
    || persisted.interests.length > 0 || persisted.lifestyles.length > 0) {
    throw new Error('Browse preference reset was not confirmed. Please try again.');
  }
  applyPersisted(persisted);
  return persisted;
}

export function stepBrowseAgeRange(
  preferences: BrowsePreferenceValues,
  bound: BrowseAgeBound,
  direction: -1 | 1,
): BrowsePreferenceValues {
  const nextAge = Math.max(18, Math.min(100, preferences[bound] + direction));
  if (bound === 'minAge') {
    return { ...preferences, minAge: nextAge, maxAge: Math.max(nextAge, preferences.maxAge) };
  }
  return { ...preferences, minAge: Math.min(preferences.minAge, nextAge), maxAge: nextAge };
}
