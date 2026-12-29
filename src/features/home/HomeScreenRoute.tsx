import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getDefaultCurrencyMinorUnit } from '../../domain/money/money';
import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import {
  formatMonthYearLabel,
  getTodayLocalDate,
  monthBounds,
  type AppLocale,
} from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { BookBalancesSummary, LedgerService } from '../../services/ledgerService';
import type {
  IntegratedReport,
  IntegratedReportsService,
  MonthlySpendingAnalytics,
} from '../../services/phase4/integratedReportsService';
import type { PayrollService } from '../../services/work/payrollService';
import { ScreenShell } from '../../ui/components/ScreenShell';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import type { PendingQuickAction } from '../shell/AppContext';

export interface HomeScreenRouteProps {
  readonly ledger: LedgerService;
  readonly payroll?: PayrollService;
  readonly reports?: IntegratedReportsService;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly revision?: number;
  readonly onQuickAction?: (action: PendingQuickAction) => void;
  readonly onOpenAllTransactions?: () => void;
}

type RegisterItem = Awaited<ReturnType<LedgerService['queryLedgerRegister']>>['items'][number];

/**
 * Unified Phase 4.1 Home Dashboard (§5):
 * - Period header + calm Available Liquid hero card
 * - 4 Quick Actions (Expense / Income / Transfer / Shift)
 * - Clean empty-state onboarding CTA (zero fake data)
 * - Current-month cashflow strip (Income / Expense / Net)
 * - 4-box Work & Payroll summary (separate from liquid cash, localized empty labels)
 * - Upcoming obligations & Latest 5 transactions with "View All" drill-down
 */
export function HomeScreenRoute({
  ledger,
  payroll,
  reports,
  bookId,
  locale = 'ar',
  revision = 0,
  onQuickAction,
  onOpenAllTransactions,
}: HomeScreenRouteProps): React.JSX.Element {
  const todayStr = getTodayLocalDate();
  const [curYear, curMonth] = todayStr.split('-').map(Number);
  const activeYear = curYear || 2026;
  const activeMonth = curMonth || 12;

  const [summary, setSummary] = useState<BookBalancesSummary | null>(null);
  const [accountCount, setAccountCount] = useState(0);
  const [txnCount, setTxnCount] = useState(0);
  const [latestTxns, setLatestTxns] = useState<readonly RegisterItem[]>([]);
  const [monthlyAnalytics, setMonthlyAnalytics] = useState<MonthlySpendingAnalytics | null>(null);
  const [workKpi, setWorkKpi] = useState<{
    readonly expectedNetMinor: number;
    readonly earnedNetMinor: number;
    readonly receivedMinor: number;
    readonly outstandingMinor: number;
  } | null>(null);
  const [integrated, setIntegrated] = useState<IntegratedReport | null>(null);

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const load = useCallback(async () => {
    const { startDate, endDate } = monthBounds(activeYear, activeMonth);
    const [bal, activeAccounts, reg] = await Promise.all([
      ledger.getBookBalancesSummary(bookId),
      ledger.listActiveAccounts(bookId),
      ledger.queryLedgerRegister(bookId, { limit: 5 }),
    ]);
    setSummary(bal);
    setAccountCount(activeAccounts.length);
    setLatestTxns(reg.items);
    setTxnCount(reg.totalCount);

    if (payroll) {
      const kpi = await payroll.getWorkKpiOverview(bookId, `${activeYear}-01-01`, `${activeYear}-12-31`);
      setWorkKpi(kpi);
    }
    if (reports) {
      const [rep, mAnalytics] = await Promise.all([
        reports.getIntegratedReport(bookId, `${activeYear}-01-01`, `${activeYear}-12-31`),
        reports.getMonthlySpendingAnalytics(bookId, startDate, endDate),
      ]);
      setIntegrated(rep);
      setMonthlyAnalytics(mAnalytics);
    }
  }, [activeMonth, activeYear, bookId, ledger, payroll, reports]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const currency = summary?.bookCurrency ?? 'EGP';
  const currencyMinorUnit = getDefaultCurrencyMinorUnit(currency);
  const fmt = (minor: number | undefined | null) =>
    summary && minor !== undefined && minor !== null
      ? formatMoneyDisplay(minor, currencyMinorUnit, currency, locale)
      : '—';

  const notAvailable = locale === 'ar' ? 'غير متاح' : 'N/A';

  return (
    <ScreenShell testID="screen-home">
      {/* Period Header */}
      <View style={[styles.periodRow, { flexDirection: rowDir }]}>
        <Text testID="home-period-label" style={[styles.periodText, { textAlign: align }]}>
          {formatMonthYearLabel(activeYear, activeMonth, locale)}
        </Text>
        <Text style={styles.periodSub}>
          {locale === 'ar' ? 'ملخصك المالي والعملي' : 'Your Finance & Work Overview'}
        </Text>
      </View>

      {/* Hero Liquidity Card */}
      <View style={styles.heroCard}>
        <Text testID="screen-home-title" style={[styles.heroLabel, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar' ? 'السيولة المتاحة للصرف' : 'Available Liquid'}
        </Text>
        <Text testID="home-available-liquid" style={[styles.heroAmount, { textAlign: align }]}>
          {fmt(summary?.availableLiquidMinor)}
        </Text>
        <Text style={[styles.heroSub, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar'
            ? `صافي الثروة: ${fmt(summary?.netWorthMinor)}`
            : `Net Worth: ${fmt(summary?.netWorthMinor)}`}
        </Text>
        {summary && summary.foreignBalances.length > 0 && (
          <Text
            testID="home-foreign-balances"
            style={[styles.heroSub, { textAlign: align, writingDirection: writingDir }]}
          >
            {locale === 'ar' ? 'عملات أخرى (منفصلة): ' : 'Other Currencies (separate): '}
            {summary.foreignBalances
              .map((fb) => formatMoneyDisplay(fb.totalMinor, fb.minorUnit, fb.currencyCode, locale))
              .join(' • ')}
          </Text>
        )}
      </View>

      {/* 4 Quick Action Buttons */}
      <View style={[styles.quickRow, { flexDirection: rowDir }]}>
        <Pressable
          testID="home-quick-expense"
          accessibilityRole="button"
          onPress={() => onQuickAction?.('EXPENSE')}
          style={styles.quickBtn}
        >
          <Text style={styles.quickIcon}>−</Text>
          <Text style={styles.quickLabel}>{locale === 'ar' ? 'مصروف' : 'Expense'}</Text>
        </Pressable>
        <Pressable
          testID="home-quick-income"
          accessibilityRole="button"
          onPress={() => onQuickAction?.('INCOME')}
          style={styles.quickBtn}
        >
          <Text style={styles.quickIcon}>+</Text>
          <Text style={styles.quickLabel}>{locale === 'ar' ? 'دخل' : 'Income'}</Text>
        </Pressable>
        <Pressable
          testID="home-quick-transfer"
          accessibilityRole="button"
          onPress={() => onQuickAction?.('TRANSFER')}
          style={styles.quickBtn}
        >
          <Text style={styles.quickIcon}>⇄</Text>
          <Text style={styles.quickLabel}>{locale === 'ar' ? 'تحويل' : 'Transfer'}</Text>
        </Pressable>
        <Pressable
          testID="home-quick-shift"
          accessibilityRole="button"
          onPress={() => onQuickAction?.('SHIFT')}
          style={styles.quickBtn}
        >
          <Text style={styles.quickIcon}>◷</Text>
          <Text style={styles.quickLabel}>{locale === 'ar' ? 'وردية' : 'Shift'}</Text>
        </Pressable>
      </View>

      {/* Empty State Onboarding CTA (only when 0 accounts exist — zero fake demo data) */}
      {accountCount === 0 && (
        <View testID="home-empty-onboarding" style={styles.onboardingCard}>
          <Text style={[styles.cardTitle, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar' ? 'مرحبًا بك في ShiftWallet' : 'Welcome to ShiftWallet'}
          </Text>
          <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? 'ابدأ بإضافة أول حساب مالي (مثل النقدي أو البنك) لتسجيل مصاريفك ودخلك بدقة.'
              : 'Start by adding your first financial account (Cash or Bank) to track expenses and income.'}
          </Text>
          <Pressable
            testID="home-empty-account-cta"
            accessibilityRole="button"
            onPress={() => onQuickAction?.('ACCOUNT')}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>
              {locale === 'ar' ? 'إنشاء أول حساب مالي' : 'Create First Account'}
            </Text>
          </Pressable>
        </View>
      )}

      {/* Receivables / Liabilities / Allocated Savings */}
      <View style={[styles.grid, { flexDirection: rowDir }]}>
        <View style={styles.metricCard}>
          <Text style={[styles.metricLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'مستحق لك' : 'Receivables'}
          </Text>
          <Text testID="home-receivables" style={[styles.metricValue, { textAlign: align }]}>
            {fmt(summary?.receivablesMinor)}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={[styles.metricLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'التزامات وديون' : 'Liabilities'}
          </Text>
          <Text testID="home-liabilities" style={[styles.metricValue, { textAlign: align }]}>
            {fmt(summary?.liabilitiesMinor)}
          </Text>
        </View>
      </View>

      {/* Current Month Cashflow Card */}
      {monthlyAnalytics !== null && (
        <View testID="home-month-cashflow" style={styles.card}>
          <Text style={[styles.cardTitle, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? `تدفق شهر ${formatMonthYearLabel(activeYear, activeMonth, locale)}`
              : `${formatMonthYearLabel(activeYear, activeMonth, locale)} Cashflow`}
          </Text>
          <View style={[styles.threeCol, { flexDirection: rowDir }]}>
            <View style={styles.miniBox}>
              <Text style={styles.metricLabel}>{locale === 'ar' ? 'الدخل' : 'Income'}</Text>
              <Text style={[styles.miniVal, styles.positiveText]}>
                {fmt(monthlyAnalytics.grossIncomeMinor)}
              </Text>
            </View>
            <View style={styles.miniBox}>
              <Text style={styles.metricLabel}>{locale === 'ar' ? 'المصروف' : 'Expense'}</Text>
              <Text style={[styles.miniVal, styles.negativeText]}>
                {fmt(monthlyAnalytics.grossExpenseMinor)}
              </Text>
            </View>
            <View style={styles.miniBox}>
              <Text style={styles.metricLabel}>{locale === 'ar' ? 'الصافي' : 'Net'}</Text>
              <Text style={styles.miniVal}>{fmt(monthlyAnalytics.netFlowMinor)}</Text>
            </View>
          </View>
        </View>
      )}

      {/* 4-Box Work & Payroll Summary (Strictly separate from liquid cash) */}
      {workKpi !== null && (
        <View testID="home-work-summary" style={styles.card}>
          <Text style={[styles.cardTitle, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar' ? 'ملخص العمل والرواتب (منفصل عن السيولة)' : 'Work & Payroll (Separate from Cash)'}
          </Text>
          <View style={[styles.grid, { flexDirection: rowDir }]}>
            <View style={styles.miniBox}>
              <Text style={styles.metricLabel}>{locale === 'ar' ? 'المتوقع' : 'Expected'}</Text>
              <Text style={styles.miniVal}>{fmt(workKpi.expectedNetMinor)}</Text>
            </View>
            <View style={styles.miniBox}>
              <Text style={styles.metricLabel}>{locale === 'ar' ? 'المستحق' : 'Earned'}</Text>
              <Text style={styles.miniVal}>{fmt(workKpi.earnedNetMinor)}</Text>
            </View>
          </View>
          <View style={[styles.grid, { flexDirection: rowDir }]}>
            <View style={styles.miniBox}>
              <Text style={styles.metricLabel}>{locale === 'ar' ? 'المستلم فعليًا' : 'Received'}</Text>
              <Text style={[styles.miniVal, styles.positiveText]}>{fmt(workKpi.receivedMinor)}</Text>
            </View>
            <View style={styles.miniBox}>
              <Text style={styles.metricLabel}>{locale === 'ar' ? 'المتبقي' : 'Outstanding'}</Text>
              <Text style={styles.miniVal}>{fmt(workKpi.outstandingMinor)}</Text>
            </View>
          </View>
          {integrated !== null && (
            <Text testID="home-work-profitability" style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
              {(() => {
                const wt = integrated.workTotals;
                const hourlyLabel =
                  wt.overallHourlyRateBasis === 'INCOMPLETE_FIXED_PERIOD'
                    ? locale === 'ar'
                      ? wt.overallEstimatedStandardHourlyMinor !== null
                        ? `غير مكتمل (راتب شهري ثابت — تقدير قياسي ${fmt(wt.overallEstimatedStandardHourlyMinor)}/س)`
                        : 'غير مكتمل (راتب شهري ثابت)'
                      : wt.overallEstimatedStandardHourlyMinor !== null
                        ? `Incomplete fixed month (std est ${fmt(wt.overallEstimatedStandardHourlyMinor)}/hr)`
                        : 'Incomplete fixed month'
                    : wt.overallEffectiveNetHourlyMinor !== null
                      ? fmt(wt.overallEffectiveNetHourlyMinor)
                      : notAvailable;
                return locale === 'ar'
                  ? `صافي ربح العمل بعد المصاريف: ${fmt(wt.trueNetWorkProfitMinor)} • صافي الساعة: ${hourlyLabel}`
                  : `True Net Work Profit: ${fmt(wt.trueNetWorkProfitMinor)} • Net/hr: ${hourlyLabel}`;
              })()}
            </Text>
          )}
        </View>
      )}

      {/* Upcoming Obligations */}
      {integrated !== null && (
        <View testID="home-upcoming-obligations" style={styles.card}>
          <Text style={[styles.cardTitle, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar' ? 'الفواتير والجمعيات والالتزامات' : 'Bills, Gameya & Obligations'}
          </Text>
          <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? `فواتير مجدولة: ${integrated.upcoming.plannedBillsCount} (${fmt(integrated.upcoming.plannedBillsTotalMinor)}) • تذكيرات: ${integrated.upcoming.activeRemindersCount}`
              : `Planned bills: ${integrated.upcoming.plannedBillsCount} (${fmt(integrated.upcoming.plannedBillsTotalMinor)}) • Reminders: ${integrated.upcoming.activeRemindersCount}`}
          </Text>
          <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? `جمعيات نشطة: ${integrated.upcoming.activeGameyaCount} • أقساط: ${integrated.upcoming.activeInstallmentsCount} • أهداف ادخار: ${integrated.upcoming.activeGoalsCount}`
              : `Active Gameya: ${integrated.upcoming.activeGameyaCount} • Installments: ${integrated.upcoming.activeInstallmentsCount} • Goals: ${integrated.upcoming.activeGoalsCount}`}
          </Text>
          <Text testID="home-net-worth" style={[styles.detail, { textAlign: align }]}>
            {locale === 'ar'
              ? `المدخرات المخصصة: ${fmt(summary?.allocatedSavingsMinor)}`
              : `Allocated Savings: ${fmt(summary?.allocatedSavingsMinor)}`}
          </Text>
        </View>
      )}

      {/* Latest Transactions Card with View All drill-down */}
      <View testID="home-latest-txns" style={styles.card}>
        <View style={[styles.sectionHeaderRow, { flexDirection: rowDir }]}>
          <Text style={[styles.cardTitle, { textAlign: align }]}>
            {locale === 'ar' ? 'أحدث المعاملات' : 'Latest Transactions'}
          </Text>
          <Pressable
            testID="home-view-all-txns-btn"
            accessibilityRole="button"
            onPress={onOpenAllTransactions}
          >
            <Text style={styles.linkText}>
              {locale === 'ar' ? 'عرض كل المعاملات' : 'View All'}
            </Text>
          </Pressable>
        </View>

        <Text testID="home-txn-count" style={[styles.caption, { textAlign: align }]}>
          {locale === 'ar'
            ? `إجمالي المعاملات المسجلة: ${txnCount}`
            : `Total posted transactions: ${txnCount}`}
        </Text>

        {latestTxns.length === 0 ? (
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar'
              ? 'لا توجد معاملات بعد. استخدم الأزرار السريعة بالأعلى للتسجيل.'
              : 'No transactions yet. Use the quick actions above to record one.'}
          </Text>
        ) : (
          latestTxns.map((item) => {
            const label = item.categoryNameAr
              ? locale === 'ar'
                ? item.categoryNameAr
                : item.categoryNameEn
              : item.note ?? item.kind;
            const signed = item.kind === 'EXPENSE' ? -item.totalAmountMinor : item.totalAmountMinor;
            return (
              <View key={item.id} style={[styles.txnRow, { flexDirection: rowDir }]}>
                <View style={styles.txnInfo}>
                  <Text style={[styles.txnLabel, { textAlign: align }]}>{label}</Text>
                  <Text style={[styles.caption, { textAlign: align }]}>
                    {item.localDate}
                    {item.note && item.categoryNameAr ? ` • ${item.note}` : ''}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.txnAmt,
                    item.kind === 'EXPENSE'
                      ? styles.negativeText
                      : item.kind === 'INCOME' || item.kind === 'PAY_RECEIPT'
                        ? styles.positiveText
                        : styles.neutralText,
                  ]}
                >
                  {formatMoneyDisplay(
                    signed,
                    getDefaultCurrencyMinorUnit(item.primaryCurrency),
                    item.primaryCurrency,
                    locale,
                  )}
                </Text>
              </View>
            );
          })
        )}
      </View>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  periodRow: { justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 2 },
  periodText: { fontSize: TYPOGRAPHY.headingSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  periodSub: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
  heroCard: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.xs,
  },
  heroLabel: { color: LIGHT_PALETTE.financeSoft, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600' },
  heroAmount: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: 28,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroSub: { color: LIGHT_PALETTE.financeSoft, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
  quickRow: { gap: SPACING.xs },
  quickBtn: {
    flex: 1,
    minHeight: 60,
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 2,
    paddingVertical: SPACING.xs,
  },
  quickIcon: { fontSize: 18, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  quickLabel: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  onboardingCard: {
    backgroundColor: LIGHT_PALETTE.financeSoft,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.financePrimary,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  primaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.financePrimary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
  },
  primaryBtnText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700' },
  grid: { gap: SPACING.sm },
  threeCol: { gap: SPACING.xs },
  metricCard: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  miniBox: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.sm,
    padding: SPACING.sm,
    alignItems: 'center',
    gap: 2,
  },
  miniVal: { fontSize: 13, fontWeight: '700', color: LIGHT_PALETTE.textPrimary, fontVariant: ['tabular-nums'] },
  metricLabel: { fontSize: 11, color: LIGHT_PALETTE.textSecondary },
  metricValue: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  sectionHeaderRow: { justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: TYPOGRAPHY.headingSize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  linkText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  detail: { fontSize: TYPOGRAPHY.bodySize, color: LIGHT_PALETTE.textSecondary },
  caption: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
  txnRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
    gap: SPACING.sm,
  },
  txnInfo: { flex: 1, gap: 2 },
  txnLabel: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  txnAmt: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', fontVariant: ['tabular-nums'] },
  positiveText: { color: LIGHT_PALETTE.positive },
  negativeText: { color: LIGHT_PALETTE.negative },
  neutralText: { color: LIGHT_PALETTE.textPrimary },
});
