import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import type { BackupFileInfo } from '../../platform/native/backupFiles';
import type {
  BootstrappedAppContext,
  EncryptionVerificationReport,
  SwapRollbackSelfTestReport,
} from '../../platform/native/bootstrap';
import type { SwbakManifest } from '../../services/backup/backupPackage';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface DiagnosticsScreenRouteProps {
  readonly runtime: BootstrappedAppContext;
  readonly locale?: AppLocale;
  readonly onRestored?: () => void;
  /** Optional explicit override for tests; defaults to `runtime.showTestDiagnostics`. */
  readonly showTestDiagnostics?: boolean;
}

/**
 * Real Settings, Security Diagnostics, Encrypted `.swbak` Backup/Restore, Export, & App Lock route.
 * Distinct success vs failure `testID`s (Engineering Lesson 24) and zero raw SQL or secret leaks.
 * Diagnostic key fingerprints and fault-injection self-tests are gated strictly to test builds.
 */
export function DiagnosticsScreenRoute({
  runtime,
  locale = 'ar',
  onRestored,
  showTestDiagnostics,
}: DiagnosticsScreenRouteProps): React.JSX.Element {
  const testDiagnosticsVisible = showTestDiagnostics ?? runtime.showTestDiagnostics;
  const [report, setReport] = useState<EncryptionVerificationReport | null>(null);
  const [swapSelfTest, setSwapSelfTest] = useState<SwapRollbackSelfTestReport | null>(null);
  const [ledgerBalanced, setLedgerBalanced] = useState<boolean | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Encrypted .swbak Backup & Restore state
  const [backupPassword, setBackupPassword] = useState('');
  const [backups, setBackups] = useState<readonly BackupFileInfo[]>([]);
  const [previewManifest, setPreviewManifest] = useState<SwbakManifest | null>(null);
  const [backupCreateStatus, setBackupCreateStatus] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );
  const [restoreStatus, setRestoreStatus] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  // Export & App Lock state
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [lockEnabled, setLockEnabled] = useState(false);

  const { busy, runExclusive } = useActionLock();
  const align = locale === 'ar' ? arabicAlign(true) : 'left';

  const refreshBackups = useCallback(() => {
    try {
      setBackups(runtime.listBackups());
    } catch {
      setBackups([]);
    }
  }, [runtime]);

  useEffect(() => {
    refreshBackups();
    void runtime.appLock.isLockEnabled().then(setLockEnabled).catch(() => setLockEnabled(false));
  }, [refreshBackups, runtime]);

  const runSelfTest = useCallback(
    () =>
      runExclusive(async () => {
        setErrorText(null);
        try {
          const encReport = await runtime.verifyEncryptionAtRest();
          const balCheck = await runtime.ledger.verifyAllJournalsBalanced();
          setReport(encReport);
          setLedgerBalanced(balCheck.ok);
        } catch (err) {
          setErrorText(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
        }
      }),
    [locale, runExclusive, runtime],
  );

  const runSwapTest = useCallback(
    () =>
      runExclusive(async () => {
        setErrorText(null);
        try {
          const res = await runtime.runSwapRollbackSelfTest();
          setSwapSelfTest(res);
        } catch (err) {
          setErrorText(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
        }
      }),
    [locale, runExclusive, runtime],
  );

  const handleCreateBackup = useCallback(
    () =>
      runExclusive(async () => {
        setBackupCreateStatus(null);
        setRestoreStatus(null);
        try {
          const res = await runtime.createEncryptedBackup(backupPassword);
          setPreviewManifest(res.manifest);
          refreshBackups();
          setBackupCreateStatus({
            ok: true,
            text:
              locale === 'ar'
                ? `تم إنشاء نسخة .swbak مشفّرة (${res.manifest.rowCount} سجل، ${res.bytesLength} بايت).`
                : `Encrypted .swbak created (${res.manifest.rowCount} rows, ${res.bytesLength} bytes).`,
          });
        } catch (err) {
          setBackupCreateStatus({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [backupPassword, locale, refreshBackups, runExclusive, runtime],
  );

  const handleInspectLatest = useCallback(
    () =>
      runExclusive(async () => {
        setRestoreStatus(null);
        refreshBackups();
        const latest = runtime.listBackups()[0];
        if (!latest) {
          setRestoreStatus({
            ok: false,
            text: locale === 'ar' ? 'لا توجد نسخ احتياطية .swbak بعد.' : 'No .swbak backups found.',
          });
          return;
        }
        try {
          const manifest = await runtime.inspectBackupFile(latest.uri);
          setPreviewManifest(manifest);
        } catch (err) {
          setRestoreStatus({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [locale, refreshBackups, runExclusive, runtime],
  );

  const handleRestoreLatest = useCallback(
    () =>
      runExclusive(async () => {
        setRestoreStatus(null);
        const latest = runtime.listBackups()[0];
        if (!latest) {
          setRestoreStatus({
            ok: false,
            text: locale === 'ar' ? 'لا توجد نسخة احتياطية للاستعادة.' : 'No backup file available.',
          });
          return;
        }
        try {
          const result = await runtime.restoreEncryptedBackupFile(latest.uri, backupPassword);
          setRestoreStatus({
            ok: true,
            text:
              locale === 'ar'
                ? `تمت الاستعادة الذرّية والتحقق بنجاح (${result.rowCount} سجل).`
                : `Atomic restore verified (${result.rowCount} rows).`,
          });
          onRestored?.();
        } catch (err) {
          setRestoreStatus({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [backupPassword, locale, onRestored, runExclusive, runtime],
  );

  const handleExport = useCallback(
    () =>
      runExclusive(async () => {
        try {
          const [csv, json] = await Promise.all([
            runtime.exporter.exportTransactionsCsv(runtime.bookId),
            runtime.exporter.exportBookJson(runtime.bookId),
          ]);
          setExportStatus(
            locale === 'ar'
              ? `تصدير جاهز: CSV (${csv.rowCount} سجل) وJSON (${json.accounts.length} حساب).`
              : `Export ready: CSV (${csv.rowCount} rows), JSON (${json.accounts.length} accounts).`,
          );
        } catch (err) {
          setExportStatus(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
        }
      }),
    [locale, runExclusive, runtime],
  );

  const handleEnablePin = useCallback(
    () =>
      runExclusive(async () => {
        try {
          await runtime.appLock.setPin(pinInput, false);
          setPinInput('');
          setLockEnabled(true);
        } catch (err) {
          setErrorText(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
        }
      }),
    [locale, pinInput, runExclusive, runtime],
  );

  const allPassed =
    report !== null &&
    report.cipherVersion.length > 0 &&
    report.headerIsCiphertext &&
    report.wrongKeyRefused &&
    report.syntheticIsolationEnforced &&
    report.integrityOk &&
    report.foreignKeysOk &&
    ledgerBalanced === true;

  return (
    <ScrollView
      testID="screen-settings"
      style={styles.scroll}
      contentContainerStyle={styles.container}
    >
      {/* 1. SQLCipher & Ledger Diagnostics */}
      <View style={styles.card}>
        <Text testID="screen-settings-title" style={[styles.title, { textAlign: align }]}>
          {locale === 'ar' ? 'الإعدادات والأمان والنسخ الاحتياطي' : 'Settings, Security & Backup'}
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
              {locale === 'ar'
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
                    ? 'التشفير والعزل والقيود سليمة'
                    : 'ENCRYPTION, ISOLATION & LEDGER VERIFIED'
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

            {testDiagnosticsVisible && (
              <View testID="diag-key-fingerprint">
                <Text style={[styles.detail, { textAlign: align }]}>
                  Key FP: {report.keyFingerprint}
                </Text>
              </View>
            )}

            <View testID={report.wrongKeyRefused ? 'diag-wrong-key-pass' : 'diag-wrong-key-fail'}>
              <Text style={[styles.detail, { textAlign: align }]}>
                Wrong Key: {report.wrongKeyRefused ? `REFUSED (${report.wrongKeyErrorCode ?? ''})` : 'ACCEPTED'}
              </Text>
            </View>

            <View
              testID={report.syntheticIsolationEnforced ? 'diag-isolation-pass' : 'diag-isolation-fail'}
            >
              <Text style={[styles.detail, { textAlign: align }]}>
                REAL/SYNTHETIC Isolation: {report.syntheticIsolationEnforced ? 'ENFORCED' : 'FAILED'}
              </Text>
            </View>

            <View testID={ledgerBalanced ? 'diag-ledger-balanced-pass' : 'diag-ledger-balanced-fail'}>
              <Text style={[styles.detail, { textAlign: align }]}>
                Integrity: {report.integrityOk && report.foreignKeysOk && ledgerBalanced ? 'OK' : 'FAIL'}
              </Text>
            </View>
          </View>
        )}

        {testDiagnosticsVisible && (
          <View style={styles.row}>
            <View testID="diag-run-swap-selftest-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void runSwapTest()}
                style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
              >
                <Text style={styles.secondaryBtnText}>
                  {locale === 'ar'
                    ? 'اختبار فشل التبديل والرجوع الذرّي (معزول)'
                    : 'Run Isolated Mid-Swap Rollback Self-Test'}
                </Text>
              </Pressable>
            </View>
            {swapSelfTest !== null && (
              <View
                testID={swapSelfTest.passed ? 'diag-swap-selftest-pass' : 'diag-swap-selftest-fail'}
                style={[styles.badge, swapSelfTest.passed ? styles.badgePass : styles.badgeFail]}
              >
                <Text style={styles.badgeText}>
                  {swapSelfTest.passed
                    ? `SWAP ROLLBACK OK (${swapSelfTest.failureCode ?? ''})`
                    : `SWAP ROLLBACK FAIL (${swapSelfTest.failureCode ?? 'ERR'})`}
                </Text>
              </View>
            )}
          </View>
        )}
      </View>

      {/* 2. Encrypted .swbak Backup & Atomic Restore (S02–S04) */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align }]}>
          {locale === 'ar' ? 'النسخ الاحتياطي المشفّر (.swbak) والاستعادة' : 'Encrypted Backup (.swbak) & Restore'}
        </Text>
        <Text style={[styles.label, { textAlign: align }]}>
          {locale === 'ar'
            ? 'تحذير: فقدان كلمة مرور النسخة يعني تعذّر فك تشفيرها. النسخة قابلة للاستعادة على تثبيت جديد.'
            : 'Warning: Losing the backup password means the backup cannot be recovered. Portable across fresh installs.'}
        </Text>

        <TextInput
          testID="backup-password-input"
          value={backupPassword}
          onChangeText={setBackupPassword}
          secureTextEntry
          placeholder={locale === 'ar' ? 'كلمة مرور النسخة (6 أحرف فأكثر)' : 'Backup password (6+ chars)'}
          style={[styles.input, { textAlign: align }]}
        />

        <View testID="backup-create-btn">
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleCreateBackup()}
            style={[styles.button, busy && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>
              {locale === 'ar' ? 'إنشاء نسخة احتياطية مشفّرة' : 'Create Encrypted Backup'}
            </Text>
          </Pressable>
        </View>

        {backupCreateStatus !== null && (
          <View
            testID={backupCreateStatus.ok ? 'backup-create-status-ok' : 'backup-create-status-failed'}
            style={[styles.reportBox, !backupCreateStatus.ok && styles.errorBox]}
          >
            <Text style={[styles.detail, { textAlign: align }]}>{backupCreateStatus.text}</Text>
          </View>
        )}

        <Text testID="backup-count-label" style={[styles.label, { textAlign: align }]}>
          {locale === 'ar' ? `النسخ المتاحة على الجهاز: ${backups.length}` : `Backups on device: ${backups.length}`}
        </Text>

        {previewManifest !== null && (
          <View testID="backup-preview-box" style={styles.reportBox}>
            <Text style={[styles.detail, { textAlign: align }]}>
              {`Kind=${previewManifest.databaseKind} | Schema=v${previewManifest.schemaVersion} | Rows=${previewManifest.rowCount}`}
            </Text>
          </View>
        )}

        <View style={styles.actionRow}>
          <View testID="backup-refresh-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleInspectLatest()}
              style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
            >
              <Text style={styles.secondaryBtnText}>
                {locale === 'ar' ? 'معاينة أحدث نسخة' : 'Preview Latest'}
              </Text>
            </Pressable>
          </View>
          <View testID="backup-restore-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleRestoreLatest()}
              style={[styles.button, busy && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>
                {locale === 'ar' ? 'استعادة ذرّية' : 'Atomic Restore'}
              </Text>
            </Pressable>
          </View>
        </View>

        {restoreStatus !== null && (
          <View
            testID={restoreStatus.ok ? 'backup-restore-status-ok' : 'backup-restore-status-failed'}
            style={[styles.reportBox, !restoreStatus.ok && styles.errorBox]}
          >
            <Text style={[styles.detail, { textAlign: align }]}>{restoreStatus.text}</Text>
          </View>
        )}
      </View>

      {/* 3. CSV/JSON Export (F22) & App Lock PIN (S01) */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align }]}>
          {locale === 'ar' ? 'التصدير وقفل التطبيق (PIN)' : 'Export & App Lock (PIN)'}
        </Text>
        <View testID="export-run-btn">
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleExport()}
            style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
          >
            <Text style={styles.secondaryBtnText}>
              {locale === 'ar' ? 'تصدير CSV و JSON' : 'Export CSV & JSON'}
            </Text>
          </Pressable>
        </View>
        {exportStatus !== null && (
          <Text testID="export-status-ok" style={[styles.detail, { textAlign: align }]}>
            {exportStatus}
          </Text>
        )}

        <Text style={[styles.label, { textAlign: align }]}>
          {locale === 'ar'
            ? 'قفل التطبيق يحمي الهاتف المفتوح فقط (تشفير القاعدة مستقل عبر SQLCipher).'
            : 'App Lock protects an unlocked phone only (DB encryption is separate via SQLCipher).'}
        </Text>
        <Text testID="applock-status-badge" style={[styles.detail, { textAlign: align }]}>
          {lockEnabled
            ? locale === 'ar'
              ? 'قفل PIN: مفعّل'
              : 'PIN Lock: ENABLED'
            : locale === 'ar'
              ? 'قفل PIN: غير مفعّل'
              : 'PIN Lock: DISABLED'}
        </Text>
        <TextInput
          testID="applock-pin-input"
          value={pinInput}
          onChangeText={setPinInput}
          keyboardType="number-pad"
          secureTextEntry
          placeholder={locale === 'ar' ? 'أدخل رمز PIN (4–12 رقمًا)' : 'Enter 4-12 digit PIN'}
          style={[styles.input, { textAlign: align }]}
        />
        <View testID="applock-enable-btn">
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleEnablePin()}
            style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
          >
            <Text style={styles.secondaryBtnText}>
              {locale === 'ar' ? 'حفظ رمز PIN' : 'Save PIN Lock'}
            </Text>
          </Pressable>
        </View>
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
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  title: {
    fontSize: TYPOGRAPHY.titleSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  heading: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  row: {
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_PALETTE.border,
    paddingBottom: SPACING.xs,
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
  button: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
  },
  secondaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    paddingHorizontal: SPACING.md,
  },
  secondaryBtnText: {
    color: LIGHT_PALETTE.textPrimary,
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  half: {
    flex: 1,
  },
  reportBox: {
    gap: SPACING.xs,
    padding: SPACING.sm,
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
