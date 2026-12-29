import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import { resolveMonthlyAbsenceDivisorDays } from '../../core/domain/work/payrollEngine';
import {
  evaluateEffectiveNetHourlyRate,
  type EffectiveHourlyRateBasis,
} from '../../core/domain/work/payrollEngine';
import type { SqlDriver } from '../../core/ports/storage';
import { assertPositiveMinor, type MinorUnits } from '../../domain/money/money';
import type { PayrollService } from '../work/payrollService';
import type { WorkCoreService } from '../work/workCoreService';

export type WorkExpenseKind = 'COMMUTE' | 'FOOD' | 'TOOLS' | 'UNIFORM' | 'OTHER';

export interface WorkExpenseLinkRecord {
  readonly id: string;
  readonly bookId: string;
  readonly transactionId: string;
  readonly jobId: string;
  readonly shiftId: string | null;
  readonly payPeriodId: string | null;
  readonly expenseKind: WorkExpenseKind;
  readonly allocatedMinor: number;
  readonly currencyCode: string;
  readonly note: string | null;
}

export interface JobProfitabilityReport {
  readonly jobId: string;
  readonly jobTitleEn: string;
  readonly jobTitleAr: string;
  readonly currencyCode: string;
  readonly completedPaidMinutes: number;
  readonly expectedPeriodMinutes: number;
  readonly earnedNetMinor: number;
  readonly receivedCashMinor: number;
  readonly grossWorkCostMinor: number;
  readonly refundedWorkCostMinor: number;
  readonly netWorkCostMinor: number;
  readonly workCostByKind: Readonly<Record<WorkExpenseKind, number>>;
  readonly trueNetWorkProfitMinor: number; // earnedNetMinor - netWorkCostMinor
  readonly receivedCashNetMinor: number; // receivedCashMinor - netWorkCostMinor
  /** Exact minor units per hour, or `null` when 0 hours (T37) or fixed monthly period is incomplete. */
  readonly effectiveNetHourlyRateMinor: number | null;
  /** Standard full-period estimate for fixed monthly salaries with incomplete logged hours. */
  readonly estimatedStandardHourlyMinor: number | null;
  readonly hourlyRateBasis: EffectiveHourlyRateBasis;
}

/**
 * Work Expense Linkage & True Work Profitability Service (X03, X06 / T35, T36, T37).
 *
 * Non-negotiable invariants:
 * - Linking an expense to a job/shift NEVER creates a second financial transaction and
 *   NEVER allows `SUM(allocated_minor) > transaction.total_amount_minor` (zero double counting!).
 * - Refunding a work-linked expense reduces `netWorkCostMinor` ONCE while leaving gross
 *   earnings completely unchanged (T35).
 * - Net effective hourly rate = `(earnedNetMinor - netWorkCostMinor) / paidHours`, returning
 *   `null` (`N/A`) at 0 hours — and NEVER dividing a full fixed monthly salary by a single
 *   incomplete shift without explicit disclosure!
 */
export class WorkExpenseService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly workCore: WorkCoreService,
    private readonly payroll: PayrollService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async linkExpenseToWork(params: {
    readonly bookId: string;
    readonly transactionId: string;
    readonly jobId: string;
    readonly shiftId?: string | null;
    readonly payPeriodId?: string | null;
    readonly expenseKind: WorkExpenseKind;
    readonly allocatedMinor?: MinorUnits;
    readonly note?: string | null;
  }): Promise<WorkExpenseLinkRecord> {
    const txn = await this.driver.get<{
      id: string;
      kind: string;
      status: string;
      total_amount_minor: number;
      primary_currency: string;
    }>(
      `SELECT id, kind, status, total_amount_minor, primary_currency
       FROM financial_transactions WHERE id = ? AND book_id = ?`,
      [params.transactionId, params.bookId],
    );
    if (!txn) {
      throw new DomainError('TRANSACTION_NOT_FOUND', `Transaction "${params.transactionId}" not found`);
    }
    if (txn.kind !== 'EXPENSE' || txn.status !== 'POSTED') {
      throw new DomainError(
        'WORK_EXPENSE_TARGET_NOT_EXPENSE',
        'Only posted EXPENSE transactions can be linked as work expenses',
      );
    }

    await this.workCore.getJobOrThrow(params.jobId);
    if (params.shiftId) {
      await this.workCore.getShiftOrThrow(params.shiftId);
    }

    const allocatedMinor =
      params.allocatedMinor !== undefined
        ? assertPositiveMinor(params.allocatedMinor, 'workExpense.allocatedMinor')
        : txn.total_amount_minor;

    // Enforce zero double counting across links for the same transaction!
    const existingRow = await this.driver.get<{ total: number | null }>(
      'SELECT COALESCE(SUM(allocated_minor), 0) AS total FROM work_expense_links WHERE transaction_id = ?',
      [txn.id],
    );
    const alreadyLinked = existingRow?.total ?? 0;
    if (alreadyLinked + allocatedMinor > txn.total_amount_minor) {
      throw new DomainError(
        'WORK_EXPENSE_LINK_EXCEEDS_TOTAL',
        `Linking ${allocatedMinor} exceeds remaining unallocated expense (${txn.total_amount_minor - alreadyLinked})`,
      );
    }

    const id = this.ids.next('wel');
    await this.driver.run(
      `INSERT INTO work_expense_links (
        id, book_id, transaction_id, job_id, shift_id, pay_period_id,
        expense_kind, allocated_minor, currency_code, note, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        txn.id,
        params.jobId,
        params.shiftId ?? null,
        params.payPeriodId ?? null,
        params.expenseKind,
        allocatedMinor,
        txn.primary_currency,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );

    return {
      id,
      bookId: params.bookId,
      transactionId: txn.id,
      jobId: params.jobId,
      shiftId: params.shiftId ?? null,
      payPeriodId: params.payPeriodId ?? null,
      expenseKind: params.expenseKind,
      allocatedMinor,
      currencyCode: txn.primary_currency,
      note: params.note ?? null,
    };
  }

  /**
   * Computes exact job profitability after linked work expenses (minus refunds) without
   * double-counting or conflating earned vs received cash (T35, T36, T37).
   */
  async getJobProfitabilityReport(
    bookId: string,
    jobId: string,
    startDate: string,
    endDate: string,
  ): Promise<JobProfitabilityReport> {
    const job = await this.workCore.getJobOrThrow(jobId);

    // 1. Gather earned & received pay from periods overlapping [startDate, endDate]
    const [periods, rateVersions] = await Promise.all([
      this.payroll.listPayPeriods(bookId, job.id),
      this.workCore.listPayRateVersions(job.id),
    ]);
    const overlapping = periods.filter((p) => p.endDate >= startDate && p.startDate <= endDate);

    let earnedNetMinor = 0;
    let receivedCashMinor = 0;
    let completedPaidMinutes = 0;
    let expectedScheduledPaidMinutes = 0;
    let standardExpectedMinutes = 0;
    let isFixedMonthly = false;
    let allPeriodsFinalized = overlapping.length > 0;

    for (const p of overlapping) {
      const s = await this.payroll.calculatePayPeriodSummary(p.id);
      earnedNetMinor += s.calculation.payableNetMinor;
      receivedCashMinor += s.calculation.receivedMinor;
      completedPaidMinutes += s.calculation.earned.totalPaidMinutes;
      expectedScheduledPaidMinutes += s.calculation.expected.totalPaidMinutes;
      if (p.status !== 'FINALIZED') {
        allPeriodsFinalized = false;
      }

      const activeRate =
        rateVersions.find(
          (r) => r.effectiveFrom <= p.startDate && (r.effectiveTo === null || r.effectiveTo >= p.startDate),
        ) ?? rateVersions[rateVersions.length - 1];
      if (activeRate && activeRate.wageMode === 'MONTHLY' && !activeRate.prorateFixedSalary) {
        isFixedMonthly = true;
        const divisorDays = resolveMonthlyAbsenceDivisorDays(activeRate, p.startDate);
        const stdPerPeriod = divisorDays * activeRate.dailyStandardMin;
        standardExpectedMinutes += Math.max(stdPerPeriod, s.calculation.expected.totalPaidMinutes);
      }
    }

    // 2. Gather linked work expenses within [startDate, endDate] and subtract refunds ONCE (T35)
    const linkRows = await this.driver.all<{
      transaction_id: string;
      expense_kind: WorkExpenseKind;
      allocated_minor: number;
      txn_total_minor: number;
    }>(
      `SELECT l.transaction_id, l.expense_kind, l.allocated_minor, t.total_amount_minor AS txn_total_minor
       FROM work_expense_links l
       INNER JOIN financial_transactions t ON t.id = l.transaction_id
       WHERE l.book_id = ? AND l.job_id = ? AND t.status = 'POSTED'
         AND t.local_date >= ? AND t.local_date <= ?`,
      [bookId, job.id, startDate, endDate],
    );

    const workCostByKind: Record<WorkExpenseKind, number> = {
      COMMUTE: 0,
      FOOD: 0,
      TOOLS: 0,
      UNIFORM: 0,
      OTHER: 0,
    };

    let grossWorkCostMinor = 0;
    let refundedWorkCostMinor = 0;

    for (const row of linkRows) {
      grossWorkCostMinor += row.allocated_minor;
      const refundRow = await this.driver.get<{ total: number | null }>(
        `SELECT COALESCE(SUM(total_amount_minor), 0) AS total
         FROM financial_transactions
         WHERE book_id = ? AND kind = 'REFUND' AND status = 'POSTED' AND refund_of_id = ?`,
        [bookId, row.transaction_id],
      );
      const totalRefundedOnTxn = refundRow?.total ?? 0;
      const proportionalRefund =
        row.txn_total_minor > 0
          ? Math.min(
              row.allocated_minor,
              Math.round((totalRefundedOnTxn * row.allocated_minor) / row.txn_total_minor),
            )
          : 0;
      refundedWorkCostMinor += proportionalRefund;
      workCostByKind[row.expense_kind] += row.allocated_minor - proportionalRefund;
    }

    const netWorkCostMinor = Math.max(0, grossWorkCostMinor - refundedWorkCostMinor);
    const trueNetWorkProfitMinor = earnedNetMinor - netWorkCostMinor;
    const receivedCashNetMinor = receivedCashMinor - netWorkCostMinor;

    const hourlyEval = evaluateEffectiveNetHourlyRate({
      earnedNetMinor,
      linkedWorkCostMinor: netWorkCostMinor,
      completedPaidMinutes,
      isFixedMonthly,
      allPeriodsFinalized,
      expectedPeriodMinutes: Math.max(standardExpectedMinutes, expectedScheduledPaidMinutes),
    });

    return {
      jobId: job.id,
      jobTitleEn: job.titleEn,
      jobTitleAr: job.titleAr,
      currencyCode: job.currencyCode,
      completedPaidMinutes,
      expectedPeriodMinutes: hourlyEval.expectedPeriodMinutes,
      earnedNetMinor,
      receivedCashMinor,
      grossWorkCostMinor,
      refundedWorkCostMinor,
      netWorkCostMinor,
      workCostByKind,
      trueNetWorkProfitMinor,
      receivedCashNetMinor,
      effectiveNetHourlyRateMinor: hourlyEval.effectiveNetHourlyRateMinor,
      estimatedStandardHourlyMinor: hourlyEval.estimatedStandardHourlyMinor,
      hourlyRateBasis: hourlyEval.basis,
    };
  }
}
