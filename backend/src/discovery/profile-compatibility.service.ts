import { Injectable } from '@nestjs/common';

export const PROFILE_COMPATIBILITY_VERSION = 'profile-v1' as const;

export type ProfileCompatibilityData = {
  interests: readonly { value: string }[];
  lifestyles: readonly { value: string }[];
  values: readonly { value: string }[];
  conversationStyles: readonly { value: string }[];
  languages: readonly { value: string }[];
};

export type CompatibilityDimensionKey =
  | 'interests'
  | 'lifestyle'
  | 'values'
  | 'conversationStyles'
  | 'languages';

export type CompatibilityDimensionResult = {
  percentage: number | null;
  status: 'available' | 'insufficient_information';
};

export type ProfileCompatibilityResult = {
  compatibilityPercentage: number | null;
  compatibilityStatus: 'available' | 'insufficient_information';
  compatibilityDimensions: Record<CompatibilityDimensionKey, CompatibilityDimensionResult>;
  dimensionCoverage: {
    availableDimensions: number;
    totalDimensions: 5;
    percentage: number;
  };
  /** Kept for existing cards and persisted feed snapshots. */
  evidenceCoveragePercentage: number;
  scoreVersion: typeof PROFILE_COMPATIBILITY_VERSION;
};

const DIMENSIONS = [
  { resultKey: 'interests', dataKey: 'interests' },
  { resultKey: 'lifestyle', dataKey: 'lifestyles' },
  { resultKey: 'values', dataKey: 'values' },
  { resultKey: 'conversationStyles', dataKey: 'conversationStyles' },
  { resultKey: 'languages', dataKey: 'languages' },
] as const satisfies readonly { resultKey: CompatibilityDimensionKey; dataKey: keyof ProfileCompatibilityData }[];

function valuesFor(
  values: readonly { value: string }[] | null | undefined,
  dimension: keyof ProfileCompatibilityData,
): Set<string> {
  const result = new Set<string>();
  for (const item of values ?? []) {
    const value = item.value.trim();
    if (!value || (dimension === 'languages' && value.toLowerCase() === 'other')) continue;
    result.add(value);
  }
  return result;
}

@Injectable()
export class ProfileCompatibilityService {
  calculate(a: ProfileCompatibilityData, b: ProfileCompatibilityData): ProfileCompatibilityResult {
    let aToB = 0;
    let bToA = 0;
    let comparableDimensions = 0;
    const compatibilityDimensions: Record<CompatibilityDimensionKey, CompatibilityDimensionResult> = {
      interests: { percentage: null, status: 'insufficient_information' },
      lifestyle: { percentage: null, status: 'insufficient_information' },
      values: { percentage: null, status: 'insufficient_information' },
      conversationStyles: { percentage: null, status: 'insufficient_information' },
      languages: { percentage: null, status: 'insufficient_information' },
    };

    for (const { resultKey, dataKey } of DIMENSIONS) {
      const aValues = valuesFor(a[dataKey], dataKey);
      const bValues = valuesFor(b[dataKey], dataKey);
      if (aValues.size === 0 || bValues.size === 0) continue;

      comparableDimensions += 1;
      let shared = 0;
      for (const value of aValues) if (bValues.has(value)) shared += 1;
      const forward = shared / aValues.size;
      const reverse = shared / bValues.size;
      aToB += 0.2 * forward;
      bToA += 0.2 * reverse;
      compatibilityDimensions[resultKey] = {
        percentage: Math.round(100 * Math.sqrt(forward * reverse)),
        status: 'available',
      };
    }

    const coveragePercentage = comparableDimensions * 20;
    return {
      compatibilityPercentage: comparableDimensions === 0 ? null : Math.round(100 * Math.sqrt(aToB * bToA)),
      compatibilityStatus: comparableDimensions === 0 ? 'insufficient_information' : 'available',
      compatibilityDimensions,
      dimensionCoverage: { availableDimensions: comparableDimensions, totalDimensions: 5, percentage: coveragePercentage },
      evidenceCoveragePercentage: coveragePercentage,
      scoreVersion: PROFILE_COMPATIBILITY_VERSION,
    };
  }
}
