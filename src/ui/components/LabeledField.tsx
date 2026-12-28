import React from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../theme/tokens';

export interface LabeledFieldProps extends Omit<TextInputProps, 'style'> {
  readonly label: string;
  readonly required?: boolean;
  readonly locale?: AppLocale;
  readonly helperText?: string;
  readonly errorText?: string | null;
  readonly unit?: string;
  readonly containerStyle?: ViewStyle;
}

/**
 * Accessible form input with a permanent visible label independent of placeholder (UX-04).
 */
export function LabeledField({
  label,
  required = false,
  locale = 'ar',
  helperText,
  errorText,
  unit,
  containerStyle,
  testID,
  accessibilityLabel,
  ...inputProps
}: LabeledFieldProps): React.JSX.Element {
  const align = textAlignForLocale(locale);
  const writingDirection = writingDirectionForLocale(locale);
  const baseLabel = unit ? `${label} (${unit})` : label;

  return (
    <View style={[styles.wrap, containerStyle]}>
      <Text style={[styles.label, { textAlign: align, writingDirection }]}>
        {required ? `${baseLabel} *` : baseLabel}
      </Text>
      <TextInput
        testID={testID}
        accessibilityLabel={accessibilityLabel ?? label}
        placeholderTextColor={LIGHT_PALETTE.textSecondary}
        style={[
          styles.input,
          { textAlign: align, writingDirection },
          errorText ? styles.inputError : null,
        ]}
        {...inputProps}
      />
      {errorText ? (
        <Text style={[styles.error, { textAlign: align, writingDirection }]}>{errorText}</Text>
      ) : helperText ? (
        <Text style={[styles.helper, { textAlign: align, writingDirection }]}>{helperText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 4,
  },
  label: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  input: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    backgroundColor: LIGHT_PALETTE.background,
    color: LIGHT_PALETTE.textPrimary,
    fontSize: TYPOGRAPHY.bodySize,
  },
  inputError: {
    borderColor: LIGHT_PALETTE.negative,
  },
  helper: {
    fontSize: 12,
    color: LIGHT_PALETTE.textSecondary,
  },
  error: {
    fontSize: 12,
    color: LIGHT_PALETTE.negative,
    fontWeight: '600',
  },
});
