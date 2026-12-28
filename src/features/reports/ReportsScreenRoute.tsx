import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { parseMajorToMinor } from '../../domain/money/money';
import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type {
  CashflowProjectionResult,
  ForecastScenarioRecord,
  ForecastService,
} from '../../services/phase4/forecastService';
import type {
  IntegratedReport,
  IntegratedReportsService,
} from '../../services/phase4/integratedReportsService';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface ReportsScreenRouteProps {
  readonly reports: IntegratedReportsService;
  readonly forecast: ForecastService;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly revision?: number;
}

type ReportsSection = 'overview' | 'work' | 'forecast';

/**
 * Phase 4 Integrated Reports & Cashflow Forecast Route (Focus #6, #7, #8, #9 — X05, X06, X08).
 *
 * Displays:
 * - Finance Income/Expense, Savings Rate (`N/A` if income <= 0), & Work Days vs Off Days Spending
 * - Per-Job True Net Work Profit after work expenses (minus refunds) & Effective Net Hourly Rate
 * - Non-posting Cashflow & Salary Forecast with What-If Scenarios (ZERO ledger mutations!)
 */
export function ReportsScreenRoute({
  reports,
  forecast,
  bookId,
  locale = 'ar',
  revision = 0,
}: ReportsScreenRouteProps): React.JSX.Element {
  const [section, setSection] = useState<ReportsSection>('overview');
  const [report, setReport] = useState<IntegratedReport | null>(null);
  const [projection, setProjection] = useState<CashflowProjectionResult | null>(null);
  const [scenarios, setScenarios] = useState<readonly ForecastScenarioRecord[]>([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string | null>(null);

  // What-if scenario creator
  const [scenarioNameInput, setScenarioNameInput] = useState('');
  const [eventLabelInput, setEventLabelInput] = useState('');
  const [eventAmountInput, setEventAmountInput] = useState('');
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const { busy, runExclusive } = useActionLock();
  const align = locale === 'ar' ? arabicAlign(true) : 'left';

  const loadAll = useCallback(
    async (overrideScenarioId?: string | null) => {
      const [rep, scList] = await Promise.all([
        reports.getIntegratedReport(bookId, '2026-01-01', '2026-12-31'),
        forecast.listScenarios(bookId),
      ]);
      setReport(rep);
      setScenarios(scList);
      const preferredId =
        overrideScenarioId !== undefined ? overrideScenarioId : selectedScenarioId;
      const activeScId =
        preferredId && scList.some((s) => s.id === preferredId)
          ? preferredId
          : (scList[0]?.id ?? null);
      setSelectedScenarioId(activeScId);

      const proj = await forecast.projectCashflow({
        bookId,
        startDate: '2026-12-01',
        horizonDays: 31,
        scenarioId: activeScId,
      });
      setProjection(proj);
    },
    [bookId, forecast, reports, selectedScenarioId],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll, revision]);

  const fmt = (minor: number | undefined | null) =>
    report && minor !== undefined && minor !== null
      ? formatMoneyDisplay(minor, 2, report.bookCurrency, locale)
      : 'N/A';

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
        if (!selectedScenarioId) return;
        setFeedback(null);
        try {
          const amt = parseMajorToMinor(eventAmountInput, 2);
          await forecast.addScenarioEvent({
            scenarioId: selectedScenarioId,
            eventDate: '2026-12-15',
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
    [eventAmountInput, eventLabelInput, forecast, loadAll, locale, runExclusive, selectedScenarioId],
  );

  return (
    <ScrollView
      testID="screen-reports"
      style={styles.scroll}
      contentContainerStyle={styles.container}
    >
      <View style={styles.card}>
        <Text testID="screen-reports-title" style={[styles.title, { textAlign: align }]}>
          {locale === 'ar' ? 'التقارير المتكاملة والتوقعات' : 'Integrated Reports & Forecast'}
        </Text>
        <View style={styles.segmentRow}>
          {(
            [
              ['overview', 'reports-section-overview', locale === 'ar' ? 'الملخص' : 'Overview'],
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
          <Text style={[styles.detail, { textAlign: align }]}>{feedback.text}</Text>
        </View>
      )}

      {section === 'overview' && report !== null && (
        <>
          <View testID="reports-finance-summary" style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'التدفق المالي ونسبة الادخار' : 'Cashflow & Savings Rate'}
            </Text>
            <Text style={[styles.detail, { textAlign: align }]}>
              {locale === 'ar'
                ? `إجمالي الدخل الفعلي: ${fmt(report.periodFlow.grossIncomeMinor)}`
                : `Gross Income: ${fmt(report.periodFlow.grossIncomeMinor)}`}
            </Text>
            <Text style={[styles.detail, { textAlign: align }]}>
              {locale === 'ar'
                ? `إجمالي المصروفات الفعلية: ${fmt(report.periodFlow.grossExpenseMinor)}`
                : `Gross Expense: ${fmt(report.periodFlow.grossExpenseMinor)}`}
            </Text>
            <Text testID="reports-savings-rate" style={[styles.highlight, { textAlign: align }]}>
              {locale === 'ar'
                ? `نسبة الادخار: ${report.savingsRatePercent !== null ? `${report.savingsRatePercent}%` : 'N/A'}`
                : `Savings Rate: ${report.savingsRatePercent !== null ? `${report.savingsRatePercent}%` : 'N/A'}`}
            </Text>
          </View>

          <View testID="reports-work-vs-off-card" style={styles.card}>
            <Text style={[styles.heading, { textAlign: align }]}>
              {locale === 'ar' ? 'الصرف في أيام العمل مقابل الإجازة' : 'Spending: Work Days vs Off Days'}
            </Text>
            <Text style={[styles.detail, { textAlign: align }]}>
              {locale === 'ar'
                ? `أيام العمل: ${report.workVsOffDays.workDaysCount} | الصرف: ${fmt(report.workVsOffDays.workDayExpenseMinor)}`
                : `Work days: ${report.workVsOffDays.workDaysCount} | Spend: ${fmt(report.workVsOffDays.workDayExpenseMinor)}`}
            </Text>
            <Text style={[styles.detail, { textAlign: align }]}>
              {locale === 'ar'
                ? `متوسط يوم العمل: ${fmt(report.workVsOffDays.averagePerWorkDayMinor)} | صرف الإجازات: ${fmt(report.workVsOffDays.offDayExpenseMinor)}`
                : `Avg/work day: ${fmt(report.workVsOffDays.averagePerWorkDayMinor)} | Off-day spend: ${fmt(report.workVsOffDays.offDayExpenseMinor)}`}
            </Text>
          </View>
        </>
      )}

      {section === 'work' && report !== null && (
        <View testID="reports-work-profit-panel" style={styles.card}>
          <Text style={[styles.heading, { textAlign: align }]}>
            {locale === 'ar' ? 'صافي ربح العمل وصافي أجر الساعة' : 'True Net Work Profit & Effective Hourly'}
          </Text>
          <Text testID="reports-total-work-profit" style={[styles.highlight, { textAlign: align }]}>
            {locale === 'ar'
              ? `إجمالي صافي ربح العمل: ${fmt(report.workTotals.trueNetWorkProfitMinor)}`
              : `Total True Net Work Profit: ${fmt(report.workTotals.trueNetWorkProfitMinor)}`}
          </Text>
          <Text testID="reports-total-work-hourly" style={[styles.detail, { textAlign: align }]}>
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
                    ? `المستحق: ${fmt(jr.earnedNetMinor)} | مصاريف العمل: ${fmt(jr.netWorkCostMinor)} | صافي الربح: ${fmt(jr.trueNetWorkProfitMinor)}`
                    : `Earned: ${fmt(jr.earnedNetMinor)} | Work Cost: ${fmt(jr.netWorkCostMinor)} | Net Profit: ${fmt(jr.trueNetWorkProfitMinor)}`}
                </Text>
                <Text style={[styles.caption, { textAlign: align }]}>
                  {jr.hourlyRateBasis === 'INCOMPLETE_FIXED_PERIOD'
                    ? locale === 'ar'
                      ? `الساعات المسجّلة: ${(jr.completedPaidMinutes / 60).toFixed(1)} س من ${(jr.expectedPeriodMinutes / 60).toFixed(0)} س قياسية | صافي الساعة: غير مكتمل (تقدير قياسي ${fmt(jr.estimatedStandardHourlyMinor)}/س)`
                      : `Logged: ${(jr.completedPaidMinutes / 60).toFixed(1)}h / ${(jr.expectedPeriodMinutes / 60).toFixed(0)}h std | Net/hr: Incomplete (std est ${fmt(jr.estimatedStandardHourlyMinor)}/hr)`
                    : locale === 'ar'
                      ? `الساعات المدفوعة: ${(jr.completedPaidMinutes / 60).toFixed(1)} س | صافي الساعة: ${fmt(jr.effectiveNetHourlyRateMinor)}`
                      : `Paid hours: ${(jr.completedPaidMinutes / 60).toFixed(1)}h | Net/hr: ${fmt(jr.effectiveNetHourlyRateMinor)}`}
                </Text>
              </View>
            ))
          )}
        </View>
      )}

      {section === 'forecast' && projection !== null && (
        <View testID="reports-forecast-panel" style={styles.card}>
          <Text style={[styles.heading, { textAlign: align }]}>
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
              ? `رواتب متوقعة غير مستلمة: ${fmt(projection.expectedSalaryInflowMinor)} | فواتير مجدولة: ${fmt(projection.scheduledBillsOutflowMinor)}`
              : `Unpaid salary inflow: ${fmt(projection.expectedSalaryInflowMinor)} | Planned bills: ${fmt(projection.scheduledBillsOutflowMinor)}`}
          </Text>

          <TextInput
            testID="forecast-scenario-name-input"
            value={scenarioNameInput}
            onChangeText={setScenarioNameInput}
            placeholder={locale === 'ar' ? 'اسم سيناريو افتراضي (مثلاً: شراء لابتوب)' : 'What-if scenario name'}
            style={[styles.input, { textAlign: align }]}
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
              {selectedScenarioId && (
                <>
                  <TextInput
                    testID="forecast-event-label-input"
                    value={eventLabelInput}
                    onChangeText={setEventLabelInput}
                    placeholder={locale === 'ar' ? 'وصف البند الافتراضي' : 'Event label'}
                    style={[styles.input, { textAlign: align }]}
                  />
                  <TextInput
                    testID="forecast-event-amount-input"
                    value={eventAmountInput}
                    onChangeText={setEventAmountInput}
                    keyboardType="decimal-pad"
                    placeholder={locale === 'ar' ? 'المبلغ (مثلاً 1500)' : 'Amount'}
                    style={[styles.input, { textAlign: align }]}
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
                </>
              )}
            </View>
          )}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: LIGHT_PALETTE.background },
  container: { padding: SPACING.md, gap: SPACING.md },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  title: { fontSize: TYPOGRAPHY.titleSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  heading: { fontSize: TYPOGRAPHY.headingSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  highlight: {
    fontSize: 18,
    fontWeight: '700',
    color: LIGHT_PALETTE.financePrimary,
    fontVariant: ['tabular-nums'],
  },
  bold: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  detail: { fontSize: TYPOGRAPHY.bodySize, color: LIGHT_PALETTE.textPrimary },
  caption: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
  segmentRow: { flexDirection: 'row', gap: SPACING.xs, marginTop: SPACING.xs },
  segmentBtn: {
    flex: 1,
    minHeight: TOUCH_TARGET_MIN_DP,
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
  infoBox: {
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    gap: SPACING.xs,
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
  secondaryBtnText: { color: LIGHT_PALETTE.textPrimary, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
  feedbackBox: { padding: SPACING.md, borderRadius: RADIUS.md },
  feedbackOk: { backgroundColor: LIGHT_PALETTE.financeSoft },
  feedbackErr: { backgroundColor: '#FEE2E2' },
});
