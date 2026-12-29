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

  /**
   * Monthly / Period Spending & Income Analytics derived STRICTLY from `journal_postings`
   * (`EXPENSE_CONTROL` & `INCOME_CONTROL` — UX-14 / U19 / U21 / U22).
   *
   * Guarantees:
   * - Opening balances, Transfers, Loans/Debt principals, Gameya principal, and Pending Holds
   *   are NEVER counted as consumer income or expense.
   * - Parent category totals sum direct + subcategory postings EXACTLY ONCE (no double counting
   *   on splits, multi-tags, or parent/child rollups).
   * - Refunds reduce their original category's net expense cleanly; negative net categories do
   *   not break percentage bars or charts.
   */
  async getMonthlySpendingAnalytics(
    bookId: string,
    startDate: string,
    endDate: string,
    options?: {
      readonly accountId?: string | null;
      readonly accountGroupId?: string | null;
      readonly tagId?: string | null;
    },
  ): Promise<MonthlySpendingAnalytics> {
    parseLocalDate(startDate);
    parseLocalDate(endDate);

    const book = await this.driver.get<{ reporting_currency: string }>(
      'SELECT reporting_currency FROM books WHERE id = ?',
      [bookId],
    );
    const bookCurrency = book?.reporting_currency ?? 'EGP';

    const extraFilters: string[] = [];
    const extraParams: string[] = [];
    if (options?.accountId) {
      extraFilters.push(
        `EXISTS (SELECT 1 FROM journal_postings jp_acc WHERE jp_acc.entry_id = je.id AND jp_acc.account_id = ?)`,
      );
      extraParams.push(options.accountId);
    }
    if (options?.accountGroupId) {
      extraFilters.push(
        `EXISTS (SELECT 1 FROM journal_postings jp_grp JOIN accounts acc_grp ON acc_grp.id = jp_grp.account_id WHERE jp_grp.entry_id = je.id AND acc_grp.group_id = ?)`,
      );
      extraParams.push(options.accountGroupId);
    }
    if (options?.tagId) {
      extraFilters.push(
        `EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = je.transaction_id AND tt.tag_id = ?)`,
      );
      extraParams.push(options.tagId);
    }
    const extraSql = extraFilters.length > 0 ? ` AND ${extraFilters.join(' AND ')}` : '';

    // 1. Period Expense & Income postings grouped by category (single source of truth!)
    const catRows = await this.driver.all<{
      system_role: 'EXPENSE_CONTROL' | 'INCOME_CONTROL';
      category_id: string | null;
      cat_name_en: string | null;
      cat_name_ar: string | null;
      parent_id: string | null;
      parent_name_en: string | null;
      parent_name_ar: string | null;
      book_sum: number;
      txn_count: number;
    }>(
      `SELECT a.system_role,
              jp.category_id,
              c.name_en AS cat_name_en,
              c.name_ar AS cat_name_ar,
              pc.id AS parent_id,
              pc.name_en AS parent_name_en,
              pc.name_ar AS parent_name_ar,
              COALESCE(SUM(jp.book_amount_minor), 0) AS book_sum,
              COUNT(DISTINCT je.transaction_id) AS txn_count
       FROM journal_postings jp
       INNER JOIN journal_entries je ON je.id = jp.entry_id
       INNER JOIN accounts a ON a.id = jp.account_id
       LEFT JOIN categories c ON c.id = jp.category_id
       LEFT JOIN categories pc ON pc.id = c.parent_id
       WHERE je.book_id = ?
         AND a.system_role IN ('EXPENSE_CONTROL', 'INCOME_CONTROL')
         AND je.entry_date >= ? AND je.entry_date <= ?${extraSql}
       GROUP BY a.system_role, jp.category_id`,
      [bookId, startDate, endDate, ...extraParams],
    );

    let grossExpenseMinor = 0;
    let grossIncomeMinor = 0;

    type MutableParent = {
      categoryId: string | null;
      nameEn: string;
      nameAr: string;
      amountMinor: number;
      txnCount: number;
      children: {
        readonly categoryId: string | null;
        readonly nameEn: string;
        readonly nameAr: string;
        readonly amountMinor: number;
        readonly txnCount: number;
      }[];
    };

    const expParentMap = new Map<string, MutableParent>();
    const incParentMap = new Map<string, MutableParent>();

    for (const r of catRows) {
      const isExpense = r.system_role === 'EXPENSE_CONTROL';
      const signedAmount = isExpense ? r.book_sum : -r.book_sum;
      if (isExpense) {
        grossExpenseMinor += signedAmount;
      } else {
        grossIncomeMinor += signedAmount;
      }

      const targetMap = isExpense ? expParentMap : incParentMap;
      const topId = r.parent_id ?? r.category_id;
      const key = topId ?? '__uncategorized__';
      const topNameEn = r.parent_id
        ? (r.parent_name_en ?? 'Uncategorized')
        : (r.cat_name_en ?? 'Uncategorized');
      const topNameAr = r.parent_id
        ? (r.parent_name_ar ?? 'غير مصنّف')
        : (r.cat_name_ar ?? 'غير مصنّف');

      let group = targetMap.get(key);
      if (!group) {
        group = {
          categoryId: topId,
          nameEn: topNameEn,
          nameAr: topNameAr,
          amountMinor: 0,
          txnCount: 0,
          children: [],
        };
        targetMap.set(key, group);
      }
      group.amountMinor += signedAmount;
      group.txnCount += r.txn_count;

      if (r.parent_id && r.category_id) {
        group.children.push({
          categoryId: r.category_id,
          nameEn: r.cat_name_en ?? 'Other',
          nameAr: r.cat_name_ar ?? 'أخرى',
          amountMinor: signedAmount,
          txnCount: r.txn_count,
        });
      }
    }

    const toBreakdown = (
      map: Map<string, MutableParent>,
      totalMinor: number,
    ): readonly CategoryBreakdownRow[] => {
      const positiveSum = [...map.values()].reduce(
        (s, g) => s + (g.amountMinor > 0 ? g.amountMinor : 0),
        0,
      );
      const denom = totalMinor > 0 ? totalMinor : positiveSum;
      return [...map.values()]
        .filter((g) => g.amountMinor !== 0)
        .sort((a, b) => b.amountMinor - a.amountMinor)
        .map((g) => ({
          categoryId: g.categoryId,
          nameEn: g.nameEn,
          nameAr: g.nameAr,
          amountMinor: g.amountMinor,
          sharePercent:
            denom > 0 && g.amountMinor > 0
              ? Math.round((g.amountMinor / denom) * 1000) / 10
              : null,
          txnCount: g.txnCount,
          children: g.children
            .filter((ch) => ch.amountMinor !== 0)
            .sort((a, b) => b.amountMinor - a.amountMinor),
        }));
    };

    const expenseByParentCategory = toBreakdown(expParentMap, grossExpenseMinor);
    const incomeByCategory = toBreakdown(incParentMap, grossIncomeMinor);

    // 2. Daily income vs expense series for real bar chart
    const dailyRows = await this.driver.all<{
      entry_date: string;
      exp_sum: number;
      inc_sum: number;
    }>(
      `SELECT je.entry_date,
              COALESCE(SUM(CASE WHEN a.system_role = 'EXPENSE_CONTROL' THEN jp.book_amount_minor ELSE 0 END), 0) AS exp_sum,
              COALESCE(SUM(CASE WHEN a.system_role = 'INCOME_CONTROL' THEN -jp.book_amount_minor ELSE 0 END), 0) AS inc_sum
       FROM journal_postings jp
       INNER JOIN journal_entries je ON je.id = jp.entry_id
       INNER JOIN accounts a ON a.id = jp.account_id
       WHERE je.book_id = ?
         AND a.system_role IN ('EXPENSE_CONTROL', 'INCOME_CONTROL')
         AND je.entry_date >= ? AND je.entry_date <= ?${extraSql}
       GROUP BY je.entry_date
       ORDER BY je.entry_date ASC`,
      [bookId, startDate, endDate, ...extraParams],
    );

    // 3. Top 5 posted expenses in period strictly from EXPENSE_CONTROL book amounts (respects shared bills, multi-currency & filters)
    const topRows = await this.driver.all<{
      id: string;
      local_date: string;
      note: string | null;
      expense_minor: number;
      cat_name_en: string | null;
      cat_name_ar: string | null;
    }>(
      `SELECT ft.id,
              ft.local_date,
              ft.note,
              COALESCE(SUM(jp.book_amount_minor), 0) AS expense_minor,
              (SELECT c.name_en FROM journal_postings jp2
               JOIN categories c ON c.id = jp2.category_id
               WHERE jp2.entry_id = je.id LIMIT 1) AS cat_name_en,
              (SELECT c.name_ar FROM journal_postings jp2
               JOIN categories c ON c.id = jp2.category_id
               WHERE jp2.entry_id = je.id LIMIT 1) AS cat_name_ar
       FROM journal_postings jp
       INNER JOIN journal_entries je ON je.id = jp.entry_id
       INNER JOIN financial_transactions ft ON ft.id = je.transaction_id
       INNER JOIN accounts a ON a.id = jp.account_id
       WHERE je.book_id = ?
         AND ft.status = 'POSTED'
         AND a.system_role = 'EXPENSE_CONTROL'
         AND je.entry_date >= ? AND je.entry_date <= ?${extraSql}
       GROUP BY ft.id
       HAVING expense_minor > 0
       ORDER BY expense_minor DESC, ft.local_date DESC
       LIMIT 5`,
      [bookId, startDate, endDate, ...extraParams],
    );

    // 4. Calendar-aware previous period comparison (exact previous month for full calendar months,
    //    exact previous year for full calendar years, or same-length preceding span for custom ranges)
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    const endMs = Date.parse(`${endDate}T00:00:00Z`);
    const daysDenominator = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
    const { prevStart, prevEnd } = computePreviousPeriodBounds(startDate, endDate, startMs, daysDenominator);
    const prevFlow = await this.ledger.getPeriodIncomeExpenseSummary(bookId, prevStart, prevEnd, {
      accountId: options?.accountId ?? null,
      accountGroupId: options?.accountGroupId ?? null,
      tagId: options?.tagId ?? null,
    });

    const netFlowMinor = grossIncomeMinor - grossExpenseMinor;
    const savingsRatePercent =
      grossIncomeMinor > 0
        ? Math.round(((grossIncomeMinor - grossExpenseMinor) / grossIncomeMinor) * 1000) / 10
        : null;
    const dailyAverageExpenseMinor = Math.round(grossExpenseMinor / daysDenominator);

    return {
      startDate,
      endDate,
      bookCurrency,
      daysDenominator,
      grossIncomeMinor,
      grossExpenseMinor,
      netFlowMinor,
      savingsRatePercent,
      dailyAverageExpenseMinor,
      previousPeriodExpenseMinor: prevFlow.grossExpenseMinor,
      previousPeriodIncomeMinor: prevFlow.grossIncomeMinor,
      expenseByParentCategory,
      incomeByCategory,
      dailyFlow: dailyRows.map((d) => ({
        localDate: d.entry_date,
        incomeMinor: d.inc_sum,
        expenseMinor: d.exp_sum,
      })),
      topExpenses: topRows.map((t) => ({
        id: t.id,
        localDate: t.local_date,
        note: t.note,
        amountMinor: t.expense_minor,
        categoryNameEn: t.cat_name_en ?? 'Uncategorized',
        categoryNameAr: t.cat_name_ar ?? 'غير مصنّف',
      })),
    };
  }
}

/**
 * Computes exact calendar-aware previous period bounds (B-020):
 * - Full calendar month (YYYY-MM-01..lastDayOfMonth) -> exact previous calendar month (handles 28/29/30/31 days & Jan->Dec)
 * - Full calendar year (YYYY-01-01..YYYY-12-31) -> exact previous calendar year (handles leap years)
 * - Any other custom range -> same day span immediately preceding startDate
 */
function computePreviousPeriodBounds(
  startDate: string,
  endDate: string,
  startMs: number,
  daysDenominator: number,
): { readonly prevStart: string; readonly prevEnd: string } {
  const sParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  const eParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endDate);
  if (sParts && eParts) {
    const sy = Number(sParts[1]);
    const sm = Number(sParts[2]);
    const sd = Number(sParts[3]);
    const ey = Number(eParts[1]);
    const em = Number(eParts[2]);
    const ed = Number(eParts[3]);

    // Exact full calendar year
    if (sy === ey && sm === 1 && sd === 1 && em === 12 && ed === 31) {
      const py = sy - 1;
      return { prevStart: `${py}-01-01`, prevEnd: `${py}-12-31` };
    }

    // Exact full calendar month
    if (sy === ey && sm === em && sd === 1) {
      const lastDay = new Date(Date.UTC(sy, sm, 0)).getUTCDate();
      if (ed === lastDay) {
        const py = sm === 1 ? sy - 1 : sy;
        const pm = sm === 1 ? 12 : sm - 1;
        const prevLastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
        const pad = (n: number) => String(n).padStart(2, '0');
        return {
          prevStart: `${py}-${pad(pm)}-01`,
          prevEnd: `${py}-${pad(pm)}-${pad(prevLastDay)}`,
        };
      }
    }
  }

  return {
    prevEnd: new Date(startMs - 86_400_000).toISOString().slice(0, 10),
    prevStart: new Date(startMs - daysDenominator * 86_400_000).toISOString().slice(0, 10),
  };
}

export interface CategoryBreakdownRow {
  readonly categoryId: string | null;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly amountMinor: number;
  readonly sharePercent: number | null;
  readonly txnCount: number;
  readonly children: readonly {
    readonly categoryId: string | null;
    readonly nameEn: string;
    readonly nameAr: string;
    readonly amountMinor: number;
    readonly txnCount: number;
  }[];
}

export interface MonthlySpendingAnalytics {
  readonly startDate: string;
  readonly endDate: string;
  readonly bookCurrency: string;
  readonly daysDenominator: number;
  readonly grossIncomeMinor: number;
  readonly grossExpenseMinor: number;
  readonly netFlowMinor: number;
  readonly savingsRatePercent: number | null;
  readonly dailyAverageExpenseMinor: number;
  readonly previousPeriodExpenseMinor: number;
  readonly previousPeriodIncomeMinor: number;
  readonly expenseByParentCategory: readonly CategoryBreakdownRow[];
  readonly incomeByCategory: readonly CategoryBreakdownRow[];
  readonly dailyFlow: readonly {
    readonly localDate: string;
    readonly incomeMinor: number;
    readonly expenseMinor: number;
  }[];
  readonly topExpenses: readonly {
    readonly id: string;
    readonly localDate: string;
    readonly note: string | null;
    readonly amountMinor: number;
    readonly categoryNameEn: string;
    readonly categoryNameAr: string;
  }[];
}
