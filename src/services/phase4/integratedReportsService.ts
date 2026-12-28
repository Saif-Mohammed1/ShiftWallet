import type { EffectiveHourlyRateBasis } from '../../core/domain/work/payrollEngine';
import { parseLocalDate } from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import type {
  BookBalancesSummary,
  LedgerService,
  PeriodIncomeExpenseSummary,
} from '../ledgerService';
import type { PayrollService } from '../work/payrollService';
import type { WorkCoreService } from '../work/workCoreService';
import type { GameyaService } from './gameyaService';
import type { ObligationsAndGoalsService } from './obligationsAndGoalsService';
import type { ReminderService } from './reminderService';
import type { ScheduleService } from './scheduleService';
import type { JobProfitabilityReport, WorkExpenseService } from './workExpenseService';

export interface WorkVsOffDaySpendingReport {
  readonly workDaysCount: number;
  readonly workDayExpenseMinor: number;
  readonly averagePerWorkDayMinor: number | null;
  readonly offDayExpenseMinor: number;
  readonly offDayExpenseDaysWithSpend: number;
  /** Documents overnight shift attribution rule clearly for UI & reports (X08). */
  readonly overnightAttributionRule: 'SHIFT_START_LOCAL_DATE';
}

export interface IntegratedReport {
  readonly startDate: string;
  readonly endDate: string;
  readonly bookCurrency: string;
  readonly balances: BookBalancesSummary;
  readonly periodFlow: PeriodIncomeExpenseSummary;
  /**
   * Savings Rate = `(grossIncome - grossExpense) / grossIncome` (in basis points / percent),
   * or `null` when `grossIncome <= 0` (Master Spec §7.2 — never divides by zero or counts
   * internal transfers into savings goals as expenses!).
   */
  readonly savingsRatePercent: number | null;
  readonly workTotals: {
    readonly expectedNetMinor: number;
    readonly earnedNetMinor: number;
    readonly receivedCashMinor: number;
    readonly outstandingReceivableMinor: number;
    readonly netWorkCostMinor: number;
    readonly trueNetWorkProfitMinor: number;
    readonly completedPaidMinutes: number;
    readonly overallEffectiveNetHourlyMinor: number | null;
    readonly overallEstimatedStandardHourlyMinor: number | null;
    readonly overallHourlyRateBasis: EffectiveHourlyRateBasis;
  };
  readonly jobReports: readonly JobProfitabilityReport[];
  readonly workVsOffDays: WorkVsOffDaySpendingReport;
  readonly upcoming: {
    readonly plannedBillsCount: number;
    readonly plannedBillsTotalMinor: number;
    readonly activeGameyaCount: number;
    readonly gameyaReceivableMinor: number;
    readonly gameyaLiabilityMinor: number;
    readonly activeInstallmentsCount: number;
    readonly activeGoalsCount: number;
    readonly activeRemindersCount: number;
  };
}

/**
 * Integrated Finance + Work Reporting Service (Phase 4 Focus #1, #6, #7, #9 — X06, X08).
 *
 * Strictly enforces:
 * - Available Liquid NEVER includes Expected or Earned unreceived salary.
 * - Gameya, loans, debt repayments, and savings goal transfers are NEVER misclassified as
 *   consumer income or expense.
 * - Work expenses are NEVER double-counted across jobs or general finance totals.
 */
export class IntegratedReportsService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly workCore: WorkCoreService,
    private readonly payroll: PayrollService,
    private readonly workExpenses: WorkExpenseService,
    private readonly schedules: ScheduleService,
    private readonly gameya: GameyaService,
    private readonly obligations: ObligationsAndGoalsService,
    private readonly reminders: ReminderService,
  ) {}

  async getIntegratedReport(
    bookId: string,
    startDate: string,
    endDate: string,
  ): Promise<IntegratedReport> {
    parseLocalDate(startDate);
    parseLocalDate(endDate);

    const balances = await this.ledger.getBookBalancesSummary(bookId);
    const periodFlow = await this.ledger.getPeriodIncomeExpenseSummary(bookId, startDate, endDate);

    const savingsRatePercent =
      periodFlow.grossIncomeMinor > 0
        ? Math.round(((periodFlow.grossIncomeMinor - periodFlow.grossExpenseMinor) / periodFlow.grossIncomeMinor) * 10000) / 100
        : null;

    // 1. Per-job profitability reports & aggregate work KPIs
    const jobs = await this.workCore.listJobs(bookId);
    const jobReports: JobProfitabilityReport[] = [];
    for (const job of jobs) {
      jobReports.push(
        await this.workExpenses.getJobProfitabilityReport(bookId, job.id, startDate, endDate),
      );
    }

    const periods = await this.payroll.listPayPeriods(bookId);
    const overlappingPeriods = periods.filter((p) => p.endDate >= startDate && p.startDate <= endDate);
    let expectedNetMinor = 0;
    let outstandingReceivableMinor = 0;
    for (const p of overlappingPeriods) {
      const s = await this.payroll.calculatePayPeriodSummary(p.id);
      expectedNetMinor += s.calculation.expected.netMinor;
      outstandingReceivableMinor += s.calculation.outstandingMinor;
    }

    const earnedNetMinor = jobReports.reduce((s, r) => s + r.earnedNetMinor, 0);
    const receivedCashMinor = jobReports.reduce((s, r) => s + r.receivedCashMinor, 0);
    const netWorkCostMinor = jobReports.reduce((s, r) => s + r.netWorkCostMinor, 0);
    const trueNetWorkProfitMinor = earnedNetMinor - netWorkCostMinor;
    const completedPaidMinutes = jobReports.reduce((s, r) => s + r.completedPaidMinutes, 0);

    // Aggregate hourly rate ONLY from jobs with complete/shift-scaled hours; never inflate by
    // dividing a full fixed monthly salary over partial shifts!
    const hasIncompleteFixed = jobReports.some(
      (r) => r.hourlyRateBasis === 'INCOMPLETE_FIXED_PERIOD',
    );
    const verifiedHourlyJobs = jobReports.filter((r) => r.effectiveNetHourlyRateMinor !== null);
    const verifiedMinutes = verifiedHourlyJobs.reduce((s, r) => s + r.completedPaidMinutes, 0);
    const verifiedProfit = verifiedHourlyJobs.reduce((s, r) => s + r.trueNetWorkProfitMinor, 0);

    let overallEffectiveNetHourlyMinor: number | null = null;
    let overallEstimatedStandardHourlyMinor: number | null = null;
    let overallHourlyRateBasis: EffectiveHourlyRateBasis = 'NO_HOURS';

    if (hasIncompleteFixed && verifiedMinutes === 0) {
      overallHourlyRateBasis = 'INCOMPLETE_FIXED_PERIOD';
      const totalExpectedMin = jobReports.reduce((s, r) => s + r.expectedPeriodMinutes, 0);
      if (totalExpectedMin > 0) {
        overallEstimatedStandardHourlyMinor = Math.round(
          (trueNetWorkProfitMinor * 60) / totalExpectedMin,
        );
      }
    } else if (verifiedMinutes > 0 && !hasIncompleteFixed) {
      overallEffectiveNetHourlyMinor = Math.round((verifiedProfit * 60) / verifiedMinutes);
      overallHourlyRateBasis = verifiedHourlyJobs.every(
        (r) => r.hourlyRateBasis === 'FINALIZED_FIXED_PERIOD',
      )
        ? 'FINALIZED_FIXED_PERIOD'
        : 'ACTUAL_WORKED_HOURS';
    } else if (verifiedMinutes > 0 && hasIncompleteFixed) {
      // Mixed jobs where at least one fixed-monthly job is incomplete: avoid misleading blended hourly rate
      overallHourlyRateBasis = 'INCOMPLETE_FIXED_PERIOD';
      const totalExpectedMin = jobReports.reduce(
        (s, r) => s + (r.expectedPeriodMinutes > 0 ? r.expectedPeriodMinutes : r.completedPaidMinutes),
        0,
      );
      if (totalExpectedMin > 0) {
        overallEstimatedStandardHourlyMinor = Math.round(
          (trueNetWorkProfitMinor * 60) / totalExpectedMin,
        );
      }
    }

    // 2. Spending on Work Days vs Off Days (X08)
    // Shift attribution: shift's `local_date` (start local date for overnight shifts).
    const shiftDateRows = await this.driver.all<{ local_date: string }>(
      `SELECT DISTINCT local_date
       FROM shifts
       WHERE book_id = ?
         AND status IN ('PLANNED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED')
         AND local_date >= ? AND local_date <= ?`,
      [bookId, startDate, endDate],
    );
    const workDateSet = new Set(shiftDateRows.map((r) => r.local_date));

    const expenseByDateRows = await this.driver.all<{ entry_date: string; exp_sum: number }>(
      `SELECT je.entry_date, COALESCE(SUM(jp.book_amount_minor), 0) AS exp_sum
       FROM journal_postings jp
       INNER JOIN journal_entries je ON je.id = jp.entry_id
       INNER JOIN accounts a ON a.id = jp.account_id
       WHERE je.book_id = ?
         AND a.system_role = 'EXPENSE_CONTROL'
         AND je.entry_date >= ? AND je.entry_date <= ?
       GROUP BY je.entry_date`,
      [bookId, startDate, endDate],
    );

    let workDayExpenseMinor = 0;
    let offDayExpenseMinor = 0;
    let offDayExpenseDaysWithSpend = 0;
    for (const row of expenseByDateRows) {
      if (workDateSet.has(row.entry_date)) {
        workDayExpenseMinor += row.exp_sum;
      } else {
        offDayExpenseMinor += row.exp_sum;
        if (row.exp_sum > 0) offDayExpenseDaysWithSpend += 1;
      }
    }

    const workDaysCount = workDateSet.size;
    const averagePerWorkDayMinor =
      workDaysCount > 0 ? Math.round(workDayExpenseMinor / workDaysCount) : null;

    // 3. Unified upcoming obligations & reminders summary
    const plannedOccs = await this.schedules.listOccurrences(bookId, 'PLANNED');
    const circles = await this.gameya.listCircles(bookId);
    const activeCircles = circles.filter((c) => c.circle.status === 'ACTIVE');
    const plans = await this.obligations.listInstallmentPlans(bookId);
    const goals = await this.obligations.listSavingsGoals(bookId);
    const activeReminders = await this.reminders.listReminders(bookId, true);

    return {
      startDate,
      endDate,
      bookCurrency: balances.bookCurrency,
      balances,
      periodFlow,
      savingsRatePercent,
      workTotals: {
        expectedNetMinor,
        earnedNetMinor,
        receivedCashMinor,
        outstandingReceivableMinor,
        netWorkCostMinor,
        trueNetWorkProfitMinor,
        completedPaidMinutes,
        overallEffectiveNetHourlyMinor,
        overallEstimatedStandardHourlyMinor,
        overallHourlyRateBasis,
      },
      jobReports,
      workVsOffDays: {
        workDaysCount,
        workDayExpenseMinor,
        averagePerWorkDayMinor,
        offDayExpenseMinor,
        offDayExpenseDaysWithSpend,
        overnightAttributionRule: 'SHIFT_START_LOCAL_DATE',
      },
      upcoming: {
        plannedBillsCount: plannedOccs.length,
        plannedBillsTotalMinor: plannedOccs.reduce((s, o) => s + o.amountMinor, 0),
        activeGameyaCount: activeCircles.length,
        gameyaReceivableMinor: activeCircles.reduce((s, c) => s + c.receivableRightMinor, 0),
        gameyaLiabilityMinor: activeCircles.reduce((s, c) => s + c.liabilityObligationMinor, 0),
        activeInstallmentsCount: plans.filter((p) => p.status === 'ACTIVE').length,
        activeGoalsCount: goals.filter((g) => g.status === 'ACTIVE').length,
        activeRemindersCount: activeReminders.length,
      },
    };
  }
}
