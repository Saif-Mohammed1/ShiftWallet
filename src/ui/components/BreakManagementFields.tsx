import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  computeShiftBreakSummary,
  parseTimeToMinuteOfDay,
  type ShiftBreakSummary,
} from '../../core/domain/work/shiftTime';
import { rowDirectionForLocale, textAlignForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { LIGHT_PALETTE, RADIUS, SPACING, TYPOGRAPHY } from '../theme/tokens';
import { LabeledField } from './LabeledField';

export const QUICK_BREAK_PRESETS_MIN = [0, 15, 30, 45, 60] as const;

export interface BreakManagementFieldsProps {
  readonly startTimeStr: string;
  readonly endTimeStr: string;
  readonly localDate?: string | null;
  readonly breakMinInput: string;
  readonly onChangeBreakMin: (next: string) => void;
  readonly breakIsPaid: boolean;
  readonly onChangeBreakIsPaid: (paid: boolean) => void;
  readonly locale: AppLocale;
  readonly breakInputTestID?: string;
  readonly paidBtnTestID?: string;
  readonly unpaidBtnTestID?: string;
  readonly previewTestID?: string;
}

function formatDurationLabel(mins: number, locale: AppLocale): string {
  const formatted = (mins / 60).toFixed(1);
  if (locale === 'ar') {
    return `${formatted} س (${mins} د)`;
  }
  return `${formatted}h (${mins}m)`;
}

export function evaluateShiftBreakPreview(params: {
  readonly startTimeStr: string;
  readonly endTimeStr: string;
  readonly breakMinInput: string;
  readonly breakIsPaid: boolean;
  readonly localDate?: string | null;
}): ShiftBreakSummary | null {
  try {
    const startLocalMin = parseTimeToMinuteOfDay(params.startTimeStr);
    const endLocalMin = parseTimeToMinuteOfDay(params.endTimeStr);
    const parsed = Number.parseInt(params.breakMinInput.trim() || '0', 10);
    const breakMin = Number.isFinite(parsed) ? parsed : 0;
    return computeShiftBreakSummary({
      startLocalMin,
      endLocalMin,
      breakMin,
      breakIsPaid: params.breakIsPaid,
      localDate: params.localDate,
    });
  } catch {
    return null;
  }
}

/**
 * Unified Break Management + Live 4-Metric Shift Preview (v0.4.3):
 * - Replaces "Unpaid Break" with "Break Duration" + Paid/Unpaid toggle + Quick Presets (0/15/30/45/60m).
 * - Break is strictly INCLUDED within total shift duration (never added on top).
 * - Displays 4 distinct metrics: Total Shift, Break Duration, Actual Work Hours, Paid Hours.
 */
export function BreakManagementFields({
  startTimeStr,
  endTimeStr,
  localDate,
  breakMinInput,
  onChangeBreakMin,
  breakIsPaid,
  onChangeBreakIsPaid,
  locale,
  breakInputTestID,
  paidBtnTestID,
  unpaidBtnTestID,
  previewTestID,
}: BreakManagementFieldsProps): React.JSX.Element {
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);

  const preview = evaluateShiftBreakPreview({
    startTimeStr,
    endTimeStr,
    breakMinInput,
    breakIsPaid,
    localDate,
  });

  const currentBreakNum = Number.parseInt(breakMinInput.trim() || '0', 10);

  return (
    <View style={styles.wrap}>
      <LabeledField
        label={locale === 'ar' ? 'مدة الاستراحة (ضمن الوردية)' : 'Break Duration (included in shift)'}
        unit={locale === 'ar' ? 'دقيقة' : 'min'}
        value={breakMinInput}
        onChangeText={onChangeBreakMin}
        keyboardType="number-pad"
        placeholder="0"
        locale={locale}
        testID={breakInputTestID}
      />

      {/* Quick break presets: 0, 15, 30, 45, 60 */}
      <View style={[styles.chipRow, { flexDirection: rowDir }]}>
        {QUICK_BREAK_PRESETS_MIN.map((preset) => {
          const active = Number.isFinite(currentBreakNum) && currentBreakNum === preset;
          return (
            <Pressable
              key={preset}
              testID={breakInputTestID ? `${breakInputTestID}-preset-${preset}` : undefined}
              accessibilityRole="button"
              onPress={() => onChangeBreakMin(String(preset))}
              style={[styles.presetChip, active && styles.presetChipActive]}
            >
              <Text style={[styles.presetText, active && styles.presetTextActive]}>
                {locale === 'ar' ? `${preset} د` : `${preset}m`}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Break type: Paid vs Unpaid */}
      <View style={styles.typeWrap}>
        <Text style={[styles.typeLabel, { textAlign: align }]}>
          {locale === 'ar' ? 'نوع الاستراحة' : 'Break Type'}
        </Text>
        <View style={[styles.toggleRow, { flexDirection: rowDir }]}>
          <Pressable
            testID={unpaidBtnTestID}
            accessibilityRole="button"
            onPress={() => onChangeBreakIsPaid(false)}
            style={[styles.toggleBtn, !breakIsPaid && styles.toggleBtnActive]}
          >
            <Text style={[styles.toggleText, !breakIsPaid && styles.toggleTextActive]}>
              {locale === 'ar' ? 'غير مدفوعة' : 'Unpaid'}
            </Text>
          </Pressable>
          <Pressable
            testID={paidBtnTestID}
            accessibilityRole="button"
            onPress={() => onChangeBreakIsPaid(true)}
            style={[styles.toggleBtn, breakIsPaid && styles.toggleBtnActive]}
          >
            <Text style={[styles.toggleText, breakIsPaid && styles.toggleTextActive]}>
              {locale === 'ar' ? 'مدفوعة' : 'Paid'}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Live 4-Metric Preview */}
      {preview && !preview.isBreakValid && (
        <View style={styles.errorBox}>
          <Text style={[styles.errorText, { textAlign: align }]}>
            {locale === 'ar'
              ? 'مدة الاستراحة يجب أن تكون أقل من إجمالي مدة الوردية.'
              : 'Break duration must be less than total shift duration.'}
          </Text>
        </View>
      )}

      {preview && preview.isBreakValid && (
        <View testID={previewTestID} style={styles.previewBox}>
          <Text style={[styles.previewHeader, { textAlign: align }]}>
            {preview.crossesMidnight
              ? locale === 'ar'
                ? `${startTimeStr} ← ${endTimeStr} (تمتد لليوم التالي${preview.endLocalDate ? `: \u2066${preview.endLocalDate}\u2069` : ''})`
                : `${startTimeStr} -> ${endTimeStr} (Overnight${preview.endLocalDate ? ` ends ${preview.endLocalDate}` : ''})`
              : locale === 'ar'
                ? `${startTimeStr} ← ${endTimeStr} (نفس اليوم${preview.endLocalDate ? `: \u2066${preview.endLocalDate}\u2069` : ''})`
                : `${startTimeStr} -> ${endTimeStr} (Same day${preview.endLocalDate ? `: ${preview.endLocalDate}` : ''})`}
          </Text>

          <View style={[styles.gridRow, { flexDirection: rowDir }]}>
            <View style={styles.metricCell}>
              <Text style={[styles.metricLabel, { textAlign: align }]}>
                {locale === 'ar' ? 'إجمالي الوردية' : 'Total Shift'}
              </Text>
              <Text style={[styles.metricValue, { textAlign: align }]}>
                {formatDurationLabel(preview.totalDurationMin, locale)}
              </Text>
            </View>
            <View style={styles.metricCell}>
              <Text style={[styles.metricLabel, { textAlign: align }]}>
                {locale === 'ar'
                  ? `الاستراحة (${preview.breakIsPaid ? 'مدفوعة' : 'غير مدفوعة'})`
                  : `Break (${preview.breakIsPaid ? 'Paid' : 'Unpaid'})`}
              </Text>
              <Text style={[styles.metricValue, { textAlign: align }]}>
                {formatDurationLabel(preview.breakMin, locale)}
              </Text>
            </View>
          </View>

          <View style={[styles.gridRow, { flexDirection: rowDir }]}>
            <View style={styles.metricCell}>
              <Text style={[styles.metricLabel, { textAlign: align }]}>
                {locale === 'ar' ? 'العمل الفعلي' : 'Actual Work'}
              </Text>
              <Text style={[styles.metricValue, { textAlign: align }]}>
                {formatDurationLabel(preview.actualWorkMin, locale)}
              </Text>
            </View>
            <View style={[styles.metricCell, styles.metricCellPaid]}>
              <Text style={[styles.metricLabel, { textAlign: align }]}>
                {locale === 'ar' ? 'الساعات المدفوعة' : 'Paid Hours'}
              </Text>
              <Text style={[styles.metricValuePaid, { textAlign: align }]}>
                {formatDurationLabel(preview.paidMin, locale)}
              </Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: SPACING.xs,
  },
  chipRow: {
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    minHeight: 34,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetChipActive: {
    borderColor: '#6D28D9',
    backgroundColor: '#6D28D9',
  },
  presetText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  presetTextActive: {
    color: '#FFFFFF',
  },
  typeWrap: {
    gap: 4,
  },
  typeLabel: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  toggleRow: {
    gap: SPACING.xs,
  },
  toggleBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBtnActive: {
    borderColor: '#6D28D9',
    backgroundColor: '#EDE9FE',
  },
  toggleText: {
    fontSize: 13,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  toggleTextActive: {
    color: '#5B21B6',
  },
  errorBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.negative,
  },
  previewBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    gap: 6,
  },
  previewHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  gridRow: {
    gap: 6,
  },
  metricCell: {
    flex: 1,
    padding: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    gap: 2,
  },
  metricCellPaid: {
    backgroundColor: '#F5F3FF',
    borderColor: '#C4B5FD',
  },
  metricLabel: {
    fontSize: 11,
    color: LIGHT_PALETTE.textSecondary,
  },
  metricValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  metricValuePaid: {
    fontSize: 13,
    fontWeight: '800',
    color: '#5B21B6',
  },
});
