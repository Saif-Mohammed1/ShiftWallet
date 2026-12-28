import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { arabicAlign } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { formatMoneyDisplay } from '../../i18n/formatMoney';
import type { BookBalancesSummary, LedgerService } from '../../services/ledgerService';
import type {
  IntegratedReport,
  IntegratedReportsService,
} from '../../services/phase4/integratedReportsService';
import type { PayrollService } from '../../services/work/payrollService';
import { LIGHT_PALETTE, RADIUS, SPACING, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface HomeScreenRouteProps {
  readonly ledger: LedgerService;
  readonly payroll?: PayrollService;
  readonly reports?: IntegratedReportsService;
  readonly bookId: string;
  readonly locale?: AppLocale;
  readonly revision?: number;
}

/**
 * Unified Phase 4 Home Dashboard (Master Spec §2.1, §7 & Phase 4 Focus #1).
 *
 * Strictly derived from `journal_postings` & live work/obligation tables:
 * - Available Liquid NEVER includes Expected or Earned unreceived salary.
 * - Gameya, savings goals (`ALLOCATED_SAVINGS`), receivables, and liabilities are shown
 *   distinctly without inflating free cash or consumer income/expense.
 */
export function HomeScreenRoute({
  ledger,
  payroll,
  reports,
  bookId,
  locale = 'ar',
  revision = 0,
}: HomeScreenRouteProps): React.JSX.Element {
  const [summary, setSummary] = useState<BookBalancesSummary | null>(null);
  const [txnCount, setTxnCount] = useState(0);
  const [workKpi, setWorkKpi] = useState<{
    readonly expectedNetMinor: number;
    readonly earnedNetMinor: number;
    readonly receivedMinor: number;
    readonly outstandingMinor: number;
  } | null>(null);
  const [integrated, setIntegrated] = useState<IntegratedReport | null>(null);
  const align = locale === 'ar' ? arabicAlign(true) : 'left';

  const load = useCallback(async () => {
    const [bal, txns] = await Promise.all([
      ledger.getBookBalancesSummary(bookId),
      ledger.searchTransactions(bookId, { limit: 100 }),
    ]);
    setSummary(bal);
    setTxnCount(txns.length);
    if (payroll) {
      const kpi = await payroll.getWorkKpiOverview(bookId, '2026-01-01', '2026-12-31');
      setWorkKpi(kpi);
    }
    if (reports) {
      const rep = await reports.getIntegratedReport(bookId, '2026-01-01', '2026-12-31');
      setIntegrated(rep);
    }
  }, [bookId, ledger, payroll, reports]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const fmt = (minor: number | undefined) =>
    summary && minor !== undefined
      ? formatMoneyDisplay(minor, 2, summary.bookCurrency, locale)
      : '—';

  return (
    <ScrollView
      testID="screen-home"
      style={styles.scroll}
      contentContainerStyle={styles.container}
    >
      <View style={styles.heroCard}>
        <Text testID="screen-home-title" style={[styles.heroLabel, { textAlign: align }]}>
          {locale === 'ar' ? 'السيولة المتاحة للصرف' : 'Available Liquid'}
        </Text>
        <Text testID="home-available-liquid" style={[styles.heroAmount, { textAlign: align }]}>
          {fmt(summary?.availableLiquidMinor)}
        </Text>
        <Text style={[styles.heroSub, { textAlign: align }]}>
          {locale === 'ar'
            ? `صافي الثروة: ${fmt(summary?.netWorthMinor)}`
            : `Net Worth: ${fmt(summary?.netWorthMinor)}`}
        </Text>
      </View>

      <View style={styles.grid}>
        <View style={styles.metricCard}>
          <Text style={[styles.metricLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'لك عند الناس والجمعيات' : 'Receivables'}
          </Text>
          <Text testID="home-receivables" style={[styles.metricValue, { textAlign: align }]}>
            {fmt(summary?.receivablesMinor)}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={[styles.metricLabel, { textAlign: align }]}>
            {locale === 'ar' ? 'الالتزامات والديون' : 'Liabilities'}
          </Text>
          <Text testID="home-liabilities" style={[styles.metricValue, { textAlign: align }]}>
            {fmt(summary?.liabilitiesMinor)}
          </Text>
        </View>
      </View>

      {workKpi !== null && (
        <View testID="home-work-summary" style={styles.card}>
          <Text style={[styles.cardTitle, { textAlign: align }]}>
            {locale === 'ar' ? 'ملخص العمل والرواتب (منفصل عن السيولة)' : 'Work & Payroll (Separate from Cash)'}
          </Text>
          <Text style={[styles.detail, { textAlign: align }]}>
            {locale === 'ar'
              ? `المتوقع: ${fmt(workKpi.expectedNetMinor)} | المستحق: ${fmt(workKpi.earnedNetMinor)}`
              : `Expected: ${fmt(workKpi.expectedNetMinor)} | Earned: ${fmt(workKpi.earnedNetMinor)}`}
          </Text>
          <Text style={[styles.detail, { textAlign: align }]}>
            {locale === 'ar'
              ? `المستلم فعليًا: ${fmt(workKpi.receivedMinor)} | المتبقي: ${fmt(workKpi.outstandingMinor)}`
              : `Received: ${fmt(workKpi.receivedMinor)} | Outstanding: ${fmt(workKpi.outstandingMinor)}`}
          </Text>
          {integrated !== null && (
            <Text testID="home-work-profitability" style={[styles.detail, { textAlign: align }]}>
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
                      : 'N/A';
                return locale === 'ar'
                  ? `صافي ربح العمل بعد المصاريف: ${fmt(wt.trueNetWorkProfitMinor)} | صافي الساعة: ${hourlyLabel}`
                  : `True Net Work Profit: ${fmt(wt.trueNetWorkProfitMinor)} | Net/hr: ${hourlyLabel}`;
              })()}
            </Text>
          )}
        </View>
      )}

      {integrated !== null && (
        <View testID="home-upcoming-obligations" style={styles.card}>
          <Text style={[styles.cardTitle, { textAlign: align }]}>
            {locale === 'ar' ? 'الفواتير والجمعيات والالتزامات' : 'Bills, Gameya & Obligations'}
          </Text>
          <Text style={[styles.detail, { textAlign: align }]}>
            {locale === 'ar'
              ? `فواتير مجدولة: ${integrated.upcoming.plannedBillsCount} (${fmt(integrated.upcoming.plannedBillsTotalMinor)}) | تذكيرات: ${integrated.upcoming.activeRemindersCount}`
              : `Planned bills: ${integrated.upcoming.plannedBillsCount} (${fmt(integrated.upcoming.plannedBillsTotalMinor)}) | Reminders: ${integrated.upcoming.activeRemindersCount}`}
          </Text>
          <Text style={[styles.detail, { textAlign: align }]}>
            {locale === 'ar'
              ? `جمعيات نشطة: ${integrated.upcoming.activeGameyaCount} | أقساط: ${integrated.upcoming.activeInstallmentsCount} | أهداف ادخار: ${integrated.upcoming.activeGoalsCount}`
              : `Active Gameya: ${integrated.upcoming.activeGameyaCount} | Installments: ${integrated.upcoming.activeInstallmentsCount} | Goals: ${integrated.upcoming.activeGoalsCount}`}
          </Text>
        </View>
      )}

      <View style={styles.card}>
        <Text style={[styles.cardTitle, { textAlign: align }]}>
          {locale === 'ar' ? 'ملخص الدفتر المشفّر' : 'Encrypted Ledger Summary'}
        </Text>
        <Text testID="home-net-worth" style={[styles.detail, { textAlign: align }]}>
          {locale === 'ar'
            ? `المدخرات المخصصة: ${fmt(summary?.allocatedSavingsMinor)}`
            : `Allocated Savings: ${fmt(summary?.allocatedSavingsMinor)}`}
        </Text>
        <Text testID="home-txn-count" style={[styles.detail, { textAlign: align }]}>
          {locale === 'ar'
            ? `عدد المعاملات المرحّلة: ${txnCount}`
            : `Posted transactions: ${txnCount}`}
        </Text>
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
  heroCard: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.xs,
  },
  heroLabel: {
    color: LIGHT_PALETTE.financeSoft,
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
  },
  heroAmount: {
    color: LIGHT_PALETTE.onAccent,
    fontSize: 28,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroSub: {
    color: LIGHT_PALETTE.financeSoft,
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '600',
  },
  grid: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  metricCard: {
    flex: 1,
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  metricLabel: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
  },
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
    gap: SPACING.xs,
  },
  cardTitle: {
    fontSize: TYPOGRAPHY.headingSize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  detail: {
    fontSize: TYPOGRAPHY.bodySize,
    color: LIGHT_PALETTE.textSecondary,
  },
});
