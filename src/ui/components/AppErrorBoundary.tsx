import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { STRINGS } from '../../i18n/strings';
import { safeDiagnosticCode } from '../errors/errorSentence';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../theme/tokens';

export interface AppErrorBoundaryProps {
  readonly locale?: AppLocale;
  readonly children: React.ReactNode;
}

interface AppErrorBoundaryState {
  readonly error: unknown | null;
}

/**
 * Top-level React Error Boundary (closes the gap identified in Language Notebook audit).
 * Never displays raw SQL or sensitive values; shows safe diagnostic code + retry action.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(_error: unknown): void {
    // Error details intentionally withheld from UI; safeDiagnosticCode exposes code only.
  }

  private readonly handleReset = (): void => {
    this.setState({ error: null });
  };

  override render(): React.ReactNode {
    if (this.state.error === null) {
      return this.props.children;
    }

    const locale = this.props.locale ?? 'ar';
    const copy = STRINGS[locale].errors;
    const isRTL = locale === 'ar';
    const align = isRTL ? arabicAlign(true) : 'left';
    const code = safeDiagnosticCode(this.state.error);

    return (
      <View testID="app-error-boundary" style={styles.container}>
        <View style={styles.card}>
          <Text testID="error-boundary-title" style={[styles.title, { textAlign: align }]}>
            {copy.unexpectedCrashTitle}
          </Text>
          <Text style={[styles.body, { textAlign: align }]}>{copy.unexpectedCrashBody}</Text>
          <Text testID="error-boundary-code" selectable style={[styles.code, { textAlign: align }]}>
            {copy.diagnosticCodeLabel}: {code}
          </Text>
          <View testID="error-boundary-retry">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.retryAction}
              onPress={this.handleReset}
              style={styles.button}
            >
              <Text style={styles.buttonText}>{copy.retryAction}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    padding: SPACING.lg,
    backgroundColor: LIGHT_PALETTE.background,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    gap: SPACING.md,
  },
  title: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.negative,
  },
  body: {
    fontSize: TYPOGRAPHY.bodySize,
    color: LIGHT_PALETTE.textPrimary,
  },
  code: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  button: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
  },
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
});
