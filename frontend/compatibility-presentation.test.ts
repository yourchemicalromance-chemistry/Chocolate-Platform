import { describe, expect, it } from 'vitest';
import { COMPATIBILITY_DIMENSIONS, getCompatibilitySummary, getDimensionPresentation } from './compatibility-presentation';

describe('compatibility presentation', () => {
  it('shows a real zero score when at least one dimension is comparable', () => {
    expect(getCompatibilitySummary({
      compatibilityPercentage: 0,
      compatibilityStatus: 'available',
      evidenceCoveragePercentage: 20,
      dimensionCoverage: { availableDimensions: 1, totalDimensions: 5, percentage: 20 },
    })).toEqual({
      available: true,
      percentage: 0,
      availableDimensions: 1,
      coverageLabel: 'Based on 1 of 5 profile dimensions',
    });
  });

  it('shows limited information instead of presenting a missing score as zero', () => {
    expect(getCompatibilitySummary({
      compatibilityPercentage: null,
      compatibilityStatus: 'insufficient_information',
      evidenceCoveragePercentage: 0,
      dimensionCoverage: { availableDimensions: 0, totalDimensions: 5, percentage: 0 },
    })).toMatchObject({ available: false, percentage: null, coverageLabel: 'Based on 0 of 5 profile dimensions' });
  });

  it('renders missing dimension data as insufficient information', () => {
    expect(getDimensionPresentation(undefined)).toEqual({
      available: false,
      percentage: null,
      statusLabel: 'Insufficient information',
    });
  });

  it('keeps an available dimension score and percentage', () => {
    expect(getDimensionPresentation({ percentage: 71, status: 'available' })).toEqual({
      available: true,
      percentage: 71,
      statusLabel: '71%',
    });
  });

  it('uses the five requested Profile Creation dimensions in order', () => {
    expect(COMPATIBILITY_DIMENSIONS.map(dimension => dimension.label)).toEqual([
      'Interests', 'Lifestyle', 'Values', 'Conversation Styles', 'Languages',
    ]);
  });
});
