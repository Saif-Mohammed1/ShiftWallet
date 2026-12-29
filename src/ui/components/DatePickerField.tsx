import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { addDaysToLocalDate, daysInMonth, formatLocalDate } from '../../core/domain/work/shiftTime';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import {
  formatDayGroupHeader,
  formatMonthYearLabel,
  getOrderedWeekdays,
  getTodayLocalDate,
  leadingBlankCellsForMonth,
  shiftYearMonth,
  type AppLocale,
  type WeekStartDay,
} from '../../i18n/formatDate';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../theme/tokens';
import { ActionSheetModal } from './ActionSheetModal';
import { LabeledField } from './LabeledField';

export interface DatePickerFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (localDate: string) => void;
  readonly locale?: AppLocale;
  readonly weekStartsOn?: WeekStartDay;
  readonly helperText?: string;
  readonly testID?: string;
}

const LRI = '\u2066';
const PDI = '\u2069';

function parseYmdSafe(ymd: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  const today = getTodayLocalDate();
  const [y, mo, d] = today.split('-').map(Number);
  return { year: y || 2026, month: mo || 12, day: d || 1 };
}

/**
 * BiDi-safe Date Picker field with visual 7-column calendar modal + quick Today/Yesterday/Tomorrow chips
 * + optional direct YYYY-MM-DD entry (Section 8 / R09).
 *
 * Eliminates Arabic RTL date digit reversal (e.g. `2026-12-05` flipping to `05-12-2026`)
 * by wrapping ISO dates in Unicode LRI/PDI isolation marks and formatting friendly localized headers.
 */
export function DatePickerField({
  label,
  value,
  onChange,
  locale = 'ar',
  weekStartsOn = 6,
  helperText,
  testID,
}: DatePickerFieldProps): React.JSX.Element {
  const [pickerOpen, setPickerOpen] = useState(false);
  const parsed = useMemo(() => parseYmdSafe(value), [value]);
  const [viewYear, setViewYear] = useState(parsed.year);
  const [viewMonth, setViewMonth] = useState(parsed.month);
  const [manualInput, setManualInput] = useState(value);
  const [manualErr, setManualErr] = useState<string | null>(null);

  useEffect(() => {
    if (pickerOpen) {
      const p = parseYmdSafe(value);
      setViewYear(p.year);
      setViewMonth(p.month);
      setManualInput(value);
      setManualErr(null);
    }
  }, [pickerOpen, value]);

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const today = getTodayLocalDate();
  const yesterday = addDaysToLocalDate(today, -1);
  const tomorrow = addDaysToLocalDate(today, 1);

  const friendlyLabel = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value || 'YYYY-MM-DD';
    try {
      return formatDayGroupHeader(value.trim(), locale);
    } catch {
      return value;
    }
  }, [locale, value]);

  const weekdays = useMemo(() => getOrderedWeekdays(weekStartsOn, locale), [locale, weekStartsOn]);
  const leadingBlanks = useMemo(
    () => leadingBlankCellsForMonth(viewYear, viewMonth, weekStartsOn),
    [viewYear, viewMonth, weekStartsOn],
  );
  const totalDays = useMemo(() => daysInMonth(viewYear, viewMonth), [viewYear, viewMonth]);

  const gridRows = useMemo(() => {
    const cells: (string | null)[] = [];
    for (let i = 0; i < leadingBlanks; i += 1) cells.push(null);
    for (let d = 1; d <= totalDays; d += 1) cells.push(formatLocalDate(viewYear, viewMonth, d));
    while (cells.length % 7 !== 0) cells.push(null);
    const rows: (string | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    return rows;
  }, [leadingBlanks, totalDays, viewMonth, viewYear]);

  const pickDate = (ymd: string) => {
    onChange(ymd);
    setPickerOpen(false);
  };

  const applyManual = () => {
    const clean = manualInput.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      setManualErr(
        locale === 'ar'
          ? `صيغة غير صالحة — استخدم ${LRI}YYYY-MM-DD${PDI} مثل ${LRI}2026-12-05${PDI}`
          : 'Invalid format — use YYYY-MM-DD (e.g. 2026-12-05)',
      );
      return;
    }
    const [y, mo, d] = clean.split('-').map(Number);
    if (!y || !mo || !d || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) {
      setManualErr(locale === 'ar' ? 'تاريخ غير موجود في التقويم.' : 'Calendar date does not exist.');
      return;
    }
    pickDate(clean);
  };

  const shiftMonth = (delta: number) => {
    const next = shiftYearMonth(viewYear, viewMonth, delta);
    setViewYear(next.year);
    setViewMonth(next.month);
  };

  return (
    <View style={styles.wrapper}>
      <Text style={[styles.label, { textAlign: align, writingDirection: writingDir }]}>{label}</Text>
      <Pressable
        testID={testID ? `${testID}-trigger` : undefined}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        onPress={() => setPickerOpen(true)}
        style={[styles.trigger, { flexDirection: rowDir }]}
      >
        <View style={styles.triggerTextCol}>
          <Text style={[styles.triggerPrimary, { textAlign: align, writingDirection: writingDir }]}>
            {friendlyLabel}
          </Text>
          <Text style={[styles.triggerIso, { textAlign: align }]}>
            {`${LRI}${value || 'YYYY-MM-DD'}${PDI}`}
          </Text>
        </View>
        <View style={styles.pickBadge}>
          <Text style={styles.pickBadgeText}>
            {locale === 'ar' ? 'اختر التاريخ' : 'Pick Date'}
          </Text>
        </View>
      </Pressable>

      {/* Quick one-tap date chips directly inline */}
      <View style={[styles.quickRow, { flexDirection: rowDir }]}>
        {(
          [
            [today, 'today', locale === 'ar' ? 'اليوم' : 'Today'],
            [yesterday, 'yesterday', locale === 'ar' ? 'أمس' : 'Yesterday'],
            [tomorrow, 'tomorrow', locale === 'ar' ? 'غدًا' : 'Tomorrow'],
          ] as const
        ).map(([ymd, key, lbl]) => {
          const active = value === ymd;
          return (
            <Pressable
              key={key}
              testID={testID ? `${testID}-${key}` : undefined}
              accessibilityRole="button"
              onPress={() => onChange(ymd)}
              style={[styles.quickChip, active && styles.quickChipActive]}
            >
              <Text style={[styles.quickChipText, active && styles.quickChipTextActive]}>{lbl}</Text>
            </Pressable>
          );
        })}
      </View>

      {helperText ? (
        <Text style={[styles.helper, { textAlign: align, writingDirection: writingDir }]}>
          {helperText}
        </Text>
      ) : null}

      <ActionSheetModal
        visible={pickerOpen}
        title={label}
        subtitle={
          locale === 'ar'
            ? `التاريخ المحدد: ${LRI}${value}${PDI}`
            : `Selected date: ${value}`
        }
        locale={locale}
        testID={testID ? `${testID}-modal` : 'date-picker-modal'}
        onClose={() => setPickerOpen(false)}
      >
        {/* Month navigation */}
        <View style={[styles.monthNav, { flexDirection: rowDir }]}>
          <Pressable
            testID={testID ? `${testID}-prev-month` : undefined}
            accessibilityRole="button"
            onPress={() => shiftMonth(-1)}
            style={styles.navBtn}
          >
            <Text style={styles.navBtnText}>{locale === 'ar' ? '›' : '‹'}</Text>
          </Pressable>
          <Text style={styles.monthLabel}>
            {formatMonthYearLabel(viewYear, viewMonth, locale)}
          </Text>
          <Pressable
            testID={testID ? `${testID}-next-month` : undefined}
            accessibilityRole="button"
            onPress={() => shiftMonth(1)}
            style={styles.navBtn}
          >
            <Text style={styles.navBtnText}>{locale === 'ar' ? '‹' : '›'}</Text>
          </Pressable>
        </View>

        {/* 7-column weekday header */}
        <View style={[styles.weekRow, { flexDirection: rowDir }]}>
          {weekdays.map((wd) => (
            <Text key={wd.dayIndex} style={styles.weekdayLabel}>
              {wd.shortLabel}
            </Text>
          ))}
        </View>

        {/* Calendar day grid */}
        <View style={styles.grid}>
          {gridRows.map((row, rIdx) => (
            <View key={`r-${rIdx}`} style={[styles.weekRow, { flexDirection: rowDir }]}>
              {row.map((ymd, cIdx) => {
                if (!ymd) return <View key={`b-${rIdx}-${cIdx}`} style={styles.dayCellBlank} />;
                const dayNum = Number(ymd.slice(8, 10));
                const isSelected = ymd === value;
                const isToday = ymd === today;
                return (
                  <Pressable
                    key={ymd}
                    testID={testID ? `${testID}-day-${ymd}` : `date-day-${ymd}`}
                    accessibilityRole="button"
                    accessibilityLabel={ymd}
                    onPress={() => pickDate(ymd)}
                    style={[
                      styles.dayCell,
                      isToday && styles.dayCellToday,
                      isSelected && styles.dayCellSelected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        isToday && styles.dayTextToday,
                        isSelected && styles.dayTextSelected,
                      ]}
                    >
                      {dayNum}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        {/* Optional direct ISO date entry inside modal */}
        <View style={styles.manualBox}>
          <LabeledField
            label={locale === 'ar' ? 'أو إدخال مباشر (سنة-شهر-يوم)' : 'Or enter exact date (YYYY-MM-DD)'}
            value={manualInput}
            onChangeText={(t) => {
              setManualInput(t);
              setManualErr(null);
            }}
            placeholder="YYYY-MM-DD"
            helperText={
              locale === 'ar'
                ? `مثال: ${LRI}2026-12-05${PDI}`
                : 'Example: 2026-12-05'
            }
            locale={locale}
            testID={testID}
          />
          {manualErr ? (
            <Text style={[styles.errText, { textAlign: align, writingDirection: writingDir }]}>
              {manualErr}
            </Text>
          ) : null}
          <Pressable
            testID={testID ? `${testID}-apply-btn` : undefined}
            accessibilityRole="button"
            onPress={applyManual}
            style={styles.applyBtn}
          >
            <Text style={styles.applyBtnText}>
              {locale === 'ar' ? 'تأكيد التاريخ' : 'Confirm Date'}
            </Text>
          </Pressable>
        </View>
      </ActionSheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 4 },
  label: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  trigger: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 2,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  triggerTextCol: { flex: 1, gap: 2 },
  triggerPrimary: {
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  triggerIso: {
    fontSize: 12,
    color: LIGHT_PALETTE.textSecondary,
    writingDirection: 'ltr',
  },
  pickBadge: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  pickBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
  },
  quickRow: { gap: SPACING.xs, marginTop: 2 },
  quickChip: {
    minHeight: 34,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surface,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickChipActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  quickChipText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  quickChipTextActive: { color: LIGHT_PALETTE.onAccent },
  helper: { fontSize: 12, color: LIGHT_PALETTE.textSecondary },
  monthNav: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  navBtn: {
    minWidth: TOUCH_TARGET_MIN_DP,
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    justifyContent: 'center',
    alignItems: 'center',
  },
  navBtnText: { fontSize: 20, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  monthLabel: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  weekRow: { justifyContent: 'space-between', gap: 4 },
  weekdayLabel: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  grid: { gap: 4 },
  dayCellBlank: { flex: 1, minHeight: 40 },
  dayCell: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dayCellToday: {
    borderColor: LIGHT_PALETTE.financePrimary,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  dayCellSelected: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  dayText: { fontSize: 13, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  dayTextToday: { color: LIGHT_PALETTE.financePrimary, fontWeight: '700' },
  dayTextSelected: { color: LIGHT_PALETTE.onAccent, fontWeight: '700' },
  manualBox: {
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
    paddingTop: SPACING.sm,
    gap: SPACING.xs,
  },
  errText: { fontSize: 12, color: LIGHT_PALETTE.negative, fontWeight: '600' },
  applyBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.financePrimary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  applyBtnText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700' },
});
