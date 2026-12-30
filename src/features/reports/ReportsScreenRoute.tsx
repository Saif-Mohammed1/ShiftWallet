import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getDefaultCurrencyMinorUnit, parseMajorToMinor, subtractMinor } from '../../domain/money/money';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import {
  formatMonthYearLabel,
  getTodayLocalDate,
  monthBounds,
  shiftYearMonth,
  type AppLocale,
} from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { BudgetService, BudgetStatus } from '../../services/budgetService';
import type { AccountGroupRecord, AccountRecord, LedgerService } from '../../services/ledgerService';
import type {
  CashflowProjectionResult,
  ForecastScenarioRecord,
  ForecastService,
} from '../../services/phase4/forecastService';
import type {
  IntegratedReport,
  IntegratedReportsService,
  MonthlySpendingAnalytics,
} from '../../services/phase4/integratedReportsService';
import type { RichExportService } from '../../services/phase5/richExportService';
import { LabeledField } from '../../ui/components/LabeledField';
import { ScreenShell } from '../../ui/components/ScreenShell';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import { ExportCenterModal } from '../export/ExportCenterModal';
import type { LedgerNavFilter } from '../shell/AppContext';

export interface ReportsScreenRouteProps {
  readonly reports: IntegratedReportsService;
  readonly forecast: ForecastService;
  readonly ledger?: LedgerService;
  readonly budgets?: BudgetService;
  readonly richExporter?: RichExportService;
  readonly exportBytesToExternalDirectory?: (
    fileName: string,
    mimeType: string,
    bytes: Uint8Array,
  ) => Promise<{ readonly uri: string; readonly fileName: string } | null>;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly revision?: number;
  readonly onDrillDownToLedger?: (filter: LedgerNavFilter) => void;
}

type ReportsSection = 'overview' | 'work' | 'forecast';
type PeriodMode = 'MONTH' | 'YEAR';

const BAR_COLORS = [
  '#0F766E',
  '#6D28D9',
  '#B45309',
  '#BE123C',
  '#1D4ED8',
  '#047857',
  '#7C2D12',
  '#4338CA',
] as const;

/**
 * Phase 4.2–5.1 Integrated Reports, Monthly Spending Analytics, Forecast & Unified Export Center.
 */
export function ReportsScreenRoute({
  reports,
  forecast,
  ledger,
  budgets,
  richExporter,
  exportBytesToExternalDirectory,
  bookId,
  locale = 'ar',
  revision = 0,
  onDrillDownToLedger,
}: ReportsScreenRouteProps): React.JSX.Element {
  const todayStr = getTodayLocalDate();
  const [initY, initM] = todayStr.split('-').map(Number);

  const [section, setSection] = useState<ReportsSection>('overview');
  const [periodMode, setPeriodMode] = useState<PeriodMode>('MONTH');
  const [viewYear, setViewYear] = useState(initY || 2026);
  const [viewMonth, setViewMonth] = useState(initM || 12);
  const [filterAccountId, setFilterAccountId] = useState<string | null>(null);
  const [filterGroupId, setFilterGroupId] = useState<string | null>(null);
  const [expandedParentKey, setExpandedParentKey] = useState<string | null>(null);
  const [exportCenterVisible, setExportCenterVisible] = useState(false);

  const [accounts, setAccounts] = useState<readonly AccountRecord[]>([]);
  const [accountGroups, setAccountGroups] = useState<readonly AccountGroupRecord[]>([]);
  const [budgetList, setBudgetList] = useState<readonly BudgetStatus[]>([]);
  const [analytics, setAnalytics] = useState<MonthlySpendingAnalytics | null>(null);
  const [report, setReport] = useState<IntegratedReport | null>(null);
  const [projection, setProjection] = useState<CashflowProjectionResult | null>(null);
  const [scenarios, setScenarios] = useState<readonly ForecastScenarioRecord[]>([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string | null>(null);
  const selectedScenarioIdRef = useRef<string | null>(null);
  const reqSeqRef = useRef(0);

  // What-if scenario creator
  const [scenarioNameInput, setScenarioNameInput] = useState('');
  const [eventLabelInput, setEventLabelInput] = useState('');
  const [eventAmountInput, setEventAmountInput] = useState('');
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const dateRange = useMemo(() => {
    if (periodMode === 'YEAR') {
      return { startDate: `${viewYear}-01-01`, endDate: `${viewYear}-12-31` };
    }
    return monthBounds(viewYear, viewMonth);
  }, [periodMode, viewMonth, viewYear]);

  const loadAll = useCallback(
    async (overrideScenarioId?: string | null) => {
      const reqId = ++reqSeqRef.current;
      if (overrideScenarioId !== undefined) {
        selectedScenarioIdRef.current = overrideScenarioId;
        setSelectedScenarioId(overrideScenarioId);
      }
      const [rep, mAnalytics, scList] = await Promise.all([
        reports.getIntegratedReport(bookId, dateRange.startDate, dateRange.endDate),
        reports.getMonthlySpendingAnalytics(bookId, dateRange.startDate, dateRange.endDate, {
          accountId: filterAccountId,
          accountGroupId: filterGroupId,
        }),
        forecast.listScenarios(bookId),
      ]);
      if (reqId !== reqSeqRef.current) return;
      setReport(rep);
      setAnalytics(mAnalytics);
      setScenarios(scList);

      if (ledger) {
        const [accts, grps] = await Promise.all([
          ledger.listActiveAccounts(bookId),
          ledger.listAccountGroups(bookId),
        ]);
        if (reqId !== reqSeqRef.current) return;
        setAccounts(accts);
        setAccountGroups(grps);
      }
      if (budgets) {
        const bList = await budgets.listBudgetStatuses(bookId);
        if (reqId !== reqSeqRef.current) return;
        setBudgetList(bList);
      }

      const preferredId =
        overrideScenarioId !== undefined ? overrideScenarioId : selectedScenarioIdRef.current;
      const activeScId =
        preferredId && scList.some((s) => s.id === preferredId)
          ? preferredId
          : (scList[0]?.id ?? null);
      selectedScenarioIdRef.current = activeScId;
      setSelectedScenarioId(activeScId);

      const proj = await forecast.projectCashflow({
        bookId,
        startDate: dateRange.startDate,
        horizonDays: 31,
        scenarioId: activeScId,
      });
      if (reqId !== reqSeqRef.current) return;
      setProjection(proj);
    },
    [bookId, budgets, dateRange.endDate, dateRange.startDate, filterAccountId, filterGroupId, forecast, ledger, reports],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll, revision]);

  const notAvailable = locale === 'ar' ? 'غير متاح' : 'N/A';
  const bookCurrency = analytics?.bookCurrency ?? report?.bookCurrency ?? 'EGP';
  const bookMinorUnit = getDefaultCurrencyMinorUnit(bookCurrency);
  const fmt = (minor: number | undefined | null) =>
    minor !== undefined && minor !== null
      ? formatMoneyDisplay(minor, bookMinorUnit, bookCurrency, locale)
      : notAvailable;

  const handleShiftPeriod = (delta: number) => {
    if (periodMode === 'YEAR') {
      setViewYear((y) => y + delta);
    } else {
      const next = shiftYearMonth(viewYear, viewMonth, delta);
      setViewYear(next.year);
      setViewMonth(next.month);
    }
  };

  const handleJumpToday = () => {
    const [y, m] = getTodayLocalDate().split('-').map(Number);
    if (y && m) {
      setViewYear(y);
      setViewMonth(m);
    }
  };

  const handleCreateScenario = useCallback(
    () =>
      runExclusive(async () => {
        setFeedback(null);
        try {
          const sc = await forecast.createScenario({
            bookId,
            nameEn: scenarioNameInput.trim() || 'What-If Plan',
            nameAr: scenarioNameInput.trim() || 'سيناريو افتراضي',
            horizonDays: 31,
          });
          setScenarioNameInput('');
          await loadAll(sc.id);
          setFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? 'تم إنشاء سيناريو افتراضي (لا يُرحّل أي قيد مالي).'
                : 'What-if scenario created (zero ledger postings).',
          });
        } catch (err) {
          setFeedback({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [bookId, forecast, loadAll, locale, runExclusive, scenarioNameInput],
  );

  const handleAddScenarioOutflow = useCallback(
    () =>
      runExclusive(async () => {
        const scId = selectedScenarioIdRef.current;
        if (!scId) return;
        setFeedback(null);
        try {
          const amt = parseMajorToMinor(eventAmountInput, 2);
          await forecast.addScenarioEvent({
            scenarioId: scId,
            eventDate: `${viewYear}-${String(viewMonth).padStart(2, '0')}-15`,
            direction: 'OUTFLOW',
            amountMinor: amt,
            label: eventLabelInput.trim() || 'Planned Expense',
            confidence: 'EXPECTED',
          });
          setEventLabelInput('');
          setEventAmountInput('');
          await loadAll();
          setFeedback({
            ok: true,
            text: locale === 'ar' ? 'تمت إضافة بند افتراضي للتوقع.' : 'What-if event added.',
          });
        } catch (err) {
          setFeedback({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [eventAmountInput, eventLabelInput, forecast, loadAll, locale, runExclusive, viewMonth, viewYear],
  );

  const handleDeleteScenario = useCallback(
    (scenarioId: string) =>
      runExclusive(async () => {
        setFeedback(null);
        try {
          await forecast.deleteScenario(scenarioId);
          await loadAll(null);
          setFeedback({
            ok: true,
            text:
              locale === 'ar'
                ? 'تم حذف السيناريو الافتراضي (بدون أي تأثير على الدفتر المالي).'
                : 'What-if scenario deleted (zero ledger impact).',
          });
        } catch (err) {
          setFeedback({
            ok: false,
            text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
          });
        }
      }),
    [forecast, loadAll, locale, runExclusive],
  );

  const maxDailyExpense = useMemo(() => {
    if (!analytics || analytics.dailyFlow.length === 0) return 1;
    return Math.max(1, ...analytics.dailyFlow.map((d) => d.expenseMinor));
  }, [analytics]);

  const prevExpenseDeltaMinor = analytics
    ? subtractMinor(analytics.grossExpenseMinor, analytics.previousPeriodExpenseMinor)
    : 0;

  return (
    <ScreenShell testID="screen-reports">
      {/* Header, Period Switcher & Section Tabs */}
      <View style={styles.card}>
        <View style={[styles.modeRow, { flexDirection: rowDir }]}>
          <Pressable
            testID="reports-mode-month"
            accessibilityRole="button"
            onPress={() => setPeriodMode('MONTH')}
            style={[styles.modeChip, periodMode === 'MONTH' && styles.modeChipActive]}
          >
            <Text style={[styles.modeChipText, periodMode === 'MONTH' && styles.modeChipTextActive]}>
              {locale === 'ar' ? 'شهري' : 'Monthly'}
            </Text>
          </Pressable>
          <Pressable
            testID="reports-mode-year"
            accessibilityRole="button"
            onPress={() => setPeriodMode('YEAR')}
            style={[styles.modeChip, periodMode === 'YEAR' && styles.modeChipActive]}
          >
            <Text style={[styles.modeChipText, periodMode === 'YEAR' && styles.modeChipTextActive]}>
              {locale === 'ar' ? 'سنوي' : 'Yearly'}
            </Text>
          </Pressable>
          <Pressable
            testID="reports-month-today"
            accessibilityRole="button"
            onPress={handleJumpToday}
            style={styles.todayChip}
          >
            <Text style={styles.todayChipText}>{locale === 'ar' ? 'الحالي' : 'Current'}</Text>
          </Pressable>
          {richExporter ? (
            <Pressable
              testID="reports-open-export-center-btn"
              accessibilityRole="button"
              onPress={() => setExportCenterVisible(true)}
              style={styles.todayChip}
            >
              <Text style={styles.todayChipText}>
                {locale === 'ar' ? 'تصدير' : 'Export'}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View style={[styles.monthNavRow, { flexDirection: rowDir }]}>
          <Pressable
            testID="reports-month-prev"
            accessibilityRole="button"
            onPress={() => handleShiftPeriod(-1)}
            style={styles.navBtn}
          >
            <Text style={styles.navArrow}>{locale === 'ar' ? '›' : '‹'}</Text>
          </Pressable>
          <Text testID="reports-month-label" style={styles.navTitle}>
            {periodMode === 'YEAR'
              ? String(viewYear)
              : formatMonthYearLabel(viewYear, viewMonth, locale)}
          </Text>
          <Pressable
            testID="reports-month-next"
            accessibilityRole="button"
            onPress={() => handleShiftPeriod(1)}
            style={styles.navBtn}
          >
            <Text style={styles.navArrow}>{locale === 'ar' ? '‹' : '›'}</Text>
          </Pressable>
        </View>

        {(accounts.length > 1 || accountGroups.length > 0) && section === 'overview' && (
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            <Pressable
              testID="reports-filter-all"
              onPress={() => {
                setFilterAccountId(null);
                setFilterGroupId(null);
              }}
              style={[
                styles.chip,
                filterAccountId === null && filterGroupId === null && styles.chipActive,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  filterAccountId === null && filterGroupId === null && styles.chipTextActive,
                ]}
              >
                {locale === 'ar' ? 'الكل' : 'All'}
              </Text>
            </Pressable>
            {accountGroups.map((grp) => {
              const active = filterGroupId === grp.id;
              return (
                <Pressable
                  key={grp.id}
                  testID={`reports-filter-group-${grp.id}`}
                  onPress={() => {
                    setFilterGroupId(active ? null : grp.id);
                    if (!active) setFilterAccountId(null);
                  }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {locale === 'ar' ? `مجموعة: ${grp.nameAr}` : `Group: ${grp.nameEn}`}
                  </Text>
                </Pressable>
              );
            })}
            {accounts.map((acc) => {
              const active = filterAccountId === acc.id;
              return (
                <Pressable
                  key={acc.id}
                  testID={`reports-filter-account-${acc.id}`}
                  onPress={() => {
                    setFilterAccountId(active ? null : acc.id);
                    if (!active) setFilterGroupId(null);
                  }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {`${locale === 'ar' ? acc.nameAr : acc.nameEn} • ${acc.subType} (${acc.currencyCode})`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}

        <View style={[styles.segmentRow, { flexDirection: rowDir }]}>
          {(
            [
              ['overview', 'reports-section-overview', locale === 'ar' ? 'المصاريف والدخل' : 'Spending'],
              ['work', 'reports-section-work', locale === 'ar' ? 'ربحية العمل' : 'Work Profit'],
              ['forecast', 'reports-section-forecast', locale === 'ar' ? 'التوقعات' : 'Forecast'],
            ] as const
          ).map(([key, testId, label]) => (
            <Pressable
              key={key}
              testID={testId}
              accessibilityRole="button"
              onPress={() => setSection(key)}
              style={[styles.segmentBtn, section === key && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, section === key && styles.segmentTextActive]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {feedback !== null && (
        <View
          testID={feedback.ok ? 'reports-feedback-ok' : 'reports-feedback-error'}
          style={[styles.feedbackBox, feedback.ok ? styles.feedbackOk : styles.feedbackErr]}
        >
          <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
            {feedback.text}
          </Text>
        </View>
      )}

      {/* ==================== OVERVIEW: MONTHLY SPENDING ANALYTICS ==================== */}
      {section === 'overview' && analytics !== null && report !== null && (
        <>
          {/* Summary KPI Strip */}
          <View testID="reports-finance-summary" style={styles.card}>
            <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar' ? 'ملخص التدفق المالي للفترة' : 'Period Cashflow Summary'}
            </Text>

            <View style={[styles.threeCol, { flexDirection: rowDir }]}>
              <View style={styles.kpiBox}>
                <Text style={styles.caption}>{locale === 'ar' ? 'الدخل' : 'Income'}</Text>
                <Text testID="reports-period-income" style={[styles.kpiVal, styles.positiveText]}>
                  {fmt(analytics.grossIncomeMinor)}
                </Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={styles.caption}>{locale === 'ar' ? 'المصروف' : 'Expense'}</Text>
                <Text testID="reports-period-expense" style={[styles.kpiVal, styles.negativeText]}>
                  {fmt(analytics.grossExpenseMinor)}
                </Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={styles.caption}>{locale === 'ar' ? 'الصافي' : 'Net'}</Text>
                <Text testID="reports-period-net" style={styles.kpiVal}>
                  {fmt(analytics.netFlowMinor)}
                </Text>
              </View>
            </View>

            <Text testID="reports-savings-rate" style={[styles.highlight, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar'
                ? `نسبة الادخار: ${analytics.savingsRatePercent !== null ? `${analytics.savingsRatePercent}%` : 'غير متاح'}`
                : `Savings Rate: ${analytics.savingsRatePercent !== null ? `${analytics.savingsRatePercent}%` : 'N/A'}`}
            </Text>

            <Text testID="reports-daily-avg" style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar'
                ? `متوسط الصرف اليومي: ${fmt(analytics.dailyAverageExpenseMinor)} (على ${analytics.daysDenominator} يوم)`
                : `Daily avg spend: ${fmt(analytics.dailyAverageExpenseMinor)} (${analytics.daysDenominator} days)`}
            </Text>

            <Text testID="reports-prev-delta" style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar'
                ? `مقارنة بالفترة السابقة (${fmt(analytics.previousPeriodExpenseMinor)}): ${
                    prevExpenseDeltaMinor === 0
                      ? 'بدون تغيير'
                      : prevExpenseDeltaMinor > 0
                        ? `زيادة بمقدار ${fmt(prevExpenseDeltaMinor)}`
                        : `انخفاض بمقدار ${fmt(Math.abs(prevExpenseDeltaMinor))}`
                  }`
                : `vs Previous Period (${fmt(analytics.previousPeriodExpenseMinor)}): ${
                    prevExpenseDeltaMinor === 0
                      ? 'No change'
                      : prevExpenseDeltaMinor > 0
                        ? `+${fmt(prevExpenseDeltaMinor)}`
                        : `-${fmt(Math.abs(prevExpenseDeltaMinor))}`
                  }`}
            </Text>
          </View>

          {/* Visual Horizontal Bar Chart: Expenses by Parent Category + Subcategories + Drill-Down */}
          <View testID="reports-expense-breakdown" style={styles.card}>
            <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar' ? 'توزيع المصاريف حسب التصنيف' : 'Expenses by Category'}
            </Text>
            {analytics.expenseByParentCategory.length === 0 ? (
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar'
                  ? 'لا توجد مصاريف مسجلة في هذه الفترة.'
                  : 'No expenses recorded in this period.'}
              </Text>
            ) : (
              analytics.expenseByParentCategory.map((row, idx) => {
                const rowKey = row.categoryId ?? `uncat-${idx}`;
                const barColor = BAR_COLORS[idx % BAR_COLORS.length]!;
                const widthPct =
                  row.amountMinor > 0 && row.sharePercent !== null
                    ? Math.min(100, Math.max(4, Math.round(row.sharePercent)))
                    : 0;
                const isExpanded = expandedParentKey === rowKey;
                const displayName = locale === 'ar' ? row.nameAr : row.nameEn;

                return (
                  <View key={rowKey} testID={`reports-cat-row-${rowKey}`} style={styles.barGroup}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setExpandedParentKey(isExpanded ? null : rowKey)}
                      style={styles.barHeaderWrap}
                    >
                      <View style={[styles.barLabelRow, { flexDirection: rowDir }]}>
                        <Text style={[styles.bold, { textAlign: align }]}>
                          {displayName} ({row.txnCount})
                        </Text>
                        <Text style={styles.barAmountText}>
                          {fmt(row.amountMinor)} • {row.sharePercent !== null ? `${row.sharePercent}%` : '0%'}
                        </Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            { width: `${widthPct}%`, backgroundColor: barColor },
                          ]}
                        />
                      </View>
                    </Pressable>

                    {isExpanded && (
                      <View style={styles.subCatBox}>
                        {row.children.map((ch) => (
                          <View
                            key={ch.categoryId ?? ch.nameEn}
                            style={[styles.subCatRow, { flexDirection: rowDir }]}
                          >
                            <Text style={[styles.caption, { textAlign: align }]}>
                              • {locale === 'ar' ? ch.nameAr : ch.nameEn} ({ch.txnCount})
                            </Text>
                            <Text style={styles.caption}>{fmt(ch.amountMinor)}</Text>
                          </View>
                        ))}
                        {onDrillDownToLedger && row.categoryId && (
                          <Pressable
                            testID={`reports-drilldown-${row.categoryId}`}
                            accessibilityRole="button"
                            onPress={() =>
                              onDrillDownToLedger({
                                section: 'ledger',
                                year: viewYear,
                                month: viewMonth,
                                categoryId: row.categoryId ?? undefined,
                                accountId: filterAccountId ?? undefined,
                                kind: 'EXPENSE',
                              })
                            }
                            style={styles.drillBtn}
                          >
                            <Text style={styles.drillBtnText}>
                              {locale === 'ar'
                                ? `عرض معاملات «${displayName}» في الدفتر`
                                : `View "${displayName}" in Ledger`}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </View>

          {/* Income by Source */}
          {analytics.incomeByCategory.length > 0 && (
            <View testID="reports-income-breakdown" style={styles.card}>
              <Text style={[styles.heading, { textAlign: align }]}>
                {locale === 'ar' ? 'توزيع الدخل حسب المصدر' : 'Income by Source'}
              </Text>
              {analytics.incomeByCategory.map((row, idx) => {
                const widthPct = Math.min(100, Math.max(4, Math.round(row.sharePercent ?? 0)));
                return (
                  <View key={row.categoryId ?? `inc-${idx}`} style={styles.barGroup}>
                    <View style={[styles.barLabelRow, { flexDirection: rowDir }]}>
                      <Text style={styles.bold}>
                        {locale === 'ar' ? row.nameAr : row.nameEn}
                      </Text>
                      <Text style={[styles.barAmountText, styles.positiveText]}>
                        {fmt(row.amountMinor)} • {row.sharePercent ?? 0}%
                      </Text>
                    </View>
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.barFill,
                          { width: `${widthPct}%`, backgroundColor: LIGHT_PALETTE.positive },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Daily Spending Flow Visual Bars */}
          {analytics.dailyFlow.some((d) => d.expenseMinor > 0) && (
            <View testID="reports-daily-flow" style={styles.card}>
              <Text style={[styles.heading, { textAlign: align }]}>
                {locale === 'ar' ? 'التدفق اليومي للصرف' : 'Daily Spending Flow'}
              </Text>
              {analytics.dailyFlow
                .filter((d) => d.expenseMinor > 0)
                .slice(0, 12)
                .map((d) => {
                  const pct = Math.min(100, Math.max(6, Math.round((d.expenseMinor / maxDailyExpense) * 100)));
                  return (
                    <View key={d.localDate} style={styles.dailyBarRow}>
                      <View style={[styles.barLabelRow, { flexDirection: rowDir }]}>
                        <Text style={styles.caption}>{d.localDate}</Text>
                        <Text style={styles.caption}>{fmt(d.expenseMinor)}</Text>
                      </View>
                      <View style={styles.barTrackSmall}>
                        <View
                          style={[
                            styles.barFillSmall,
                            { width: `${pct}%`, backgroundColor: LIGHT_PALETTE.workAccent },
                          ]}
                        />
                      </View>
                    </View>
                  );
                })}
            </View>
          )}

          {/* Budgets vs Spent */}
          {budgetList.length > 0 && (
            <View testID="reports-budgets-card" style={styles.card}>
              <Text style={[styles.heading, { textAlign: align }]}>
                {locale === 'ar' ? 'الميزانيات مقابل المنصرف' : 'Budgets vs Spent'}
              </Text>
              {budgetList.map((b) => {
                const pct = Math.min(100, Math.max(0, b.percentUsed));
                return (
                  <View key={b.budget.id} style={styles.barGroup}>
                    <View style={[styles.barLabelRow, { flexDirection: rowDir }]}>
                      <Text style={styles.bold}>
                        {locale === 'ar' ? b.budget.nameAr : b.budget.nameEn}
                      </Text>
                      <Text style={styles.caption}>
                        {fmt(b.spentMinor)} / {fmt(b.budget.limitMinor)} ({b.percentUsed}%)
                      </Text>
                    </View>
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.barFill,
                          {
                            width: `${pct}%`,
                            backgroundColor:
                              b.percentUsed >= 100
                                ? LIGHT_PALETTE.negative
                                : b.percentUsed >= 80
                                  ? LIGHT_PALETTE.warning
                                  : LIGHT_PALETTE.financePrimary,
                          },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Work Days vs Off Days Spending */}
          <View testID="reports-work-vs-off-card" style={styles.card}>
            <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar' ? 'الصرف في أيام العمل مقابل الإجازة' : 'Spending: Work Days vs Off Days'}
            </Text>
            <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar'
                ? `أيام العمل: ${report.workVsOffDays.workDaysCount} • الصرف: ${fmt(report.workVsOffDays.workDayExpenseMinor)}`
                : `Work days: ${report.workVsOffDays.workDaysCount} • Spend: ${fmt(report.workVsOffDays.workDayExpenseMinor)}`}
            </Text>
            <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
              {locale === 'ar'
                ? `متوسط يوم العمل: ${fmt(report.workVsOffDays.averagePerWorkDayMinor)} • صرف الإجازات: ${fmt(report.workVsOffDays.offDayExpenseMinor)}`
                : `Avg/work day: ${fmt(report.workVsOffDays.averagePerWorkDayMinor)} • Off-day spend: ${fmt(report.workVsOffDays.offDayExpenseMinor)}`}
            </Text>
          </View>
        </>
      )}

      {/* ==================== WORK PROFITABILITY ==================== */}
      {section === 'work' && report !== null && (
        <View testID="reports-work-profit-panel" style={styles.card}>
          <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar' ? 'صافي ربح العمل وصافي أجر الساعة' : 'True Net Work Profit & Effective Hourly'}
          </Text>
          <Text testID="reports-total-work-profit" style={[styles.highlight, { textAlign: align }]}>
            {locale === 'ar'
              ? `إجمالي صافي ربح العمل: ${fmt(report.workTotals.trueNetWorkProfitMinor)}`
              : `Total True Net Work Profit: ${fmt(report.workTotals.trueNetWorkProfitMinor)}`}
          </Text>
          <Text testID="reports-total-work-hourly" style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
            {(() => {
              const wt = report.workTotals;
              const rateText =
                wt.overallHourlyRateBasis === 'INCOMPLETE_FIXED_PERIOD'
                  ? locale === 'ar'
                    ? wt.overallEstimatedStandardHourlyMinor !== null
                      ? `غير مكتمل (راتب شهري ثابت — تقدير قياسي: ${fmt(wt.overallEstimatedStandardHourlyMinor)}/س)`
                      : 'غير مكتمل (راتب شهري ثابت)'
                    : wt.overallEstimatedStandardHourlyMinor !== null
                      ? `Incomplete fixed month (std est: ${fmt(wt.overallEstimatedStandardHourlyMinor)}/hr)`
                      : 'Incomplete fixed month'
                  : fmt(wt.overallEffectiveNetHourlyMinor);
              return locale === 'ar'
                ? `صافي أجر الساعة الفعلي: ${rateText} (مصاريف العمل الصافية: ${fmt(wt.netWorkCostMinor)})`
                : `Effective Net Hourly: ${rateText} (Net Work Cost: ${fmt(wt.netWorkCostMinor)})`;
            })()}
          </Text>

          {report.jobReports.length === 0 ? (
            <Text style={[styles.caption, { textAlign: align }]}>
              {locale === 'ar' ? 'لا توجد وظائف مسجّلة بعد.' : 'No jobs recorded yet.'}
            </Text>
          ) : (
            report.jobReports.map((jr) => (
              <View key={jr.jobId} style={styles.infoBox}>
                <Text style={[styles.bold, { textAlign: align }]}>
                  {locale === 'ar' ? jr.jobTitleAr : jr.jobTitleEn}
                </Text>
                <Text style={[styles.caption, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `المستحق: ${fmt(jr.earnedNetMinor)} • مصاريف العمل: ${fmt(jr.netWorkCostMinor)} • صافي الربح: ${fmt(jr.trueNetWorkProfitMinor)}`
                    : `Earned: ${fmt(jr.earnedNetMinor)} • Work Cost: ${fmt(jr.netWorkCostMinor)} • Net Profit: ${fmt(jr.trueNetWorkProfitMinor)}`}
                </Text>
                <Text style={[styles.caption, { textAlign: align }]}>
                  {jr.hourlyRateBasis === 'INCOMPLETE_FIXED_PERIOD'
                    ? locale === 'ar'
                      ? `الساعات المسجّلة: ${(jr.completedPaidMinutes / 60).toFixed(1)} س من ${(jr.expectedPeriodMinutes / 60).toFixed(0)} س قياسية • صافي الساعة: غير مكتمل (تقدير قياسي ${fmt(jr.estimatedStandardHourlyMinor)}/س)`
                      : `Logged: ${(jr.completedPaidMinutes / 60).toFixed(1)}h / ${(jr.expectedPeriodMinutes / 60).toFixed(0)}h std • Net/hr: Incomplete (std est ${fmt(jr.estimatedStandardHourlyMinor)}/hr)`
                    : locale === 'ar'
                      ? `الساعات المدفوعة: ${(jr.completedPaidMinutes / 60).toFixed(1)} س • صافي الساعة: ${fmt(jr.effectiveNetHourlyRateMinor)}`
                      : `Paid hours: ${(jr.completedPaidMinutes / 60).toFixed(1)}h • Net/hr: ${fmt(jr.effectiveNetHourlyRateMinor)}`}
                </Text>
              </View>
            ))
          )}
        </View>
      )}

      {/* ==================== CASHFLOW FORECAST ==================== */}
      {section === 'forecast' && projection !== null && (
        <View testID="reports-forecast-panel" style={styles.card}>
          <Text style={[styles.heading, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar' ? 'توقعات السيولة والرواتب (بدون ترحيل قيود)' : 'Cashflow & Salary Forecast (Non-Posting)'}
          </Text>
          <Text testID="forecast-starting-liquid" style={[styles.detail, { textAlign: align }]}>
            {locale === 'ar'
              ? `السيولة الفعلية الحالية: ${fmt(projection.startingLiquidMinor)}`
              : `Starting Actual Liquid: ${fmt(projection.startingLiquidMinor)}`}
          </Text>
          <Text testID="forecast-ending-liquid" style={[styles.highlight, { textAlign: align }]}>
            {locale === 'ar'
              ? `الرصيد المتوقع بنهاية الفترة: ${fmt(projection.endingProjectedLiquidMinor)}`
              : `Projected Ending Liquid: ${fmt(projection.endingProjectedLiquidMinor)}`}
          </Text>
          <Text testID="forecast-min-liquid" style={[styles.detail, { textAlign: align }]}>
            {locale === 'ar'
              ? `أدنى سيولة متوقعة: ${fmt(projection.minimumProjectedLiquidMinor)} (${projection.minimumProjectedDate})`
              : `Projected Minimum: ${fmt(projection.minimumProjectedLiquidMinor)} (${projection.minimumProjectedDate})`}
          </Text>
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar'
              ? `رواتب متوقعة غير مستلمة: ${fmt(projection.expectedSalaryInflowMinor)} • فواتير مجدولة: ${fmt(projection.scheduledBillsOutflowMinor)}`
              : `Unpaid salary inflow: ${fmt(projection.expectedSalaryInflowMinor)} • Planned bills: ${fmt(projection.scheduledBillsOutflowMinor)}`}
          </Text>

          <LabeledField
            label={locale === 'ar' ? 'اسم السيناريو الافتراضي' : 'What-If Scenario Name'}
            value={scenarioNameInput}
            onChangeText={setScenarioNameInput}
            placeholder={locale === 'ar' ? 'مثلاً: شراء لابتوب' : 'e.g. Buy Laptop'}
            locale={locale}
            testID="forecast-scenario-name-input"
          />
          <View testID="forecast-scenario-create-btn">
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleCreateScenario()}
              style={[styles.button, busy && styles.buttonDisabled]}
            >
              <Text style={styles.buttonText}>
                {locale === 'ar' ? 'إنشاء سيناريو افتراضي' : 'Create What-If Scenario'}
              </Text>
            </Pressable>
          </View>

          {scenarios.length > 0 && (
            <View style={styles.infoBox}>
              <Text style={[styles.caption, { textAlign: align }]}>
                {locale === 'ar' ? `السيناريوهات المحفوظة: ${scenarios.length}` : `Saved scenarios: ${scenarios.length}`}
              </Text>
              <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                {scenarios.map((sc) => (
                  <Pressable
                    key={sc.id}
                    testID={`forecast-scenario-chip-${sc.id}`}
                    onPress={() => void loadAll(sc.id)}
                    style={[styles.chip, selectedScenarioId === sc.id && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, selectedScenarioId === sc.id && styles.chipTextActive]}>
                      {locale === 'ar' ? sc.nameAr : sc.nameEn}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {selectedScenarioId && (
                <>
                  <LabeledField
                    label={locale === 'ar' ? 'وصف البند الافتراضي' : 'Event Label'}
                    value={eventLabelInput}
                    onChangeText={setEventLabelInput}
                    placeholder={locale === 'ar' ? 'مثال: مصروف مخطط' : 'e.g. Planned Expense'}
                    locale={locale}
                    testID="forecast-event-label-input"
                  />
                  <LabeledField
                    label={locale === 'ar' ? 'المبلغ الافتراضي' : 'Event Amount'}
                    unit={bookCurrency}
                    value={eventAmountInput}
                    onChangeText={setEventAmountInput}
                    keyboardType="decimal-pad"
                    placeholder="1500"
                    locale={locale}
                    testID="forecast-event-amount-input"
                  />
                  <View testID="forecast-event-add-btn">
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => void handleAddScenarioOutflow()}
                      style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {locale === 'ar' ? 'إضافة مصروف افتراضي للتوقع' : 'Add What-If Outflow'}
                      </Text>
                    </Pressable>
                  </View>
                  <Pressable
                    testID="forecast-scenario-delete-btn"
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void handleDeleteScenario(selectedScenarioId)}
                    style={[styles.secondaryBtn, busy && styles.buttonDisabled]}
                  >
                    <Text style={[styles.secondaryBtnText, styles.negativeText]}>
                      {locale === 'ar' ? 'حذف السيناريو المحدد' : 'Delete Selected Scenario'}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          )}
        </View>
      )}
      {richExporter ? (
        <ExportCenterModal
          visible={exportCenterVisible}
          onClose={() => setExportCenterVisible(false)}
          locale={locale}
          richExporter={richExporter}
          currentBookId={bookId}
          accounts={accounts.map((a) => ({
            id: a.id,
            label: locale === 'ar' ? a.nameAr : a.nameEn,
          }))}
          defaultFormat="PDF"
          exportBytesToExternalDirectory={exportBytesToExternalDirectory}
        />
      ) : null}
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
  modeRow: { gap: SPACING.xs, alignItems: 'center' },
  modeChip: {
    flex: 1,
    minHeight: 36,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modeChipActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  modeChipText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  modeChipTextActive: { color: LIGHT_PALETTE.onAccent },
  todayChip: {
    paddingHorizontal: SPACING.sm,
    minHeight: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    justifyContent: 'center',
    alignItems: 'center',
  },
  todayChipText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  monthNavRow: { alignItems: 'center', justifyContent: 'space-between', gap: SPACING.xs },
  navBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  navArrow: { fontSize: 20, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  navTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  chipWrap: { flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  chipActive: { backgroundColor: LIGHT_PALETTE.financePrimary, borderColor: LIGHT_PALETTE.financePrimary },
  chipText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textPrimary },
  chipTextActive: { color: LIGHT_PALETTE.onAccent, fontWeight: '600' },
  heading: { fontSize: TYPOGRAPHY.headingSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  highlight: {
    fontSize: 16,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
    fontVariant: ['tabular-nums'],
  },
  bold: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  detail: { fontSize: TYPOGRAPHY.bodySize, color: LIGHT_PALETTE.textPrimary },
  caption: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
  threeCol: { gap: SPACING.xs },
  kpiBox: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.sm,
    padding: SPACING.xs + 2,
    alignItems: 'center',
    gap: 2,
  },
  kpiVal: { fontSize: 13, fontWeight: '700', color: LIGHT_PALETTE.textPrimary, fontVariant: ['tabular-nums'] },
  positiveText: { color: LIGHT_PALETTE.positive },
  negativeText: { color: LIGHT_PALETTE.negative },
  segmentRow: { gap: SPACING.xs, marginTop: 2 },
  segmentBtn: {
    flex: 1,
    minHeight: 42,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  segmentBtnActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  segmentText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  segmentTextActive: { color: LIGHT_PALETTE.onAccent },
  barGroup: { gap: 4 },
  barHeaderWrap: { gap: 4 },
  barLabelRow: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.xs },
  barAmountText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary, fontVariant: ['tabular-nums'] },
  barTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: LIGHT_PALETTE.border,
    overflow: 'hidden',
  },
  barFill: { height: 10, borderRadius: 5 },
  subCatBox: {
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.sm,
    padding: SPACING.sm,
    gap: 6,
    marginTop: 4,
  },
  subCatRow: { justifyContent: 'space-between', alignItems: 'center' },
  drillBtn: {
    marginTop: 4,
    minHeight: 38,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.financePrimary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
  },
  drillBtnText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  dailyBarRow: { gap: 2 },
  barTrackSmall: { height: 6, borderRadius: 3, backgroundColor: LIGHT_PALETTE.border, overflow: 'hidden' },
  barFillSmall: { height: 6, borderRadius: 3 },
  infoBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    gap: SPACING.xs,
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
  secondaryBtnText: { color: LIGHT_PALETTE.textPrimary, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
  feedbackBox: { padding: SPACING.md, borderRadius: RADIUS.md },
  feedbackOk: { backgroundColor: LIGHT_PALETTE.financeSoft },
  feedbackErr: { backgroundColor: '#FEE2E2' },
});
