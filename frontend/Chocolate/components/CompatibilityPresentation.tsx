import React from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import type { DiscoveryCompatibility } from '../../auth-api';
import { COMPATIBILITY_DIMENSIONS, getCompatibilitySummary, getDimensionPresentation } from '../../compatibility-presentation';
import { Text } from '../../components/Text';

type Props = { result?: DiscoveryCompatibility; compact?: boolean };

export function CompatibilitySummary({ result, compact = false }: Props) {
  const summary = getCompatibilitySummary(result ?? {});
  const label = compact ? 'Compatibility Score' : 'Compatible with you';
  return (
    <View
      accessible
      accessibilityLabel={summary.available
        ? compact
          ? `${label} - ${summary.percentage}%`
          : `${summary.percentage}% Compatible with you. ${summary.coverageLabel}.`
        : compact
          ? `${label}. Compatibility information limited.`
          : `Compatibility information limited. ${summary.coverageLabel}.`}
      style={[styles.summary, compact && styles.summaryCompact]}
    >
      <View style={[styles.summaryHeading, compact && styles.summaryHeadingCompact]}>
        <Text variant="label" color={GOLD} numberOfLines={compact ? 1 : undefined} style={[styles.summaryLabel, compact && styles.summaryCompactText]}>{label}</Text>
        {summary.available
          ? <>
              {compact && <Text variant="label" color={GOLD} numberOfLines={1} style={styles.summaryCompactText}>-</Text>}
              <Text variant={compact ? 'heading3' : 'heading2'} color={CREAM} numberOfLines={compact ? 1 : undefined} style={[styles.summaryPercentage, compact && styles.summaryCompactText, compact && styles.summaryPercentageCompact]}>{summary.percentage}%</Text>
            </>
          : <Text variant="bodySmall" color={CREAM} numberOfLines={compact ? 1 : undefined} style={styles.summaryLimited}>Compatibility information limited</Text>}
      </View>
      {!compact && <Text variant="caption" color={MUTED}>{summary.coverageLabel}</Text>}
    </View>
  );
}

export function CompatibilityBreakdown({ result }: Props) {
  const summary = getCompatibilitySummary(result ?? {});
  return (
    <View style={styles.breakdown}>
      <Text variant="heading3" color={CREAM}>Your Compatibility</Text>
      <View style={styles.overall}>
        <Text variant="heading2" color={GOLD}>
          {summary.available ? `${summary.percentage}%` : 'Compatibility information limited'}
        </Text>
        <Text variant="caption" color={MUTED}>Compatible with you</Text>
      </View>
      <View style={styles.dimensions}>
        {COMPATIBILITY_DIMENSIONS.map(({ key, label }) => {
          const dimension = getDimensionPresentation(result?.compatibilityDimensions?.[key]);
          const barWidth: DimensionValue = typeof dimension.percentage === 'number' ? `${dimension.percentage}%` as `${number}%` : '0%';
          return (
            <View key={key} style={styles.dimensionRow}>
              <View style={styles.dimensionLabelRow}>
                <Text variant="bodySmall" color={CREAM}>{label}</Text>
                <Text variant="caption" color={dimension.available ? GOLD : MUTED}>{dimension.statusLabel}</Text>
              </View>
              <View
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={`${label}: ${dimension.available ? `${dimension.percentage}%` : 'Insufficient information'}`}
                accessibilityValue={dimension.available ? { min: 0, max: 100, now: dimension.percentage ?? 0 } : undefined}
                style={styles.track}
              >
                <View style={[styles.fill, { width: barWidth }]} />
              </View>
            </View>
          );
        })}
      </View>
      <Text variant="caption" color={MUTED}>{summary.coverageLabel}.</Text>
    </View>
  );
}

const GOLD = '#F8DCC6';
const CREAM = '#FFF0DF';
const MUTED = '#CBB8A5';
const styles = StyleSheet.create({
  summary: {
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#77533B',
    backgroundColor: 'rgba(22,13,8,0.74)',
    gap: 2,
  },
  summaryCompact: {
    alignSelf: 'flex-start',
    marginTop: 0,
    minWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderWidth: 0,
    borderRadius: 0,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    gap: 0,
  },
  summaryHeading: { width: '100%', minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 8 },
  summaryHeadingCompact: { alignSelf: 'flex-start', width: 'auto', gap: 4 },
  summaryLabel: { flexGrow: 0, flexShrink: 1, minWidth: 0 },
  summaryPercentage: { flexShrink: 0, minWidth: 56, textAlign: 'right' },
  summaryPercentageCompact: { minWidth: 0, textAlign: 'left' },
  summaryCompactText: { fontSize: 11, lineHeight: 16 },
  summaryLimited: { flexShrink: 1, minWidth: 0, flexWrap: 'wrap' },
  breakdown: {
    marginHorizontal: 20,
    marginTop: 22,
    padding: 18,
    gap: 15,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#77533B',
    backgroundColor: '#24130D',
  },
  overall: { gap: 2 },
  dimensions: { gap: 14 },
  dimensionRow: { gap: 7 },
  dimensionLabelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  track: { height: 7, borderRadius: 5, overflow: 'hidden', backgroundColor: '#4A2C20' },
  fill: { height: '100%', borderRadius: 5, backgroundColor: GOLD },
});
