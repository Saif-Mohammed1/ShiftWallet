import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import type {
  BootstrappedAppContext,
  EncryptionVerificationReport,
} from '../../platform/native/bootstrap';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface DiagnosticsScreenRouteProps {
  readonly runtime: BootstrappedAppContext;
  readonly locale?: AppLocale;
}

/**
 * Real Settings/Diagnostics route wired directly to the live encrypted SQLite database.
 * Exposes zero secrets or raw SQL — proves SQLCipher version, ciphertext header on disk,
 * wrong-key refusal, and double-entry balance integrity.
 */
export function DiagnosticsScreenRoute({
  runtime,
  locale = 'ar',
}: DiagnosticsScreenRouteProps): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<EncryptionVerificationReport | null>(null);
  const [ledgerBalanced, setLedgerBalanced] = useState<boolean | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const align = locale === 'ar' ? arabicAlign(true) : 'left';

  const runSelfTest = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setErrorText(null);
    try {
      const [encReport, balCheck] = await Promise.all([
        runtime.verifyEncryptionAtRest(),
        runtime.ledger.verifyAllJournalsBalanced(),
      ]);
      setReport(encReport);
      setLedgerBalanced(balCheck.ok);
    } catch (err) {
      setErrorText(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
    } finally {
      setBusy(false);
    }
  }, [busy, locale, runtime]);

  const allPassed =
    report !== null &&
    report.cipherVersion.length > 0 &&
    report.headerIsCiphertext &&
    report.wrongKeyRefused &&
    report.integrityOk &&
    report.foreignKeysOk &&
    ledgerBalanced === true;

  return (
    <ScrollView
      testID="screen-settings"
      style={styles.scroll}
      contentContainerStyle={styles.container}
    >
      <View style={styles.card}>
        <Text testID="screen-settings-title" style={[styles.title, { textAlign: align }]}>
          {locale === 'ar' ? 'الإعدادات والتشخيص الأمني' : 'Settings & Security Diagnostics'}
        </Text>

        <View testID="diag-status-ready" style={styles.row}>
          <Text style={[styles.label, { textAlign: align }]}>
            {locale === 'ar' ? 'نوع قاعدة البيانات' : 'Database Kind'}
          </Text>
          <Text testID="diag-db-kind" style={[styles.value, { textAlign: align }]}>
            {runtime.kind}
          </Text>
        </View>

        <View style={styles.row}>
          <Text style={[styles.label, { textAlign: align }]}>SQLCipher</Text>
          <Text testID="diag-cipher-version" style={[styles.value, { textAlign: align }]}>
            {runtime.cipherVersion}
          </Text>
        </View>

        <View testID="diag-run-security-check">
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void runSelfTest()}
            style={[styles.button, busy && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>
              {busy
                ? locale === 'ar'
                  ? 'جاري الفحص...'
                  : 'Verifying...'
                : locale === 'ar'
                  ? 'فحص التشفير والمفتاح الخاطئ والقيود'
                  : 'Verify Encryption, Wrong-Key Refusal & Ledger'}
            </Text>
          </Pressable>
        </View>

        {errorText !== null && (
          <View testID="diag-error-box" style={styles.errorBox}>
            <Text style={[styles.errorText, { textAlign: align }]}>{errorText}</Text>
          </View>
        )}

        {report !== null && (
          <View testID="diag-report-panel" style={styles.reportBox}>
            <View
              testID={allPassed ? 'diag-verdict-pass' : 'diag-verdict-fail'}
              style={[styles.badge, allPassed ? styles.badgePass : styles.badgeFail]}
            >
              <Text style={styles.badgeText}>
                {allPassed
                  ? locale === 'ar'
                    ? 'التشفير والقيود سليمة'
                    : 'ENCRYPTION & LEDGER VERIFIED'
                  : locale === 'ar'
                    ? 'فشل أحد فحوصات السلامة'
                    : 'SECURITY CHECK FAILED'}
              </Text>
            </View>

            <View testID={report.headerIsCiphertext ? 'diag-header-encrypted' : 'diag-header-plaintext'}>
              <Text style={[styles.detail, { textAlign: align }]}>
                Header: {report.headerIsCiphertext ? 'CIPHERTEXT' : 'PLAINTEXT'}
              </Text>
            </View>

            <View testID={report.wrongKeyRefused ? 'diag-wrong-key-pass' : 'diag-wrong-key-fail'}>
              <Text style={[styles.detail, { textAlign: align }]}>
                Wrong Key: {report.wrongKeyRefused ? `REFUSED (${report.wrongKeyErrorCode ?? ''})` : 'ACCEPTED'}
              </Text>
            </View>

            <View testID={ledgerBalanced ? 'diag-ledger-balanced-pass' : 'diag-ledger-balanced-fail'}>
              <Text style={[styles.detail, { textAlign: align }]}>
                Integrity: {report.integrityOk && report.foreignKeysOk && ledgerBalanced ? 'OK' : 'FAIL'}
              </Text>
            </View>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
  },
  container: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  title: {
    fontSize: TYPOGRAPHY.titleSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  row: {
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_PALETTE.border,
    paddingBottom: SPACING.sm,
  },
  label: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
  },
  value: {
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
    color: LIGHT_PALETTE.textPrimary,
  },
  button: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
  reportBox: {
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  badge: {
    paddingVertical: SPACING.xs,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    alignSelf: 'flex-start',
  },
  badgePass: {
    backgroundColor: LIGHT_PALETTE.positive,
  },
  badgeFail: {
    backgroundColor: LIGHT_PALETTE.negative,
  },
  badgeText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: TYPOGRAPHY.captionSize,
  },
  detail: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textPrimary,
  },
  errorBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: '#FEE2E2',
  },
  errorText: {
    color: LIGHT_PALETTE.negative,
    fontSize: TYPOGRAPHY.captionSize,
  },
});
