import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { STRINGS } from '../../i18n/strings';
import { LIGHT_PALETTE, RADIUS, SPACING, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface PhaseStatusScreenProps {
  readonly screenId: string;
  readonly title: string;
  readonly description: string;
  readonly accent?: 'finance' | 'work';
  readonly locale?: AppLocale;
}

/**
 * Honest Phase 1 status frame — never presents mock buttons pretending unimplemented
 * Phase 2+ features work (Master Spec §11 & §15).
 */
export function PhaseStatusScreen({
  screenId,
  title,
  description,
  accent = 'finance',
  locale = 'ar',
}: PhaseStatusScreenProps): React.JSX.Element {
  const align = locale === 'ar' ? arabicAlign(true) : 'left';
  const accentColor =
    accent === 'work' ? LIGHT_PALETTE.workAccent : LIGHT_PALETTE.financePrimary;

  return (
    <View testID={`screen-${screenId}`} style={styles.container}>
      <View style={[styles.card, { borderTopColor: accentColor }]}>
        <Text testID={`screen-${screenId}-title`} style={[styles.title, { textAlign: align }]}>
          {title}
        </Text>
        <Text style={[styles.body, { textAlign: align }]}>{description}</Text>
        <Text style={[styles.caption, { textAlign: align }]}>
          {STRINGS[locale].appTitle} · v0.1.0
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
    padding: SPACING.md,
    justifyContent: 'center',
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderTopWidth: 4,
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  title: {
    fontSize: TYPOGRAPHY.titleSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  body: {
    fontSize: TYPOGRAPHY.bodySize,
    color: LIGHT_PALETTE.textSecondary,
    lineHeight: 22,
  },
  caption: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
    marginTop: SPACING.sm,
  },
});
