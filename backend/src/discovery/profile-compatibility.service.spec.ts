import { describe, expect, it } from 'vitest';
import { ProfileCompatibilityService, type ProfileCompatibilityData } from './profile-compatibility.service.js';

const empty = (): ProfileCompatibilityData => ({
  interests: [], lifestyles: [], values: [], conversationStyles: [], languages: [],
});

describe('ProfileCompatibilityService', () => {
  const service = new ProfileCompatibilityService();

  it('preserves the profile-v1 formula and equal fixed dimension weights', () => {
    const a = empty();
    const b = empty();
    a.interests = [{ value: 'Music' }, { value: 'Travel' }];
    b.interests = [{ value: 'Music' }, { value: 'Travel' }, { value: 'Fitness' }, { value: 'Food' }];
    a.lifestyles = [{ value: 'Active' }]; b.lifestyles = [{ value: 'Active' }];
    a.values = [{ value: 'Kindness' }]; b.values = [{ value: 'Kindness' }];
    a.conversationStyles = [{ value: 'Direct' }]; b.conversationStyles = [{ value: 'Direct' }];
    a.languages = [{ value: 'English' }]; b.languages = [{ value: 'English' }];

    const result = service.calculate(a, b);
    expect(result.compatibilityPercentage).toBe(95);
    expect(result.compatibilityStatus).toBe('available');
    expect(result.evidenceCoveragePercentage).toBe(100);
    expect(result.dimensionCoverage).toEqual({ availableDimensions: 5, totalDimensions: 5, percentage: 100 });
    expect(result.scoreVersion).toBe('profile-v1');
  });

  it('returns all five mutual directional coverage scores without exposing raw values', () => {
    const a = empty();
    const b = empty();
    a.interests = [{ value: 'Music' }, { value: 'Travel' }];
    b.interests = [{ value: 'Music' }, { value: 'Travel' }, { value: 'Fitness' }, { value: 'Food' }];
    a.lifestyles = [{ value: 'Active' }]; b.lifestyles = [{ value: 'Active' }];
    a.values = [{ value: 'Kindness' }, { value: 'Humour' }]; b.values = [{ value: 'Kindness' }];
    a.conversationStyles = [{ value: 'Deep' }, { value: 'Playful' }]; b.conversationStyles = [{ value: 'Deep' }];
    a.languages = [{ value: 'English' }, { value: 'Hindi' }]; b.languages = [{ value: 'English' }];

    const result = service.calculate(a, b);
    expect(result.compatibilityDimensions).toEqual({
      interests: { percentage: 71, status: 'available' },
      lifestyle: { percentage: 100, status: 'available' },
      values: { percentage: 71, status: 'available' },
      conversationStyles: { percentage: 71, status: 'available' },
      languages: { percentage: 71, status: 'available' },
    });
    expect(result.dimensionCoverage).toEqual({ availableDimensions: 5, totalDimensions: 5, percentage: 100 });
    expect(result.compatibilityPercentage).toBe(79);
    expect(JSON.stringify(result)).not.toContain('Music');
  });

  it('returns an actual zero only when comparable sets have no shared information', () => {
    const a = empty();
    const b = empty();
    a.interests = [{ value: 'Music' }];
    b.interests = [{ value: 'Travel' }];

    expect(service.calculate(a, b)).toMatchObject({
      compatibilityPercentage: 0,
      compatibilityStatus: 'available',
      compatibilityDimensions: {
        interests: { percentage: 0, status: 'available' },
      },
      dimensionCoverage: { availableDimensions: 1, totalDimensions: 5, percentage: 20 },
      evidenceCoveragePercentage: 20,
    });
  });

  it('labels missing dimensions explicitly and does not represent no evidence as a zero score', () => {
    const a = empty();
    const b = empty();
    a.interests = [{ value: 'Music' }];

    expect(service.calculate(a, b)).toEqual({
      compatibilityPercentage: null,
      compatibilityStatus: 'insufficient_information',
      compatibilityDimensions: {
        interests: { percentage: null, status: 'insufficient_information' },
        lifestyle: { percentage: null, status: 'insufficient_information' },
        values: { percentage: null, status: 'insufficient_information' },
        conversationStyles: { percentage: null, status: 'insufficient_information' },
        languages: { percentage: null, status: 'insufficient_information' },
      },
      dimensionCoverage: { availableDimensions: 0, totalDimensions: 5, percentage: 0 },
      evidenceCoveragePercentage: 0,
      scoreVersion: 'profile-v1',
    });
  });

  it('does not treat generic Other as comparable language evidence', () => {
    const a = empty();
    const b = empty();
    a.languages = [{ value: 'Other' }];
    b.languages = [{ value: 'Other' }];
    expect(service.calculate(a, b).compatibilityDimensions.languages).toEqual({ percentage: null, status: 'insufficient_information' });
    expect(service.calculate(a, b).compatibilityStatus).toBe('insufficient_information');
  });
});
