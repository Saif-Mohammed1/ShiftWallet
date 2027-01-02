import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { OtRateMode } from '../../core/domain/work/payrollEngine';
import { formatMinuteOfDay, parseTimeToMinuteOfDay } from '../../core/domain/work/shiftTime';
import { parseMajorToMinor } from '../../domain/money/money';
import { rowDirectionForLocale, textAlignForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import type { OvertimeEntryRecord, ShiftRecord } from '../../services/work/workCoreService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { LabeledField } from '../../ui/components/LabeledField';
import { LIGHT_PALETTE, RADIUS, SPACING } from '../../ui/theme/tokens';

export interface OvertimeEntryFormValues {
  readonly shiftId: string | null;
  readonly startMinuteOfDay: number | null;
  readonly endMinuteOfDay: number | null;
  readonly durationMin: number;
  readonly rateMode: OtRateMode | null;
  readonly multiplierBps: number | null;
  readonly fixedHourlyRateMinor: number | null;
  readonly fixedAmountMinor: number | null;
  readonly isOverride: boolean;
  readonly appliesOnHoliday: boolean;
  readonly note: string | null;
}

export interface OvertimeEntryModalProps {
  readonly visible: boolean;
  readonly locale: AppLocale;
  readonly localDate: string;
  readonly currencyMinorUnit: number;
  /** Shifts on the selected day that the entry can be linked to. */
  readonly dayShifts: readonly ShiftRecord[];
  /** Existing entry when editing; null when creating. */
  readonly editingEntry: OvertimeEntryRecord | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (values: OvertimeEntryFormValues) => void;
}

const MULTIPLIER_PRESETS: readonly { readonly label: string; readonly bps: number }[] = [
  { label: '×1', bps: 10_000 },
  { label: '×1.25', bps: 12_500 },
  { label: '×1.5', bps: 15_000 },
  { label: '×2', bps: 20_000 },
  { label: '×2.5', bps: 25_000 },
  { label: '×3', bps: 30_000 },
];

type EntryMode = 'duration' | 'time';
type RateChoice = 'DEFAULT' | OtRateMode;

/**
 * Custom Overtime entry form (Phase 5.1 W6).
 *
 * Duration can be entered as hours+minutes or as start/end wall-clock times.
 * Rate can inherit the job default, use any valid multiplier (presets are
 * shortcuts, never a cap), a fixed hourly amount, or a fixed task amount.
 * All money math stays in the W5 payroll engine; this form only collects
 * validated inputs for WorkCoreService.
 */
export function OvertimeEntryModal(props: OvertimeEntryModalProps): React.JSX.Element {
  const { locale, editingEntry } = props;
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);

  const [mode, setMode] = useState<EntryMode>('duration');
  const [hoursInput, setHoursInput] = useState('2');
  const [minutesInput, setMinutesInput] = useState('0');
  const [startInput, setStartInput] = useState('17:00');
  const [endInput, setEndInput] = useState('19:00');
  const [rateChoice, setRateChoice] = useState<RateChoice>('DEFAULT');
  const [multiplierInput, setMultiplierInput] = useState('1.5');
  const [fixedAmountInput, setFixedAmountInput] = useState('');
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [appliesOnHoliday, setAppliesOnHoliday] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!props.visible) return;
    setErrorText(null);
    if (editingEntry) {
      const timed =
        editingEntry.startMinuteOfDay !== null && editingEntry.endMinuteOfDay !== null;
      setMode(timed ? 'time' : 'duration');
      setHoursInput(String(Math.floor(editingEntry.durationMin / 60)));
      setMinutesInput(String(editingEntry.durationMin % 60));
      if (timed) {
        setStartInput(formatMinuteOfDay(editingEntry.startMinuteOfDay!));
        setEndInput(formatMinuteOfDay(editingEntry.endMinuteOfDay!));
      }
      setRateChoice(editingEntry.isOverride ? (editingEntry.rateMode ?? 'MULTIPLIER') : 'DEFAULT');
      setMultiplierInput(
        editingEntry.multiplierBps !== null
          ? String(editingEntry.multiplierBps / 10_000)
          : '1.5',
      );
      const fixed = editingEntry.fixedHourlyRateMinor ?? editingEntry.fixedAmountMinor;
      setFixedAmountInput(
        fixed !== null ? String(fixed / 10 ** props.currencyMinorUnit) : '',
      );
      setShiftId(editingEntry.shiftId);
      setAppliesOnHoliday(editingEntry.appliesOnHoliday);
      setNoteInput(editingEntry.note ?? '');
    } else {
      setMode('duration');
      setHoursInput('2');
      setMinutesInput('0');
      setRateChoice('DEFAULT');
      setMultiplierInput('1.5');
      setFixedAmountInput('');
      setShiftId(props.dayShifts[0]?.id ?? null);
      setAppliesOnHoliday(false);
      setNoteInput('');
    }
    // Re-seed only when the sheet opens for a (possibly different) entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.visible, editingEntry?.id]);

  const fail = (ar: string, en: string) => setErrorText(locale === 'ar' ? ar : en);

  const handleSubmit = () => {
    let durationMin: number;
    let startMinuteOfDay: number | null = null;
    let endMinuteOfDay: number | null = null;
    if (mode === 'time') {
      try {
        startMinuteOfDay = parseTimeToMinuteOfDay(startInput.trim());
        endMinuteOfDay = parseTimeToMinuteOfDay(endInput.trim());
      } catch {
        fail('أدخل وقت بداية ونهاية صالحين (HH:MM).', 'Enter valid start/end times (HH:MM).');
        return;
      }
      if (endMinuteOfDay <= startMinuteOfDay) {
        fail(
          'وقت النهاية يجب أن يكون بعد وقت البداية في نفس اليوم.',
          'End time must be after start time on the same day.',
        );
        return;
      }
      durationMin = endMinuteOfDay - startMinuteOfDay;
    } else {
      const hours = Number.parseInt(hoursInput.trim() || '0', 10);
      const minutes = Number.parseInt(minutesInput.trim() || '0', 10);
      if (
        !Number.isInteger(hours) ||
        !Number.isInteger(minutes) ||
        hours < 0 ||
        minutes < 0 ||
        minutes > 59
      ) {
        fail('أدخل ساعات ودقائق صالحة.', 'Enter valid hours and minutes.');
        return;
      }
      durationMin = hours * 60 + minutes;
    }
    if (durationMin <= 0 || durationMin > 1440) {
      fail(
        'مدة الأوفر تايم يجب أن تكون بين دقيقة و24 ساعة.',
        'Overtime duration must be between 1 minute and 24 hours.',
      );
      return;
    }

    let multiplierBps: number | null = null;
    let fixedHourlyRateMinor: number | null = null;
    let fixedAmountMinor: number | null = null;
    if (rateChoice === 'MULTIPLIER') {
      const mult = Number.parseFloat(multiplierInput.trim().replace(',', '.'));
      if (!Number.isFinite(mult) || mult <= 0 || mult > 100) {
        fail(
          'أدخل معاملًا صالحًا أكبر من صفر (مثال 1.75).',
          'Enter a valid multiplier above zero (e.g. 1.75).',
        );
        return;
      }
      multiplierBps = Math.round(mult * 10_000);
    } else if (rateChoice === 'FIXED_HOURLY' || rateChoice === 'FIXED_TASK') {
      try {
        const minor = parseMajorToMinor(fixedAmountInput.trim(), props.currencyMinorUnit);
        if (minor <= 0) throw new Error('non-positive');
        if (rateChoice === 'FIXED_HOURLY') fixedHourlyRateMinor = minor;
        else fixedAmountMinor = minor;
      } catch {
        fail('أدخل مبلغًا ثابتًا صالحًا أكبر من صفر.', 'Enter a valid fixed amount above zero.');
        return;
      }
    }

    props.onSubmit({
      shiftId,
      startMinuteOfDay,
      endMinuteOfDay,
      durationMin,
      rateMode: rateChoice === 'DEFAULT' ? null : rateChoice,
      multiplierBps,
      fixedHourlyRateMinor,
      fixedAmountMinor,
      isOverride: rateChoice !== 'DEFAULT',
      appliesOnHoliday,
      note: noteInput.trim() || null,
    });
  };

  const chip = (
    testID: string,
    label: string,
    active: boolean,
    onPress: () => void,
  ): React.JSX.Element => (
    <Pressable
      key={testID}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );

  return (
    <ActionSheetModal
      visible={props.visible}
      title={
        editingEntry
          ? locale === 'ar'
            ? 'تعديل أوفر تايم'
            : 'Edit Overtime'
          : locale === 'ar'
            ? 'تسجيل أوفر تايم'
            : 'Add Overtime'
      }
      subtitle={props.localDate}
      locale={locale}
      testID="work-ot-modal"
      closeTestID="work-ot-close-btn"
      onClose={props.onClose}
      footer={
        <Pressable
          testID="work-ot-save-btn"
          accessibilityRole="button"
          disabled={props.busy}
          onPress={handleSubmit}
          style={[styles.saveBtn, props.busy && styles.disabled]}
        >
          <Text style={styles.saveBtnText}>
            {locale === 'ar' ? 'حفظ الأوفر تايم' : 'Save Overtime'}
          </Text>
        </Pressable>
      }
    >
      <View style={[styles.row, { flexDirection: rowDir }]}>
        {chip('work-ot-mode-duration', locale === 'ar' ? 'بالساعات/الدقائق' : 'Hours/Minutes', mode === 'duration', () => setMode('duration'))}
        {chip('work-ot-mode-time', locale === 'ar' ? 'بوقت البداية والنهاية' : 'Start/End Time', mode === 'time', () => setMode('time'))}
      </View>

      {mode === 'duration' ? (
        <View style={[styles.row, { flexDirection: rowDir }]}>
          <View style={styles.half}>
            <LabeledField
              label={locale === 'ar' ? 'ساعات' : 'Hours'}
              value={hoursInput}
              onChangeText={setHoursInput}
              keyboardType="number-pad"
              locale={locale}
              testID="work-ot-hours-input"
            />
          </View>
          <View style={styles.half}>
            <LabeledField
              label={locale === 'ar' ? 'دقائق' : 'Minutes'}
              value={minutesInput}
              onChangeText={setMinutesInput}
              keyboardType="number-pad"
              locale={locale}
              testID="work-ot-minutes-input"
            />
          </View>
        </View>
      ) : (
        <View style={[styles.row, { flexDirection: rowDir }]}>
          <View style={styles.half}>
            <LabeledField
              label={locale === 'ar' ? 'البداية (HH:MM)' : 'Start (HH:MM)'}
              value={startInput}
              onChangeText={setStartInput}
              locale={locale}
              testID="work-ot-start-input"
            />
          </View>
          <View style={styles.half}>
            <LabeledField
              label={locale === 'ar' ? 'النهاية (HH:MM)' : 'End (HH:MM)'}
              value={endInput}
              onChangeText={setEndInput}
              locale={locale}
              testID="work-ot-end-input"
            />
          </View>
        </View>
      )}

      <Text style={[styles.label, { textAlign: align }]}>
        {locale === 'ar' ? 'طريقة الحساب' : 'Rate'}
      </Text>
      <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
        {chip('work-ot-rate-default', locale === 'ar' ? 'افتراضي الوظيفة' : 'Job Default', rateChoice === 'DEFAULT', () => setRateChoice('DEFAULT'))}
        {chip('work-ot-rate-multiplier', locale === 'ar' ? 'معامل' : 'Multiplier', rateChoice === 'MULTIPLIER', () => setRateChoice('MULTIPLIER'))}
        {chip('work-ot-rate-fixed-hourly', locale === 'ar' ? 'مبلغ ثابت/ساعة' : 'Fixed/Hour', rateChoice === 'FIXED_HOURLY', () => setRateChoice('FIXED_HOURLY'))}
        {chip('work-ot-rate-fixed-task', locale === 'ar' ? 'مبلغ ثابت للمهمة' : 'Fixed Task', rateChoice === 'FIXED_TASK', () => setRateChoice('FIXED_TASK'))}
      </View>

      {rateChoice === 'MULTIPLIER' ? (
        <>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {MULTIPLIER_PRESETS.map((preset) =>
              chip(
                `work-ot-mult-${preset.label}`,
                preset.label,
                Math.round(Number.parseFloat(multiplierInput || '0') * 10_000) === preset.bps,
                () => setMultiplierInput(String(preset.bps / 10_000)),
              ),
            )}
          </View>
          <LabeledField
            label={locale === 'ar' ? 'المعامل (يمكن أي قيمة صالحة)' : 'Multiplier (any valid value)'}
            value={multiplierInput}
            onChangeText={setMultiplierInput}
            keyboardType="decimal-pad"
            locale={locale}
            testID="work-ot-multiplier-input"
          />
        </>
      ) : null}

      {rateChoice === 'FIXED_HOURLY' || rateChoice === 'FIXED_TASK' ? (
        <LabeledField
          label={
            rateChoice === 'FIXED_HOURLY'
              ? locale === 'ar'
                ? 'المبلغ الثابت لكل ساعة'
                : 'Fixed amount per hour'
              : locale === 'ar'
                ? 'المبلغ الثابت للمهمة'
                : 'Fixed task amount'
          }
          value={fixedAmountInput}
          onChangeText={setFixedAmountInput}
          keyboardType="decimal-pad"
          locale={locale}
          testID="work-ot-fixed-amount-input"
        />
      ) : null}

      <Text style={[styles.label, { textAlign: align }]}>
        {locale === 'ar' ? 'الربط بوردية' : 'Link to Shift'}
      </Text>
      <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
        {chip('work-ot-link-none', locale === 'ar' ? 'بدون ربط (يوم فقط)' : 'Unlinked (Day)', shiftId === null, () => setShiftId(null))}
        {props.dayShifts.map((sh) =>
          chip(
            `work-ot-link-${sh.id}`,
            `${sh.plannedStartUtc.slice(11, 16)}–${sh.plannedEndUtc.slice(11, 16)} UTC`,
            shiftId === sh.id,
            () => setShiftId(sh.id),
          ),
        )}
      </View>

      <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
        {chip(
          'work-ot-holiday-toggle',
          locale === 'ar' ? 'ينطبق في الإجازة الرسمية' : 'Applies on Holiday',
          appliesOnHoliday,
          () => setAppliesOnHoliday((v) => !v),
        )}
      </View>

      <LabeledField
        label={locale === 'ar' ? 'ملاحظة (اختياري)' : 'Note (optional)'}
        value={noteInput}
        onChangeText={setNoteInput}
        locale={locale}
        testID="work-ot-note-input"
      />

      {errorText ? (
        <Text testID="work-ot-error" style={[styles.error, { textAlign: align }]}>
          {errorText}
        </Text>
      ) : null}
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: SPACING.sm },
  half: { flex: 1 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  chip: {
    minHeight: 40,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: LIGHT_PALETTE.workAccent, borderColor: LIGHT_PALETTE.workAccent },
  chipText: { fontSize: 13, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  chipTextActive: { color: LIGHT_PALETTE.onAccent },
  label: { fontSize: 13, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  error: { fontSize: 13, color: LIGHT_PALETTE.negative },
  saveBtn: {
    minHeight: 48,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.workAccent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: { color: LIGHT_PALETTE.onAccent, fontWeight: '700', fontSize: 15 },
  disabled: { opacity: 0.5 },
});
