import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { formatMinuteOfDay, parseTimeToMinuteOfDay } from '../../core/domain/work/shiftTime';
import { rowDirectionForLocale, textAlignForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../theme/tokens';

export interface TimePickerFieldProps {
  readonly label: string;
  readonly value: string; // HH:MM (24-hour)
  readonly onChange: (nextTime: string) => void;
  readonly locale: AppLocale;
  readonly testID?: string;
  readonly helper?: string;
  readonly disabled?: boolean;
}

function timeStringToDate(hhmm: string): Date {
  const d = new Date();
  try {
    const mins = parseTimeToMinuteOfDay(hhmm);
    d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  } catch {
    d.setHours(9, 0, 0, 0);
  }
  return d;
}

/**
 * Unified 24-hour Shift Time Picker (v0.4.3):
 * - Opens Android/iOS Native Time Picker dialog (`is24Hour={true}`) when tapping the picker button.
 * - Supports direct 24-hour manual input (`HH:MM`) right in the field (normalizes `7:00 -> 07:00` on blur).
 * - Displays explicit LTR time text (`07:00`, `15:00`) so Arabic RTL never reverses digits.
 */
export function TimePickerField({
  label,
  value,
  onChange,
  locale,
  testID,
  helper,
  disabled = false,
}: TimePickerFieldProps): React.JSX.Element {
  const [pickerVisible, setPickerVisible] = useState(false);
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);

  const isValid = useMemo(() => {
    try {
      parseTimeToMinuteOfDay(value);
      return true;
    } catch {
      return false;
    }
  }, [value]);

  const handleNativeChange = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') {
      setPickerVisible(false);
    }
    if (event.type === 'dismissed' || !selected) {
      setPickerVisible(false);
      return;
    }
    const totalMin = selected.getHours() * 60 + selected.getMinutes();
    onChange(formatMinuteOfDay(totalMin));
    if (Platform.OS !== 'android') {
      setPickerVisible(false);
    }
  };

  const handleBlur = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    try {
      const mins = parseTimeToMinuteOfDay(trimmed);
      onChange(formatMinuteOfDay(mins));
    } catch {
      // Keep raw text so user sees inline validation feedback
    }
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { textAlign: align }]}>{label}</Text>
      <View style={[styles.inputRow, !isValid && styles.inputRowError, { flexDirection: rowDir }]}>
        <TextInput
          testID={testID}
          value={value}
          onChangeText={onChange}
          onBlur={handleBlur}
          editable={!disabled}
          placeholder="07:00"
          placeholderTextColor={LIGHT_PALETTE.textSecondary}
          keyboardType="numbers-and-punctuation"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={5}
          style={[styles.input, { textAlign: 'left', writingDirection: 'ltr' }]}
        />
        <Pressable
          testID={testID ? `${testID}-native-btn` : undefined}
          accessibilityRole="button"
          accessibilityLabel={
            locale === 'ar' ? `اختيار ${label} من الساعة` : `Pick ${label} with clock`
          }
          disabled={disabled}
          onPress={() => setPickerVisible(true)}
          style={[styles.clockBtn, disabled && styles.clockBtnDisabled]}
        >
          <Text style={styles.clockBtnText}>
            {locale === 'ar' ? '🕐 ساعة' : '🕐 Pick'}
          </Text>
        </Pressable>
      </View>

      {!isValid && value.trim().length > 0 && (
        <Text style={[styles.errText, { textAlign: align }]}>
          {locale === 'ar'
            ? 'أدخل الوقت بصيغة 24 ساعة (مثال: 07:00 أو 19:00).'
            : 'Enter 24-hour time (e.g. 07:00 or 19:00).'}
        </Text>
      )}
      {helper && isValid && (
        <Text style={[styles.helperText, { textAlign: align }]}>{helper}</Text>
      )}

      {pickerVisible && (
        <DateTimePicker
          testID={testID ? `${testID}-native-dialog` : undefined}
          value={timeStringToDate(value)}
          mode="time"
          is24Hour
          display="default"
          onChange={handleNativeChange}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 4,
  },
  label: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textSecondary,
  },
  inputRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: TOUCH_TARGET_MIN_DP,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.background,
    paddingHorizontal: SPACING.xs,
    gap: SPACING.xs,
  },
  inputRowError: {
    borderColor: LIGHT_PALETTE.negative,
    backgroundColor: '#FEF2F2',
  },
  input: {
    flex: 1,
    minHeight: 42,
    paddingHorizontal: SPACING.xs,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  clockBtn: {
    minHeight: 34,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: '#EDE9FE',
    borderWidth: 1,
    borderColor: '#C4B5FD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clockBtnDisabled: {
    opacity: 0.45,
  },
  clockBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#5B21B6',
  },
  helperText: {
    fontSize: 11,
    color: LIGHT_PALETTE.textSecondary,
  },
  errText: {
    fontSize: 11,
    fontWeight: '600',
    color: LIGHT_PALETTE.negative,
  },
});
