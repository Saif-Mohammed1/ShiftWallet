import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import appConfig from '../../../app.json';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import { getTodayLocalDate, type AppLocale, type WeekStartDay } from '../../i18n/formatDate';
import type { BackupFileInfo } from '../../platform/native/backupFiles';
import type {
  BootstrappedAppContext,
  EncryptionVerificationReport,
  SwapRollbackSelfTestReport,
} from '../../platform/native/bootstrap';
import type { SwbakManifest } from '../../services/backup/backupPackage';
import type { BookRecord } from '../../services/phase5/bookService';
import { LabeledField } from '../../ui/components/LabeledField';
import { ScreenShell } from '../../ui/components/ScreenShell';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

import { ExportCenterModal } from '../export/ExportCenterModal';

export interface DiagnosticsScreenRouteProps {
  readonly runtime: BootstrappedAppContext;
  readonly locale?: AppLocale;
  readonly onChangeLocale?: (next: AppLocale) => void;
  readonly weekStartsOn?: WeekStartDay;
  readonly onChangeWeekStartsOn?: (next: WeekStartDay) => void;
  readonly onOpenCategories?: () => void;
  readonly onSwitchBook?: (bookId: string) => Promise<void>;
  readonly onRestored?: () => void;
  /** Optional explicit override for tests; defaults to `runtime.showTestDiagnostics`. */
  readonly showTestDiagnostics?: boolean;
}

/**
 * Phase 4.1–5.1 User-Friendly Settings, Multi-Book Manager, Preferences, App Lock,
 * Encrypted `.swbak` v2 Backup/Restore, Unified Export Center, and Bottom Diagnostics.
 *
 * Diagnostic key fingerprints and fault-injection self-tests remain strictly gated to test builds.
 */
export function DiagnosticsScreenRoute({
  runtime,
  locale = 'ar',
  onChangeLocale,
  weekStartsOn = 6,
  onChangeWeekStartsOn,
  onOpenCategories,
  onSwitchBook,
  onRestored,
  showTestDiagnostics,
}: DiagnosticsScreenRouteProps): React.JSX.Element {
  const testDiagnosticsVisible = showTestDiagnostics ?? runtime.showTestDiagnostics;
  const [report, setReport] = useState<EncryptionVerificationReport | null>(null);
  const [swapSelfTest, setSwapSelfTest] = useState<SwapRollbackSelfTestReport | null>(null);
  const [ledgerBalanced, setLedgerBalanced] = useState<boolean | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Phase 5 Multi-Book state
  const [bookList, setBookList] = useState<readonly BookRecord[]>([]);
  const [booksExpanded, setBooksExpanded] = useState(false);
  const [newBookName, setNewBookName] = useState('');
  const [newBookCurrency, setNewBookCurrency] = useState('EGP');
  const [bookFeedback, setBookFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  // Encrypted .swbak Backup & Restore state
  const [backupPassword, setBackupPassword] = useState('');
  const [showBackupPassword, setShowBackupPassword] = useState(false);
  const [backups, setBackups] = useState<readonly BackupFileInfo[]>([]);
  const [pickedExternalFile, setPickedExternalFile] = useState<{
    readonly uri: string;
    readonly fileName: string;
  } | null>(null);
  const [previewManifest, setPreviewManifest] = useState<SwbakManifest | null>(null);
  const [backupCreateStatus, setBackupCreateStatus] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );
  const [restoreStatus, setRestoreStatus] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  // Export & App Lock state
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportCenterVisible, setExportCenterVisible] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinConfirmInput, setPinConfirmInput] = useState('');
  const [biometricWanted, setBiometricWanted] = useState(false);
  const [lockEnabled, setLockEnabled] = useState(false);
  const [lockFeedback, setLockFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  const { busy, runExclusive } = useActionLock();
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const refreshBackups = useCallback(() => {
    try {
      setBackups(runtime.listBackups());
    } catch {
      setBackups([]);
    }
  }, [runtime]);

  const refreshBooks = useCallback(async () => {
    if (!runtime.books) return;
    try {
      const list = await runtime.books.listBooks(false);
      setBookList(list);
    } catch {
      setBookList([]);
    }
  }, [runtime.books]);

  useEffect(() => {
    refreshBackups();
    void refreshBooks();
    void runtime.appLock.isLockEnabled().then(setLockEnabled).catch(() => setLockEnabled(false));
    if (typeof runtime.appLock.isBiometricEnabled === 'function') {
      void runtime.appLock.isBiometricEnabled().then(setBiometricWanted).catch(() => setBiometricWanted(false));
    }
  }, [refreshBackups, refreshBooks, runtime]);

  const activeBackupTargetUri = pickedExternalFile?.uri ?? backups[0]?.uri ?? null;
  const activeBackupTargetLabel =
    pickedExternalFile?.fileName ?? backups[0]?.fileName ?? null;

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
          setPickedExternalFile(null);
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

  const handleExportExternalBackup = useCallback(
    () =>
      runExclusive(async () => {
        setBackupCreateStatus(null);
        try {
          const res = await runtime.exportBackupToExternalDirectory(backupPassword);
          if (!res) {
            setBackupCreateStatus({
              ok: false,
              text: locale === 'ar' ? 'تم إلغاء اختيار المجلد.' : 'Folder selection cancelled.',
            });
            return;
          }
          setPreviewManifest(res.manifest);
          setBackupCreateStatus({
            ok: true,
            text:
              locale === 'ar'
                ? `تم حفظ النسخة المشفّرة في المجلد المختار: ${res.fileName} (${res.bytesLength} بايت).`
                : `Encrypted backup saved to selected folder: ${res.fileName} (${res.bytesLength} bytes).`,
          });
        } catch (err) {
          setBackupCreateStatus({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [backupPassword, locale, runExclusive, runtime],
  );

  const handlePickExternalBackup = useCallback(
    () =>
      runExclusive(async () => {
        setRestoreStatus(null);
        try {
          const picked = await runtime.pickExternalBackupFile();
          if (!picked) return;
          setPickedExternalFile(picked);
          const manifest = await runtime.inspectBackupFile(picked.uri);
          setPreviewManifest(manifest);
          setRestoreStatus({
            ok: true,
            text:
              locale === 'ar'
                ? `تم اختيار الملف: ${picked.fileName} — جاهز للاستعادة.`
                : `Selected file: ${picked.fileName} — ready to restore.`,
          });
        } catch (err) {
          setRestoreStatus({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [locale, runExclusive, runtime],
  );

  const handleInspectLatest = useCallback(
    () =>
      runExclusive(async () => {
        setRestoreStatus(null);
        refreshBackups();
        const targetUri = pickedExternalFile?.uri ?? runtime.listBackups()[0]?.uri;
        if (!targetUri) {
          setRestoreStatus({
            ok: false,
            text: locale === 'ar' ? 'لا توجد نسخ احتياطية .swbak بعد.' : 'No .swbak backups found.',
          });
          return;
        }
        try {
          const manifest = await runtime.inspectBackupFile(targetUri);
          setPreviewManifest(manifest);
        } catch (err) {
          setRestoreStatus({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [locale, pickedExternalFile?.uri, refreshBackups, runExclusive, runtime],
  );

  const handleRestoreLatest = useCallback(
    () =>
      runExclusive(async () => {
        setRestoreStatus(null);
        const targetUri = pickedExternalFile?.uri ?? runtime.listBackups()[0]?.uri;
        if (!targetUri) {
          setRestoreStatus({
            ok: false,
            text: locale === 'ar' ? 'لا توجد نسخة احتياطية للاستعادة.' : 'No backup file available.',
          });
          return;
        }
        try {
          const result = await runtime.restoreEncryptedBackupFile(targetUri, backupPassword);
          setRestoreStatus({
            ok: true,
            text:
              locale === 'ar'
                ? `تمت استعادة النسخة والتحقق منها بنجاح (${result.rowCount} سجل).`
                : `Backup restored and verified (${result.rowCount} rows).`,
          });
          onRestored?.();
        } catch (err) {
          setRestoreStatus({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [backupPassword, locale, onRestored, pickedExternalFile?.uri, runExclusive, runtime],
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
              ? `التصدير جاهز: CSV (${csv.rowCount} معاملة) وJSON (${json.accounts.length} حساب).`
              : `Export ready: CSV (${csv.rowCount} rows), JSON (${json.accounts.length} accounts).`,
          );
        } catch (err) {
          setExportStatus(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
        }
      }),
    [locale, runExclusive, runtime],
  );

  const handleExportXlsx = useCallback(
    () =>
      runExclusive(async () => {
        if (!runtime.richExporter) return;
        try {
          const xlsx = await runtime.richExporter.exportBookXlsx(runtime.bookId);
          let savedLabel = xlsx.fileName;
          if (runtime.exportBytesToExternalDirectory) {
            const picked = await runtime
              .exportBytesToExternalDirectory(
                xlsx.fileName,
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                xlsx.bytes,
              )
              .catch(() => null);
            if (picked) savedLabel = picked.fileName;
          }
          setExportStatus(
            locale === 'ar'
              ? `تم تجهيز Excel (.xlsx): ${savedLabel} (${xlsx.sheetNames.length} أوراق • ${xlsx.bytes.byteLength} بايت).`
              : `Excel (.xlsx) ready: ${savedLabel} (${xlsx.sheetNames.length} sheets • ${xlsx.bytes.byteLength} B).`,
          );
        } catch (err) {
          setExportStatus(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
        }
      }),
    [locale, runExclusive, runtime],
  );

  const handleExportPdf = useCallback(
    () =>
      runExclusive(async () => {
        if (!runtime.richExporter) return;
        try {
          const today = getTodayLocalDate();
          const ym = today.slice(0, 7);
          const [y, m] = ym.split('-').map(Number);
          const lastDay = new Date(Date.UTC(y || 2026, m || 12, 0)).getUTCDate();
          const startDate = `${ym}-01`;
          const endDate = `${ym}-${String(lastDay).padStart(2, '0')}`;
          const pdf = await runtime.richExporter.exportMonthlyStatementPdf({
            bookId: runtime.bookId,
            startDate,
            endDate,
            locale,
          });
          let savedLabel = pdf.pdfFileName;
          if (runtime.exportBytesToExternalDirectory) {
            const picked = await runtime
              .exportBytesToExternalDirectory(pdf.pdfFileName, 'application/pdf', pdf.pdfBytes)
              .catch(() => null);
            if (picked) savedLabel = picked.fileName;
          }
          setExportStatus(
            locale === 'ar'
              ? `تم تجهيز كشف الحساب PDF: ${savedLabel} (${pdf.pageCount} صفحة • ${pdf.pdfBytes.byteLength} بايت).`
              : `PDF Statement ready: ${savedLabel} (${pdf.pageCount} page(s) • ${pdf.pdfBytes.byteLength} B).`,
          );
        } catch (err) {
          setExportStatus(`${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`);
        }
      }),
    [locale, runExclusive, runtime],
  );

  const handleCreateBook = useCallback(
    () =>
      runExclusive(async () => {
        if (!runtime.books) return;
        setBookFeedback(null);
        try {
          const created = await runtime.books.createBook({
            name: newBookName,
            reportingCurrency: newBookCurrency,
          });
          setNewBookName('');
          await refreshBooks();
          if (onSwitchBook) {
            await onSwitchBook(created.id);
          }
          setBookFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? `تم إنشاء الدفتر «${created.name}» (${created.reportingCurrency}) وتفعيله.`
                : `Created and activated book "${created.name}" (${created.reportingCurrency}).`,
          });
        } catch (err) {
          setBookFeedback({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [locale, newBookCurrency, newBookName, onSwitchBook, refreshBooks, runExclusive, runtime.books],
  );

  const handleSelectBook = useCallback(
    (targetBookId: string) =>
      runExclusive(async () => {
        if (!onSwitchBook || targetBookId === runtime.bookId) return;
        try {
          await onSwitchBook(targetBookId);
          setBookFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم التبديل إلى الدفتر المحدد بعزل كامل.' : 'Switched active book (strictly isolated).',
          });
        } catch (err) {
          setBookFeedback({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [locale, onSwitchBook, runExclusive, runtime.bookId],
  );

  const handleArchiveBook = useCallback(
    (targetBookId: string) =>
      runExclusive(async () => {
        if (!runtime.books) return;
        try {
          await runtime.books.archiveBook(targetBookId);
          const remaining = await runtime.books.listBooks(false);
          setBookList(remaining);
          if (targetBookId === runtime.bookId && remaining[0] && onSwitchBook) {
            await onSwitchBook(remaining[0].id);
          }
          setBookFeedback({
            ok: true,
            text: locale === 'ar' ? 'تمت أرشفة الدفتر مع حفظ بياناته.' : 'Book archived (data preserved).',
          });
        } catch (err) {
          setBookFeedback({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [locale, onSwitchBook, runExclusive, runtime.bookId, runtime.books],
  );

  const handleEnablePin = useCallback(
    () =>
      runExclusive(async () => {
        setLockFeedback(null);
        if (pinConfirmInput.length > 0 && pinConfirmInput !== pinInput) {
          setLockFeedback({
            ok: false,
            text: locale === 'ar' ? 'رمز PIN غير متطابق مع التأكيد.' : 'PIN confirmation does not match.',
          });
          return;
        }
        try {
          await runtime.appLock.setPin(pinInput, biometricWanted);
          setPinInput('');
          setPinConfirmInput('');
          setLockEnabled(true);
          setLockFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم تفعيل قفل التطبيق بنجاح.' : 'App Lock enabled.',
          });
        } catch (err) {
          const msg = `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`;
          setErrorText(msg);
          setLockFeedback({ ok: false, text: msg });
        }
      }),
    [biometricWanted, locale, pinConfirmInput, pinInput, runExclusive, runtime],
  );

  const handleDisablePin = useCallback(
    () =>
      runExclusive(async () => {
        setLockFeedback(null);
        try {
          const disabled = await runtime.appLock.disableLock(pinInput);
          if (!disabled) {
            setLockFeedback({
              ok: false,
              text: locale === 'ar' ? 'أدخل رمز PIN الحالي بشكل صحيح لتعطيل القفل.' : 'Enter current PIN to disable lock.',
            });
            return;
          }
          setPinInput('');
          setPinConfirmInput('');
          setLockEnabled(false);
          setLockFeedback({
            ok: true,
            text: locale === 'ar' ? 'تم تعطيل قفل التطبيق.' : 'App Lock disabled.',
          });
        } catch (err) {
          setLockFeedback({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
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
    <ScreenShell testID="screen-settings">
      {/* 1. Preferences (Language, Week Start, Categories Shortcut) */}
      <View style={styles.card}>
        <Text testID="screen-settings-title" style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar' ? 'التفضيلات العامة' : 'Preferences'}
        </Text>

        <Text style={[styles.label, { textAlign: align }]}>
          {locale === 'ar' ? 'لغة التطبيق' : 'App Language'}
        </Text>
        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <Pressable
            testID="settings-lang-ar"
            accessibilityRole="button"
            onPress={() => onChangeLocale?.('ar')}
            style={[styles.toggleChip, locale === 'ar' && styles.toggleChipActive]}
          >
            <Text style={[styles.toggleChipText, locale === 'ar' && styles.toggleChipTextActive]}>
              العربية
            </Text>
          </Pressable>
          <Pressable
            testID="settings-lang-en"
            accessibilityRole="button"
            onPress={() => onChangeLocale?.('en')}
            style={[styles.toggleChip, locale === 'en' && styles.toggleChipActive]}
          >
            <Text style={[styles.toggleChipText, locale === 'en' && styles.toggleChipTextActive]}>
              English
            </Text>
          </Pressable>
        </View>

        <Text style={[styles.label, { textAlign: align }]}>
          {locale === 'ar' ? 'بداية الأسبوع في تقويم العمل' : 'Work Calendar Week Starts On'}
        </Text>
        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          {(
            [
              [6, 'settings-weekstart-6', locale === 'ar' ? 'السبت' : 'Saturday'],
              [0, 'settings-weekstart-0', locale === 'ar' ? 'الأحد' : 'Sunday'],
              [1, 'settings-weekstart-1', locale === 'ar' ? 'الإثنين' : 'Monday'],
            ] as readonly [WeekStartDay, string, string][]
          ).map(([day, tid, lbl]) => (
            <Pressable
              key={tid}
              testID={tid}
              accessibilityRole="button"
              onPress={() => onChangeWeekStartsOn?.(day)}
              style={[styles.toggleChip, weekStartsOn === day && styles.toggleChipActive]}
            >
              <Text style={[styles.toggleChipText, weekStartsOn === day && styles.toggleChipTextActive]}>
                {lbl}
              </Text>
            </Pressable>
          ))}
        </View>

        {onOpenCategories && (
          <Pressable
            testID="settings-open-categories-btn"
            accessibilityRole="button"
            onPress={onOpenCategories}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>
              {locale === 'ar' ? 'إدارة التصنيفات والوسوم' : 'Manage Categories & Tags'}
            </Text>
          </Pressable>
        )}

        {runtime.books && (
          <View testID="settings-books-card" style={{ gap: SPACING.xs }}>
            <Pressable
              testID="settings-books-toggle-btn"
              accessibilityRole="button"
              onPress={() => setBooksExpanded((v) => !v)}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>
                {(() => {
                  const active = bookList.find((b) => b.id === runtime.bookId);
                  const activeLabel = active
                    ? `${active.name} (${active.reportingCurrency})`
                    : runtime.bookId;
                  return locale === 'ar'
                    ? `الدفتر النشط: ${activeLabel} • إدارة الدفاتر (${bookList.length || 1}) ${booksExpanded ? '▲' : '▼'}`
                    : `Active Book: ${activeLabel} • Manage Books (${bookList.length || 1}) ${booksExpanded ? '▲' : '▼'}`;
                })()}
              </Text>
            </Pressable>
            {booksExpanded && (
              <View style={styles.reportBox}>
                {bookList.map((b) => {
                  const isActive = b.id === runtime.bookId;
                  return (
                    <View key={b.id} style={[styles.kvRow, { flexDirection: rowDir, alignItems: 'center' }]}>
                      <Pressable
                        testID={`settings-book-select-${b.id}`}
                        onPress={() => void handleSelectBook(b.id)}
                        style={{ flex: 1 }}
                      >
                        <Text style={[styles.value, { textAlign: align }]}>
                          {isActive ? '● ' : '○ '}
                          {b.name} ({b.reportingCurrency})
                        </Text>
                      </Pressable>
                      {bookList.length > 1 && (
                        <Pressable
                          testID={`settings-book-archive-${b.id}`}
                          disabled={busy}
                          onPress={() => void handleArchiveBook(b.id)}
                          style={[styles.secondaryBtn, { paddingHorizontal: SPACING.sm, minHeight: 34 }]}
                        >
                          <Text style={styles.secondaryBtnText}>
                            {locale === 'ar' ? 'أرشفة' : 'Archive'}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                })}
                <LabeledField
                  label={locale === 'ar' ? 'إنشاء دفتر جديد معزول (عمل / عائلة / مشروع)' : 'Create New Isolated Book'}
                  value={newBookName}
                  onChangeText={setNewBookName}
                  placeholder={locale === 'ar' ? 'مثال: دفتر المشروع الجانبي' : 'e.g. Side Project'}
                  locale={locale}
                  testID="settings-new-book-name-input"
                />
                <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                  {(['EGP', 'USD', 'SAR', 'EUR'] as const).map((cur) => (
                    <Pressable
                      key={cur}
                      testID={`settings-new-book-cur-${cur}`}
                      onPress={() => setNewBookCurrency(cur)}
                      style={[
                        styles.toggleChip,
                        newBookCurrency === cur && styles.toggleChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.toggleChipText,
                          newBookCurrency === cur && styles.toggleChipTextActive,
                        ]}
                      >
                        {cur}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable
                  testID="settings-create-book-btn"
                  accessibilityRole="button"
                  disabled={busy || !newBookName.trim()}
                  onPress={() => void handleCreateBook()}
                  style={[
                    styles.button,
                    (busy || !newBookName.trim()) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.buttonText}>
                    {locale === 'ar' ? '+ إنشاء وتفعيل الدفتر' : '+ Create & Switch Book'}
                  </Text>
                </Pressable>
                {bookFeedback && (
                  <Text
                    testID="settings-book-feedback"
                    style={[styles.detail, { textAlign: align, color: bookFeedback.ok ? LIGHT_PALETTE.financePrimary : LIGHT_PALETTE.negative }]}
                  >
                    {bookFeedback.text}
                  </Text>
                )}
              </View>
            )}
          </View>
        )}
      </View>

      {/* 2. Security & App Lock (PIN + Biometric) */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar' ? 'الأمان وقفل التطبيق (PIN)' : 'Security & App Lock (PIN)'}
        </Text>
        <Text style={[styles.label, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar'
            ? 'قفل التطبيق يحمي الهاتف المفتوح فقط — تشفير قاعدة البيانات مفعّل دائمًا بشكل مستقل عبر SQLCipher.'
            : 'App Lock protects an unlocked phone only — database encryption is always enforced independently by SQLCipher.'}
        </Text>
        <Text testID="applock-status-badge" style={[styles.value, { textAlign: align }]}>
          {lockEnabled
            ? locale === 'ar'
              ? 'حالة قفل PIN: مفعّل'
              : 'PIN Lock: ENABLED'
            : locale === 'ar'
              ? 'حالة قفل PIN: غير مفعّل'
              : 'PIN Lock: DISABLED'}
        </Text>
        <LabeledField
          label={locale === 'ar' ? 'رمز PIN (4 إلى 12 رقمًا)' : 'PIN Code (4-12 digits)'}
          value={pinInput}
          onChangeText={setPinInput}
          keyboardType="number-pad"
          secureTextEntry
          placeholder="••••"
          locale={locale}
          testID="applock-pin-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'تأكيد رمز PIN (اختياري عند التفعيل)' : 'Confirm PIN (optional)'}
          value={pinConfirmInput}
          onChangeText={setPinConfirmInput}
          keyboardType="number-pad"
          secureTextEntry
          placeholder="••••"
          locale={locale}
          testID="applock-pin-confirm-input"
        />
        <Pressable
          testID="applock-biometric-toggle"
          accessibilityRole="button"
          onPress={() => setBiometricWanted((v) => !v)}
          style={styles.secondaryBtn}
        >
          <Text style={styles.secondaryBtnText}>
            {biometricWanted
              ? locale === 'ar'
                ? '✓ فتح التطبيق بالبصمة مفعّل مع PIN'
                : '✓ Biometric Unlock Enabled with PIN'
              : locale === 'ar'
                ? 'تفعيل الفتح بالبصمة بجانب رمز PIN'
                : 'Enable Biometric Unlock with PIN'}
          </Text>
        </Pressable>
        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <View testID="applock-enable-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleEnablePin()}
              style={[styles.button, busy && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>
                {locale === 'ar' ? 'حفظ رمز PIN' : 'Save PIN Lock'}
              </Text>
            </Pressable>
          </View>
          {lockEnabled && (
            <View testID="applock-disable-btn" style={styles.half}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleDisablePin()}
                style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
              >
                <Text style={styles.secondaryBtnText}>
                  {locale === 'ar' ? 'تعطيل القفل' : 'Disable Lock'}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
        {lockFeedback && (
          <View style={[styles.reportBox, !lockFeedback.ok && styles.errorBox]}>
            <Text style={[styles.detail, { textAlign: align }]}>{lockFeedback.text}</Text>
          </View>
        )}
      </View>

      {/* 3. Encrypted .swbak Backup & Restore (Local + External SAF Folder/File Picker) */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar' ? 'النسخ الاحتياطي المشفّر والاستعادة' : 'Encrypted Backup (.swbak) & Restore'}
        </Text>
        <Text style={[styles.label, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar'
            ? 'تحذير: فقدان كلمة مرور النسخة يعني تعذّر فك تشفيرها. النسخة تعمل على أي جهاز أو تثبيت جديد.'
            : 'Warning: Losing the backup password makes recovery impossible. Backups are portable across fresh installs.'}
        </Text>

        <LabeledField
          label={locale === 'ar' ? 'كلمة مرور النسخة الاحتياطية (6 أحرف فأكثر)' : 'Backup Password (6+ chars)'}
          value={backupPassword}
          onChangeText={setBackupPassword}
          secureTextEntry={!showBackupPassword}
          placeholder={locale === 'ar' ? 'أدخل كلمة مرور قوية' : 'Enter strong password'}
          locale={locale}
          testID="backup-password-input"
        />

        <Pressable
          testID="backup-password-toggle"
          onPress={() => setShowBackupPassword((v) => !v)}
          style={styles.inlineLinkBtn}
        >
          <Text style={[styles.inlineLinkText, { textAlign: align }]}>
            {showBackupPassword
              ? locale === 'ar'
                ? 'إخفاء كلمة المرور'
                : 'Hide Password'
              : locale === 'ar'
                ? 'إظهار كلمة المرور'
                : 'Show Password'}
          </Text>
        </Pressable>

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

        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <Pressable
            testID="backup-export-external-btn"
            accessibilityRole="button"
            disabled={busy || backupPassword.length < 6}
            onPress={() => void handleExportExternalBackup()}
            style={[styles.secondaryBtn, styles.half, (busy || backupPassword.length < 6) && styles.buttonDisabled]}
          >
            <Text style={styles.secondaryBtnText}>
              {locale === 'ar' ? 'حفظ في مجلد خارجي' : 'Save to Folder'}
            </Text>
          </Pressable>
          <Pressable
            testID="backup-pick-external-btn"
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handlePickExternalBackup()}
            style={[styles.secondaryBtn, styles.half, busy && styles.buttonDisabled]}
          >
            <Text style={styles.secondaryBtnText}>
              {locale === 'ar' ? 'اختيار ملف .swbak' : 'Pick .swbak File'}
            </Text>
          </Pressable>
        </View>

        {backupCreateStatus !== null && (
          <View
            testID={backupCreateStatus.ok ? 'backup-create-status-ok' : 'backup-create-status-failed'}
            style={[styles.reportBox, !backupCreateStatus.ok && styles.errorBox]}
          >
            <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
              {backupCreateStatus.text}
            </Text>
          </View>
        )}

        <Text testID="backup-count-label" style={[styles.label, { textAlign: align }]}>
          {locale === 'ar'
            ? `النسخ المحفوظة داخل التطبيق: ${backups.length}${activeBackupTargetLabel ? ` • المحددة: ${activeBackupTargetLabel}` : ''}`
            : `In-app backups: ${backups.length}${activeBackupTargetLabel ? ` • Active: ${activeBackupTargetLabel}` : ''}`}
        </Text>

        {!activeBackupTargetUri && (
          <Text style={[styles.hintWarning, { textAlign: align }]}>
            {locale === 'ar'
              ? 'أنشئ نسخة احتياطية أولًا أو اختر ملف .swbak خارجي لتفعيل المعاينة والاستعادة.'
              : 'Create a backup or pick an external .swbak file first to enable preview and restore.'}
          </Text>
        )}

        {previewManifest !== null && (
          <View testID="backup-preview-box" style={styles.reportBox}>
            <Text style={[styles.detail, { textAlign: align }]}>
              {`Kind=${previewManifest.databaseKind} | Schema=v${previewManifest.schemaVersion} | Rows=${previewManifest.rowCount}`}
            </Text>
          </View>
        )}

        <View style={[styles.actionRow, { flexDirection: rowDir }]}>
          <View testID="backup-refresh-btn" style={styles.half}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleInspectLatest()}
              style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
            >
              <Text style={styles.secondaryBtnText}>
                {locale === 'ar' ? 'معاينة النسخة' : 'Preview Backup'}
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
                {locale === 'ar' ? 'استعادة نسخة احتياطية' : 'Restore Backup'}
              </Text>
            </Pressable>
          </View>
        </View>

        {restoreStatus !== null && (
          <View
            testID={restoreStatus.ok ? 'backup-restore-status-ok' : 'backup-restore-status-failed'}
            style={[styles.reportBox, !restoreStatus.ok && styles.errorBox]}
          >
            <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
              {restoreStatus.text}
            </Text>
          </View>
        )}
      </View>

      {/* 4. Rich Data Export (CSV / JSON / Excel .xlsx / PDF Statement) */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align }]}>
          {locale === 'ar' ? 'تصدير البيانات (CSV / JSON / Excel / PDF)' : 'Data Export (CSV / JSON / Excel / PDF)'}
        </Text>
        <Text style={[styles.label, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar'
            ? 'ملفات التصدير غير مشفّرة ومخصصة للمراجعة أو الجداول — احتفظ بها في مكان آمن.'
            : 'Exported files are unencrypted for spreadsheet/statement review — store them safely.'}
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
        {runtime.richExporter && (
          <>
            <View testID="settings-open-export-center-btn">
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setExportCenterVisible(true)}
                style={[styles.button, busy && styles.buttonDisabled]}
              >
                <Text style={styles.buttonText}>
                  {locale === 'ar'
                    ? 'فتح مركز التصدير الموحد (PDF / Excel / CSV / ICS)'
                    : 'Open Unified Export Center (PDF / Excel / CSV / ICS)'}
                </Text>
              </Pressable>
            </View>
            <View style={[styles.actionRow, { flexDirection: rowDir }]}>
              <View testID="export-xlsx-btn" style={styles.half}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void handleExportXlsx()}
                  style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'تصدير Excel (.xlsx)' : 'Export Excel (.xlsx)'}
                  </Text>
                </Pressable>
              </View>
              <View testID="export-pdf-btn" style={styles.half}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void handleExportPdf()}
                  style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {locale === 'ar' ? 'كشف حساب PDF' : 'PDF Statement'}
                  </Text>
                </Pressable>
              </View>
            </View>
            <ExportCenterModal
              visible={exportCenterVisible}
              onClose={() => setExportCenterVisible(false)}
              locale={locale}
              richExporter={runtime.richExporter}
              currentBookId={runtime.bookId}
              books={bookList.map((b) => ({
                id: b.id,
                name: b.name,
                currency: b.reportingCurrency,
              }))}
              exportBytesToExternalDirectory={runtime.exportBytesToExternalDirectory}
            />
          </>
        )}
        {exportStatus !== null && (
          <Text testID="export-status-ok" style={[styles.detail, { textAlign: align }]}>
            {exportStatus}
          </Text>
        )}
      </View>

      {/* 5. About & Security Diagnostics (Moved to Bottom per §9) */}
      <View style={styles.card}>
        <Text style={[styles.heading, { textAlign: align }]}>
          {locale === 'ar' ? 'حول التطبيق وفحص السلامة' : 'About & Security Diagnostics'}
        </Text>

        <View testID="diag-status-ready" style={[styles.kvRow, { flexDirection: rowDir }]}>
          <Text style={styles.label}>{locale === 'ar' ? 'الإصدار' : 'Version'}</Text>
          <Text testID="diag-app-version" style={styles.value}>
            {appConfig.expo.version}
          </Text>
        </View>

        <View style={[styles.kvRow, { flexDirection: rowDir }]}>
          <Text style={styles.label}>{locale === 'ar' ? 'نوع قاعدة البيانات' : 'Database Kind'}</Text>
          <Text testID="diag-db-kind" style={styles.value}>
            {runtime.kind}
          </Text>
        </View>

        <View style={[styles.kvRow, { flexDirection: rowDir }]}>
          <Text style={styles.label}>SQLCipher</Text>
          <Text testID="diag-cipher-version" style={styles.value}>
            {runtime.cipherVersion}
          </Text>
        </View>

        <View testID="diag-run-security-check">
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void runSelfTest()}
            style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
          >
            <Text style={styles.secondaryBtnText}>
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
          <View style={styles.diagBlock}>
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
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  heading: { fontSize: TYPOGRAPHY.headingSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  kvRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: LIGHT_PALETTE.border,
    paddingBottom: SPACING.xs,
  },
  diagBlock: { gap: SPACING.xs },
  label: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
  value: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  toggleChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  toggleChipActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  toggleChipText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  toggleChipTextActive: { color: LIGHT_PALETTE.onAccent },
  inlineLinkBtn: { paddingVertical: 2 },
  inlineLinkText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  hintWarning: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.warning },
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
  secondaryBtnText: { color: LIGHT_PALETTE.textPrimary, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
  actionRow: { gap: SPACING.sm },
  half: { flex: 1 },
  reportBox: {
    gap: SPACING.xs,
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
  },
  badge: { paddingVertical: SPACING.xs, paddingHorizontal: SPACING.sm, borderRadius: RADIUS.sm, alignSelf: 'flex-start' },
  badgePass: { backgroundColor: LIGHT_PALETTE.positive },
  badgeFail: { backgroundColor: LIGHT_PALETTE.negative },
  badgeText: { color: '#FFFFFF', fontWeight: '700', fontSize: TYPOGRAPHY.captionSize },
  detail: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textPrimary },
  errorBox: { padding: SPACING.sm, borderRadius: RADIUS.sm, backgroundColor: '#FEE2E2' },
  errorText: { color: LIGHT_PALETTE.negative, fontSize: TYPOGRAPHY.captionSize },
});
