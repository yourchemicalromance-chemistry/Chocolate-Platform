import { describe, expect, it } from 'vitest';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import kismat from './Chocolate/app/ChocolateKismatScreen.tsx?raw';
import profile from './Chocolate/app/ChocolateProfileExperienceScreen.tsx?raw';
import presentation from './Chocolate/components/CompatibilityPresentation.tsx?raw';
import viewModel from './compatibility-presentation.ts?raw';

describe('compatibility presentation wiring', () => {
  it('shows the overall score on discovery cards and KISMAT without the coverage caption', () => {
    expect(dashboard).toContain('<CompatibilitySummary result={profile} compact />');
    expect(kismat).toContain('<CompatibilitySummary result={profile} compact />');
    expect(presentation).toContain('Compatible with you');
    expect(presentation).toContain('Compatibility information limited');
    expect(presentation).toContain('${summary.percentage}%');
    expect(presentation).toContain('{!compact && <Text variant="caption" color={MUTED}>{summary.coverageLabel}</Text>}');
    expect(presentation).toContain("const label = compact ? 'Compatibility Score' : 'Compatible with you';");
    expect(presentation).toContain('`${label} - ${summary.percentage}%`');
    expect(presentation).toContain('compact && <Text variant="label" color={GOLD} numberOfLines={1} style={styles.summaryCompactText}>-</Text>');
    expect(viewModel).toContain('Based on ${');
    expect(viewModel).toContain('} of 5 profile dimensions');
  });

  it('shows the five-dimension score breakdown on the full profile page', () => {
    expect(profile).toContain('<CompatibilityBreakdown result={detail ?? undefined} />');
    expect(presentation).toContain('Your Compatibility');
    expect(presentation).toContain('{summary.coverageLabel}.');
    expect(presentation).toContain('Insufficient information');
    expect(presentation).toContain('accessibilityRole="progressbar"');
  });

  it('keeps discovery card percentages inside the row at narrow widths', () => {
    expect(dashboard).toContain('const PROFILE_CARD_WIDTH = Math.min(Dimensions.get(\'window\').width * 0.72, 310);');
    expect(dashboard).toContain('left: 17,\n        right: 58,');
    expect(presentation).toContain('summaryLabel: { flexGrow: 0, flexShrink: 1, minWidth: 0 }');
    expect(presentation).toContain("summaryPercentage: { flexShrink: 0, minWidth: 56, textAlign: 'right' }");
    expect(presentation).toContain("summaryPercentageCompact: { minWidth: 0, textAlign: 'left' }");
    expect(presentation).toContain('numberOfLines={compact ? 1 : undefined}');
    expect(presentation).toContain("backgroundColor: 'transparent'");
    expect(presentation).toContain('paddingHorizontal: 0');
    expect(presentation).toContain('borderWidth: 0');
    expect(presentation).toContain("summaryHeading: { width: '100%', minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 8 }");
    expect(presentation).toContain("summaryHeadingCompact: { alignSelf: 'flex-start', width: 'auto', gap: 4 }");
    expect(presentation).toContain("alignSelf: 'flex-start'");
    expect(kismat).toContain('<CompatibilitySummary result={profile} compact />');
    expect(kismat).toMatch(/<View style={styles\.profileIdentity}>[\s\S]*?<CompatibilitySummary result={profile} compact \/>[\s\S]*?<\/View>/);
  });

});
