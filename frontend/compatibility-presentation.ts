import type { CompatibilityDimensionKey, CompatibilityDimensionResult, DiscoveryCompatibility } from './auth-api';

export const COMPATIBILITY_DIMENSIONS: readonly { key: CompatibilityDimensionKey; label: string }[] = [
  { key: 'interests', label: 'Interests' },
  { key: 'lifestyle', label: 'Lifestyle' },
  { key: 'values', label: 'Values' },
  { key: 'conversationStyles', label: 'Conversation Styles' },
  { key: 'languages', label: 'Languages' },
];

export function getCompatibilitySummary(result: DiscoveryCompatibility) {
  const availableDimensions = result.dimensionCoverage?.availableDimensions
    ?? (typeof result.evidenceCoveragePercentage === 'number' ? Math.round(result.evidenceCoveragePercentage / 20) : 0);
  const percentage = result.compatibilityPercentage;
  const available = result.compatibilityStatus === 'insufficient_information'
    ? false
    : typeof percentage === 'number' && Number.isFinite(percentage) && availableDimensions > 0;
  return {
    available,
    percentage: available ? percentage as number : null,
    availableDimensions: Math.max(0, Math.min(5, availableDimensions)),
    coverageLabel: `Based on ${Math.max(0, Math.min(5, availableDimensions))} of 5 profile dimensions`,
  };
}

export function getDimensionPresentation(dimension?: CompatibilityDimensionResult) {
  const available = dimension?.status === 'available'
    && typeof dimension.percentage === 'number'
    && Number.isFinite(dimension.percentage);
  return {
    available,
    percentage: available ? dimension!.percentage as number : null,
    statusLabel: available ? `${dimension!.percentage}%` : 'Insufficient information',
  };
}
