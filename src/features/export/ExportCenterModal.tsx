import { useMemo, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { daysInMonth, formatLocalDate } from '../../core/domain/work/shiftTime';
import { rowDirectionForLocale, textAlignForLocale } from '../../i18n/direction';
import { getTodayLocalDate, type AppLocale } from '../../i18n/formatDate';
import type { ReportLanguage } from '../../services/phase5/pdf/statementPdfRenderer';
import {
  ALL_EXPORT_SECTIONS,
  type ExportFormat,
  type ExportSectionKey,
  type RichExportService,
  type UnifiedExportResult,
} from '../../services/phase5/richExportService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { DatePickerField } from '../../ui/components/DatePickerField';
import { useActionLock } from '../../ui/hooks/useActionLock';

export type ExportPeriodPreset =
  | 'CURRENT_MONTH'
  | 'PREV_MONTH'
  | 'CURRENT_YEAR'
  | 'PREV_YEAR'
  | 'ALL_TIME'
  | 'CUSTOM';

export interface ExportCenterBookOption {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
}

export interface ExportCenterSimpleOption {
  readonly id: string;
  readonly label: string;
}

export interface ExportCenterModalProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly locale: AppLocale;
  readonly richExporter: RichExportService;
  readonly currentBookId: string;
  readonly books?: readonly ExportCenterBookOption[];
  readonly accounts?: readonly ExportCenterSimpleOption[];
  readonly jobs?: readonly ExportCenterSimpleOption[];
  readonly defaultFormat?: ExportFormat;
  readonly defaultSections?: readonly ExportSectionKey[];
  readonly exportBytesToExternalDirectory?: (
    fileName: string,
    mimeType: string,
    bytes: Uint8Array,
  ) => Promise<{ readonly uri: string; readonly fileName: string } | null>;
}

const FORMATS: readonly { readonly id: ExportFormat; readonly label: string }[] = [
  { id: 'XLSX', label: 'Excel (.xlsx)' },
  { id: 'PDF', label: 'PDF' },
  { id: 'CSV', label: 'CSV' },
  { id: 'JSON', label: 'JSON' },
  { id: 'HTML', label: 'HTML' },
  { id: 'ICS', label: 'ICS (.ics)' },
];

const SECTION_LABELS: Readonly<Record<ExportSectionKey, { ar: string; en: string }>> = {
  summary: { ar: 'الملخص', en: 'Summary' },
  accounts: { ar: 'الحسابات', en: 'Accounts' },
  transactions: { ar: 'المعاملات', en: 'Transactions' },
  reports: { ar: 'التحليلات', en: 'Analytics' },
  budgets: { ar: 'الميزانيات', en: 'Budgets' },
  people: { ar: 'السلف والديون', en: 'People & Debts' },
  obligations: { ar: 'الجمعيات والأهداف', en: 'Obligations' },
  work: { ar: 'الورديات', en: 'Shifts' },
  overtime: { ar: 'الأوفر تايم', en: 'Overtime' },
  payroll: { ar: 'الرواتب', en: 'Payroll' },
  leavesAndNotes: { ar: 'الإجازات والملاحظات', en: 'Leaves & Notes' },
};

function resolvePresetRange(preset: ExportPeriodPreset, today: string): { start: string | null; end: string | null } {
  const [yStr, mStr] = today.split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 12;
  if (preset === 'CURRENT_MONTH') {
    return {
      start: formatLocalDate(y, m, 1),
      end: formatLocalDate(y, m, daysInMonth(y, m)),
    };
  }
  if (preset === 'PREV_MONTH') {
    const pm = m === 1 ? 12 : m - 1;
    const py = m === 1 ? y - 1 : y;
    return {
      start: formatLocalDate(py, pm, 1),
      end: formatLocalDate(py, pm, daysInMonth(py, pm)),
    };
  }
  if (preset === 'CURRENT_YEAR') {
    return { start: `${y}-01-01`, end: `${y}-12-31` };
  }
  if (preset === 'PREV_YEAR') {
    return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` };
  }
  return { start: null, end: null };
}

export function ExportCenterModal({
  visible,
  onClose,
  locale,
  richExporter,
  currentBookId,
  books,
  accounts,
  jobs,
  defaultFormat = 'XLSX',
  defaultSections,
  exportBytesToExternalDirectory,
}: ExportCenterModalProps) {
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const today = useMemo(() => getTodayLocalDate(), []);
  const { busy, runExclusive } = useActionLock();

  const [format, setFormat] = useState<ExportFormat>(defaultFormat);
  const [preset, setPreset] = useState<ExportPeriodPreset>('CURRENT_MONTH');
  const [customStart, setCustomStart] = useState(`${today.slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(today);
  const [selectedBookId, setSelectedBookId] = useState<string>(currentBookId);
  const [allBooks, setAllBooks] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [sections, setSections] = useState<readonly ExportSectionKey[]>(
    defaultSections && defaultSections.length > 0 ? defaultSections : ALL_EXPORT_SECTIONS,
  );
  const [language, setLanguage] = useState<ReportLanguage>(locale === 'ar' ? 'ar' : 'en');
  const [includeCharts, setIncludeCharts] = useState(true);
  const [hideBalances, setHideBalances] = useState(false);
  const [hideSalaries, setHideSalaries] = useState(false);
  const [hidePrivateNotes, setHidePrivateNotes] = useState(false);

  const [previewResult, setPreviewResult] = useState<UnifiedExportResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const effectiveRange = useMemo(() => {
    if (preset === 'CUSTOM') {
      return { start: customStart, end: customEnd };
    }
    return resolvePresetRange(preset, today);
  }, [customEnd, customStart, preset, today]);

  const toggleSection = (key: ExportSectionKey) => {
    setSections((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleGenerate = () =>
    runExclusive(async () => {
      setErrorMessage(null);
      setStatusMessage(null);
      try {
        if (preset === 'CUSTOM' && customEnd < customStart) {
          setErrorMessage(
            locale === 'ar'
              ? 'تاريخ النهاية يجب أن يكون بعد أو يساوي تاريخ البداية.'
              : 'End date must be on or after start date.',
          );
          return;
        }
        const res = await richExporter.exportUnified({
          format,
          bookId: selectedBookId || currentBookId,
          allBooks: allBooks && format !== 'PDF' && format !== 'HTML' && format !== 'ICS',
          startDate: effectiveRange.start,
          endDate: effectiveRange.end,
          accountId: selectedAccountId,
          jobId: selectedJobId,
          sections: sections.length > 0 ? sections : ALL_EXPORT_SECTIONS,
          language,
          includeCharts,
          hideBalances,
          hideSalaries,
          hidePrivateNotes,
        });
        setPreviewResult(res);
        const detail =
          res.pageCount !== undefined
            ? locale === 'ar'
              ? `${res.pageCount} صفحة`
              : `${res.pageCount} page(s)`
            : res.sheetNames
              ? locale === 'ar'
                ? `${res.sheetNames.length} ورقة`
                : `${res.sheetNames.length} sheet(s)`
              : '';
        setStatusMessage(
          locale === 'ar'
            ? `تم تجهيز ${res.fileName} (${detail} • ${res.bytes.byteLength.toLocaleString()} بايت).`
            : `Prepared ${res.fileName} (${detail} • ${res.bytes.byteLength.toLocaleString()} B).`,
        );
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    });

  const handleSaveExternal = () =>
    runExclusive(async () => {
      if (!previewResult || !exportBytesToExternalDirectory) return;
      setErrorMessage(null);
      try {
        const saved = await exportBytesToExternalDirectory(
          previewResult.fileName,
          previewResult.mimeType,
          previewResult.bytes,
        );
        if (saved) {
          setStatusMessage(
            locale === 'ar'
              ? `تم الحفظ بنجاح: ${saved.fileName}`
              : `Saved successfully: ${saved.fileName}`,
          );
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    });

  const handleShareSummary = () =>
    runExclusive(async () => {
      if (!previewResult) return;
      try {
        const msg =
          previewResult.textPreview ??
          `${previewResult.fileName} (${previewResult.bytes.byteLength} bytes)`;
        await Share.share({
          title: previewResult.fileName,
          message: msg,
        });
      } catch {
        // Share cancelled or unavailable in headless test
      }
    });

  return (
    <ActionSheetModal
      visible={visible}
      title={locale === 'ar' ? 'مركز التصدير الموحد (Export Center)' : 'Unified Export Center'}
      locale={locale}
      onClose={onClose}
      testID="export-center-modal"
      footer={
        <View style={styles.footerCol}>
          <View style={[styles.row, { flexDirection: rowDir }]}>
            <Pressable
              testID="export-center-generate-btn"
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleGenerate()}
              style={[styles.primaryBtn, styles.flex1, busy && styles.disabled]}
            >
              <Text style={styles.primaryBtnText}>
                {busy
                  ? locale === 'ar'
                    ? 'جارٍ التجهيز...'
                    : 'Generating...'
                  : locale === 'ar'
                    ? 'تجهيز ومعاينة التصدير'
                    : 'Generate & Preview'}
              </Text>
            </Pressable>
            {previewResult && exportBytesToExternalDirectory ? (
              <Pressable
                testID="export-center-save-saf-btn"
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void handleSaveExternal()}
                style={[styles.secondaryBtn, styles.flex1]}
              >
                <Text style={styles.secondaryBtnText}>
                  {locale === 'ar' ? 'حفظ في مجلد (SAF)' : 'Save to Folder (SAF)'}
                </Text>
              </Pressable>
            ) : null}
          </View>
          {previewResult ? (
            <Pressable
              testID="export-center-share-btn"
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleShareSummary()}
              style={styles.ghostBtn}
            >
              <Text style={styles.ghostBtnText}>
                {locale === 'ar' ? 'مشاركة الملخص / النص' : 'Share Summary / Text'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      }
    >
      {/* Privacy & Unencrypted Notice */}
      <View style={styles.noticeBox}>
        <Text style={[styles.noticeText, { textAlign: align }]}>
          {locale === 'ar'
            ? 'تنبيه أمان: ملفات التصدير العادية (PDF / Excel / CSV) غير مشفّرة ومخصصة للقراءة فقط. للنسخ الاحتياطي المشفّر استخدم .swbak.'
            : 'Security notice: Standard exports (PDF / Excel / CSV) are unencrypted and strictly read-only. Use .swbak for encrypted backups.'}
        </Text>
      </View>

      {/* Format */}
      <Text style={[styles.sectionTitle, { textAlign: align }]}>
        {locale === 'ar' ? '1. صيغة التصدير' : '1. Export Format'}
      </Text>
      <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
        {FORMATS.map((f) => (
          <Pressable
            key={f.id}
            testID={`export-fmt-${f.id.toLowerCase()}`}
            onPress={() => {
              setFormat(f.id);
              setPreviewResult(null);
            }}
            style={[styles.chip, format === f.id && styles.chipActive]}
          >
            <Text style={[styles.chipText, format === f.id && styles.chipTextActive]}>{f.label}</Text>
          </Pressable>
        ))}
      </View>

      {/* Period */}
      <Text style={[styles.sectionTitle, { textAlign: align }]}>
        {locale === 'ar' ? '2. الفترة الزمنية' : '2. Period'}
      </Text>
      <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
        {(
          [
            ['CURRENT_MONTH', locale === 'ar' ? 'الشهر الحالي' : 'This Month'],
            ['PREV_MONTH', locale === 'ar' ? 'الشهر السابق' : 'Last Month'],
            ['CURRENT_YEAR', locale === 'ar' ? 'السنة الحالية' : 'This Year'],
            ['PREV_YEAR', locale === 'ar' ? 'السنة السابقة' : 'Last Year'],
            ['ALL_TIME', locale === 'ar' ? 'كل البيانات' : 'All Time'],
            ['CUSTOM', locale === 'ar' ? 'فترة مخصصة' : 'Custom'],
          ] as const
        ).map(([id, label]) => (
          <Pressable
            key={id}
            testID={`export-period-${id.toLowerCase()}`}
            onPress={() => setPreset(id)}
            style={[styles.chip, preset === id && styles.chipActive]}
          >
            <Text style={[styles.chipText, preset === id && styles.chipTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {preset === 'CUSTOM' && (
        <View style={styles.customDates}>
          <DatePickerField
            label={locale === 'ar' ? 'من تاريخ' : 'From Date'}
            value={customStart}
            onChange={setCustomStart}
            locale={locale}
            testID="export-custom-start"
          />
          <DatePickerField
            label={locale === 'ar' ? 'إلى تاريخ' : 'To Date'}
            value={customEnd}
            onChange={setCustomEnd}
            locale={locale}
            testID="export-custom-end"
          />
        </View>
      )}

      {/* Book & Filters */}
      {books && books.length > 0 && (
        <>
          <Text style={[styles.sectionTitle, { textAlign: align }]}>
            {locale === 'ar' ? '3. نطاق الدفتر' : '3. Book Scope'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {books.map((bk) => (
              <Pressable
                key={bk.id}
                onPress={() => {
                  setAllBooks(false);
                  setSelectedBookId(bk.id);
                }}
                style={[styles.chip, !allBooks && selectedBookId === bk.id && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    !allBooks && selectedBookId === bk.id && styles.chipTextActive,
                  ]}
                >
                  {bk.name} ({bk.currency})
                </Text>
              </Pressable>
            ))}
            {(format === 'XLSX' || format === 'CSV' || format === 'JSON') && books.length > 1 && (
              <Pressable
                testID="export-all-books-toggle"
                onPress={() => setAllBooks((v) => !v)}
                style={[styles.chip, allBooks && styles.chipActive]}
              >
                <Text style={[styles.chipText, allBooks && styles.chipTextActive]}>
                  {locale === 'ar' ? 'جميع الدفاتر (معزولة)' : 'All Books (Isolated)'}
                </Text>
              </Pressable>
            )}
          </View>
        </>
      )}

      {/* Optional Account / Job Filters */}
      {accounts && accounts.length > 0 && format !== 'ICS' && (
        <>
          <Text style={[styles.subLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'فلتر الحساب (اختياري)' : 'Account Filter (Optional)'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            <Pressable
              onPress={() => setSelectedAccountId(null)}
              style={[styles.chip, selectedAccountId === null && styles.chipActive]}
            >
              <Text style={[styles.chipText, selectedAccountId === null && styles.chipTextActive]}>
                {locale === 'ar' ? 'كل الحسابات' : 'All Accounts'}
              </Text>
            </Pressable>
            {accounts.slice(0, 10).map((ac) => (
              <Pressable
                key={ac.id}
                onPress={() => setSelectedAccountId(ac.id)}
                style={[styles.chip, selectedAccountId === ac.id && styles.chipActive]}
              >
                <Text style={[styles.chipText, selectedAccountId === ac.id && styles.chipTextActive]}>
                  {ac.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}

      {jobs && jobs.length > 0 && (
        <>
          <Text style={[styles.subLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'فلتر الوظيفة (اختياري)' : 'Job Filter (Optional)'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            <Pressable
              onPress={() => setSelectedJobId(null)}
              style={[styles.chip, selectedJobId === null && styles.chipActive]}
            >
              <Text style={[styles.chipText, selectedJobId === null && styles.chipTextActive]}>
                {locale === 'ar' ? 'كل الوظائف' : 'All Jobs'}
              </Text>
            </Pressable>
            {jobs.slice(0, 8).map((jb) => (
              <Pressable
                key={jb.id}
                onPress={() => setSelectedJobId(jb.id)}
                style={[styles.chip, selectedJobId === jb.id && styles.chipActive]}
              >
                <Text style={[styles.chipText, selectedJobId === jb.id && styles.chipTextActive]}>
                  {jb.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}

      {/* Sections */}
      {format !== 'ICS' && (
        <>
          <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
            <Text style={[styles.sectionTitle, { textAlign: align }]}>
              {locale === 'ar' ? '4. الأقسام المضمّنة' : '4. Included Sections'}
            </Text>
            <View style={[styles.row, { flexDirection: rowDir }]}>
              <Pressable onPress={() => setSections(ALL_EXPORT_SECTIONS)} style={styles.linkBtn}>
                <Text style={styles.linkText}>{locale === 'ar' ? 'تحديد الكل' : 'Select All'}</Text>
              </Pressable>
              <Pressable onPress={() => setSections(['summary', 'transactions'])} style={styles.linkBtn}>
                <Text style={styles.linkText}>{locale === 'ar' ? 'أساسي فقط' : 'Basic Only'}</Text>
              </Pressable>
            </View>
          </View>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            {ALL_EXPORT_SECTIONS.map((sec) => {
              const active = sections.includes(sec);
              const lbl = SECTION_LABELS[sec];
              return (
                <Pressable
                  key={sec}
                  testID={`export-sec-${sec}`}
                  onPress={() => toggleSection(sec)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {active ? '✓ ' : ''}
                    {locale === 'ar' ? lbl.ar : lbl.en}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}

      {/* Language & Privacy */}
      <Text style={[styles.sectionTitle, { textAlign: align }]}>
        {locale === 'ar' ? '5. اللغة والخصوصية' : '5. Language & Privacy'}
      </Text>
      <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
        {(
          [
            ['ar', 'العربية (RTL)'],
            ['en', 'English (LTR)'],
            ['bilingual', locale === 'ar' ? 'ثنائي اللغة' : 'Bilingual'],
          ] as const
        ).map(([langId, label]) => (
          <Pressable
            key={langId}
            testID={`export-lang-${langId}`}
            onPress={() => setLanguage(langId)}
            style={[styles.chip, language === langId && styles.chipActive]}
          >
            <Text style={[styles.chipText, language === langId && styles.chipTextActive]}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
        {format === 'PDF' && (
          <Pressable
            testID="export-opt-charts"
            onPress={() => setIncludeCharts((v) => !v)}
            style={[styles.chip, includeCharts && styles.chipActive]}
          >
            <Text style={[styles.chipText, includeCharts && styles.chipTextActive]}>
              {includeCharts ? '✓ ' : ''}
              {locale === 'ar' ? 'تضمين الرسوم البيانية' : 'Include Charts'}
            </Text>
          </Pressable>
        )}
        <Pressable
          testID="export-opt-hide-balances"
          onPress={() => setHideBalances((v) => !v)}
          style={[styles.chip, hideBalances && styles.chipWarn]}
        >
          <Text style={[styles.chipText, hideBalances && styles.chipTextActive]}>
            {hideBalances ? '✓ ' : ''}
            {locale === 'ar' ? 'إخفاء الأرصدة' : 'Hide Balances'}
          </Text>
        </Pressable>
        <Pressable
          testID="export-opt-hide-salaries"
          onPress={() => setHideSalaries((v) => !v)}
          style={[styles.chip, hideSalaries && styles.chipWarn]}
        >
          <Text style={[styles.chipText, hideSalaries && styles.chipTextActive]}>
            {hideSalaries ? '✓ ' : ''}
            {locale === 'ar' ? 'إخفاء الرواتب' : 'Hide Salaries'}
          </Text>
        </Pressable>
        <Pressable
          testID="export-opt-hide-notes"
          onPress={() => setHidePrivateNotes((v) => !v)}
          style={[styles.chip, hidePrivateNotes && styles.chipWarn]}
        >
          <Text style={[styles.chipText, hidePrivateNotes && styles.chipTextActive]}>
            {hidePrivateNotes ? '✓ ' : ''}
            {locale === 'ar' ? 'إخفاء الملاحظات الخاصة' : 'Hide Private Notes'}
          </Text>
        </Pressable>
      </View>

      {/* Live Preview & Status */}
      {errorMessage ? (
        <View testID="export-center-error" style={styles.errorBox}>
          <Text style={[styles.errorText, { textAlign: align }]}>{errorMessage}</Text>
        </View>
      ) : null}

      {statusMessage ? (
        <View testID="export-center-status" style={styles.okBox}>
          <Text style={[styles.okText, { textAlign: align }]}>{statusMessage}</Text>
          {previewResult && (
            <Text style={[styles.metaText, { textAlign: align }]}>
              {Object.entries(previewResult.rowCounts)
                .map(([k, v]) => `${k}: ${v}`)
                .join('  •  ')}
            </Text>
          )}
        </View>
      ) : null}
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  noticeBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  noticeText: { fontSize: 12, color: '#92400E', lineHeight: 17 },
  sectionTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A', marginTop: 10, marginBottom: 6 },
  subLabel: { fontSize: 12, fontWeight: '600', color: '#475569', marginTop: 8, marginBottom: 4 },
  chipWrap: { flexWrap: 'wrap', gap: 6, marginBottom: 4 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  chipActive: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  chipWarn: { backgroundColor: '#B45309', borderColor: '#B45309' },
  chipText: { fontSize: 12, color: '#334155', fontWeight: '600' },
  chipTextActive: { color: '#FFFFFF' },
  customDates: { gap: 8, marginTop: 6 },
  row: { gap: 8, alignItems: 'center' },
  rowBetween: { justifyContent: 'space-between', alignItems: 'center', marginTop: 10, marginBottom: 4 },
  flex1: { flex: 1 },
  linkBtn: { paddingHorizontal: 6, paddingVertical: 2 },
  linkText: { fontSize: 12, color: '#0F766E', fontWeight: '700' },
  footerCol: { gap: 8 },
  primaryBtn: {
    backgroundColor: '#0F766E',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
  secondaryBtn: {
    backgroundColor: '#ECFEFF',
    borderWidth: 1,
    borderColor: '#0F766E',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  secondaryBtnText: { color: '#0F766E', fontWeight: '700', fontSize: 13 },
  ghostBtn: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  ghostBtnText: { color: '#475569', fontWeight: '600', fontSize: 12.5 },
  disabled: { opacity: 0.5 },
  okBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
    gap: 4,
  },
  okText: { fontSize: 12.5, color: '#065F46', fontWeight: '700' },
  metaText: { fontSize: 11.5, color: '#047857' },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
  },
  errorText: { fontSize: 12.5, color: '#991B1B', fontWeight: '600' },
});
