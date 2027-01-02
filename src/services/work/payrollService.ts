import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import {
  calculatePayrollPeriod,
  requireMonthlySalaryMinor,
  type PayrollAdjustmentInput,
  type PayrollLeaveInput,
  type PayrollOvertimeEntryInput,
  type PayrollPeriodCalculation,
  type PayrollShiftInput,
} from '../../core/domain/work/payrollEngine';
import { parseLocalDate } from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import { assertPositiveMinor, negateMinor, type MinorUnits } from '../../domain/money/money';
import type { LedgerService } from '../ledgerService';
import type { OvertimeEntryRecord, PayPeriodKind, WorkCoreService } from './workCoreService';

export type PayPeriodStatus = 'OPEN' | 'FINALIZED';
export type PayReceiptKind = 'SALARY' | 'ADVANCE' | 'PARTIAL' | 'BONUS' | 'REFUND_OVERPAYMENT';
export type PayAdjustmentKind =
  | 'ALLOWANCE'
  | 'BONUS'
  | 'TIPS'
  | 'COMMISSION'
  | 'EXTRA_WORK'
  | 'DEDUCTION'
  | 'CORRECTION';

export interface PayPeriodRecord {
  readonly id: string;
  readonly bookId: string;
  readonly jobId: string;
  readonly periodKind: PayPeriodKind;
  readonly startDate: string;
  readonly endDate: string;
  readonly currencyCode: string;
  readonly status: PayPeriodStatus;
  readonly finalizedNetMinor: number | null;
  readonly finalizedAtUtc: string | null;
  readonly note: string | null;
}

export interface PayPeriodSummary {
  readonly period: PayPeriodRecord;
  readonly calculation: PayrollPeriodCalculation;
  readonly receipts: readonly PayReceiptRecord[];
  readonly adjustments: readonly PayrollAdjustmentInput[];
  readonly overtimeEntries?: readonly OvertimeEntryRecord[];
}

export interface PayReceiptRecord {
  readonly id: string;
  readonly bookId: string;
  readonly jobId: string;
  readonly receiptKind: PayReceiptKind;
  readonly idempotencyKey: string;
  readonly transactionId: string;
  readonly accountId: string;
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly localDate: string;
  readonly note: string | null;
  readonly createdAtUtc: string;
}

interface PayPeriodRow {
  id: string;
  book_id: string;
  job_id: string;
  period_kind: PayPeriodKind;
  start_date: string;
  end_date: string;
  currency_code: string;
  status: PayPeriodStatus;
  finalized_net_minor: number | null;
  finalized_at_utc: string | null;
  finalized_rule_snapshot_json: string | null;
  note: string | null;
}

interface PayReceiptRow {
  id: string;
  book_id: string;
  job_id: string;
  receipt_kind: PayReceiptKind;
  idempotency_key: string;
  transaction_id: string;
  account_id: string;
  amount_minor: number;
  currency_code: string;
  local_date: string;
  note: string | null;
  created_at_utc: string;
}

function mapPeriod(r: PayPeriodRow): PayPeriodRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    jobId: r.job_id,
    periodKind: r.period_kind,
    startDate: r.start_date,
    endDate: r.end_date,
    currencyCode: r.currency_code,
    status: r.status,
    finalizedNetMinor: r.finalized_net_minor,
    finalizedAtUtc: r.finalized_at_utc,
    note: r.note,
  };
}

function mapReceipt(r: PayReceiptRow): PayReceiptRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    jobId: r.job_id,
    receiptKind: r.receipt_kind,
    idempotencyKey: r.idempotency_key,
    transactionId: r.transaction_id,
    accountId: r.account_id,
    amountMinor: r.amount_minor,
    currencyCode: r.currency_code,
    localDate: r.local_date,
    note: r.note,
    createdAtUtc: r.created_at_utc,
  };
}

/**
 * Payroll & Cash-Basis Pay Receipt Service (Phase 3 — W12, W13, W14, X02, T30-T34, T50).
 *
 * Non-negotiable invariants:
 * 1. Completing shifts or finalizing a pay period NEVER posts to the cash ledger (T32).
 * 2. Finalizing freezes `finalized_net_minor` and the complete breakdown snapshot so future
 *    rate raises NEVER retroactively alter finalized earnings (T30).
 * 3. Every cash receipt (advance, partial, salary, bonus) atomically posts ONE balanced
 *    `PAY_RECEIPT` journal entry (`Debit` asset account, `Credit` `INCOME_CONTROL`) AND inserts
 *    `pay_receipts` + `pay_allocations` inside ONE SQLite transaction.
 * 4. Triple-layer duplicate guard (`idempotency_key` + `financial_transactions.external_key` +
 *    `UNIQUE transaction_id`): calling `recordPayReceipt` twice with the same `idempotencyKey`
 *    returns the exact existing receipt with ZERO duplicate journals (T34).
 * 5. Approved 6000 + Advance 1000 + Partial 3000 -> cash income 4000, outstanding 2000 (T33).
 * 6. Overpayment (`received > payable`) discloses `overpaymentCreditMinor` cleanly without
 *    mutating or deleting received cash (T50).
 */
export class PayrollService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly workCore: WorkCoreService,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createPayPeriod(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly startDate: string;
    readonly endDate: string;
    readonly periodKind?: PayPeriodKind;
    readonly note?: string | null;
  }): Promise<PayPeriodRecord> {
    parseLocalDate(params.startDate);
    parseLocalDate(params.endDate);
    if (params.endDate < params.startDate) {
      throw new DomainError('INVALID_DATE_RANGE', 'Pay period endDate must be >= startDate');
    }

    const job = await this.workCore.getJobOrThrow(params.jobId);
    if (job.bookId !== params.bookId) {
      throw new DomainError(
        'CROSS_BOOK_MISMATCH',
        'Pay period job does not belong to the specified book',
      );
    }

    // C05 (Phase 5.1 P0): fail clearly at creation when the rate version covering the
    // period start is MONTHLY/MIXED without monthlySalaryMinor, instead of letting the
    // hourly baseRateMinor be treated as a monthly salary at calculation time.
    const rateVersions = await this.workCore.listPayRateVersions(job.id);
    const covering = rateVersions
      .filter(
        (v) =>
          v.effectiveFrom <= params.startDate &&
          (v.effectiveTo === null || params.startDate <= v.effectiveTo),
      )
      .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    if (covering && (covering.wageMode === 'MONTHLY' || covering.wageMode === 'MIXED')) {
      requireMonthlySalaryMinor(covering);
    }

    const id = this.ids.next('pp');
    const now = this.clock.nowIso();

    // C01 (Phase 5.1 P0): reject overlapping pay periods for the same job — two
    // overlapping periods double-count salary/receivable/expected. Pay periods have
    // no CANCELLED status (OPEN/FINALIZED only), so every existing period counts,
    // including FINALIZED ones. Adjacent periods (end 12-31, next start 01-01) are
    // fine: dates are inclusive, overlap iff existing.start <= new.end AND
    // existing.end >= new.start. Check + insert run in one transaction.
    await this.driver.transaction(async (tx) => {
      const overlap = await tx.get<{ id: string; start_date: string; end_date: string }>(
        `SELECT id, start_date, end_date FROM pay_periods
         WHERE book_id = ? AND job_id = ? AND start_date <= ? AND end_date >= ?
         ORDER BY start_date ASC LIMIT 1`,
        [params.bookId, job.id, params.endDate, params.startDate],
      );
      if (overlap) {
        throw new DomainError(
          'INVALID_DATE_RANGE',
          `Pay period ${params.startDate}..${params.endDate} overlaps existing pay period ` +
            `"${overlap.id}" (${overlap.start_date}..${overlap.end_date}) for the same job; ` +
            'overlapping pay periods would double-count salary',
        );
      }
      await tx.run(
        `INSERT INTO pay_periods (
          id, book_id, job_id, period_kind, start_date, end_date, currency_code, status,
          note, created_at_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)`,
        [
          id,
          params.bookId,
          job.id,
          params.periodKind ?? job.defaultPayPeriodKind,
          params.startDate,
          params.endDate,
          job.currencyCode,
          params.note ?? null,
          now,
          now,
        ],
      );
    });

    return this.getPayPeriodOrThrow(id);
  }

  async getPayPeriodOrThrow(payPeriodId: string): Promise<PayPeriodRecord> {
    const row = await this.driver.get<PayPeriodRow>('SELECT * FROM pay_periods WHERE id = ?', [
      payPeriodId,
    ]);
    if (!row) {
      throw new DomainError('PAY_PERIOD_NOT_FOUND', `Pay period "${payPeriodId}" not found`);
    }
    return mapPeriod(row);
  }

  async listPayPeriods(bookId: string, jobId?: string): Promise<readonly PayPeriodRecord[]> {
    const rows = jobId
      ? await this.driver.all<PayPeriodRow>(
          'SELECT * FROM pay_periods WHERE book_id = ? AND job_id = ? ORDER BY start_date DESC',
          [bookId, jobId],
        )
      : await this.driver.all<PayPeriodRow>(
          'SELECT * FROM pay_periods WHERE book_id = ? ORDER BY start_date DESC',
          [bookId],
        );
    return rows.map(mapPeriod);
  }

  async addPeriodAdjustment(params: {
    readonly payPeriodId: string;
    readonly kind: PayAdjustmentKind;
    readonly amountMinor: MinorUnits;
    readonly label: string;
    readonly note?: string | null;
  }): Promise<PayrollAdjustmentInput> {
    const amount = assertPositiveMinor(params.amountMinor, 'adjustment.amountMinor');
    const label = params.label.trim();
    if (!label) {
      throw new DomainError('INVALID_INPUT', 'Adjustment label is required');
    }
    const period = await this.getPayPeriodOrThrow(params.payPeriodId);
    if (period.status === 'FINALIZED' && params.kind !== 'CORRECTION') {
      throw new DomainError(
        'PAY_PERIOD_ALREADY_FINALIZED',
        'Finalized pay period is immutable; add a CORRECTION entry or create a new adjustment period',
      );
    }

    const id = this.ids.next('padj');
    await this.driver.run(
      `INSERT INTO pay_period_adjustments (
        id, pay_period_id, book_id, job_id, kind, amount_minor, currency_code, label, note, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        period.id,
        period.bookId,
        period.jobId,
        params.kind,
        amount,
        period.currencyCode,
        label,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return { id, kind: params.kind, amountMinor: amount, label };
  }

  async calculatePayPeriodSummary(payPeriodId: string): Promise<PayPeriodSummary> {
    const periodRow = await this.driver.get<PayPeriodRow>(
      'SELECT * FROM pay_periods WHERE id = ?',
      [payPeriodId],
    );
    if (!periodRow) {
      throw new DomainError('PAY_PERIOD_NOT_FOUND', `Pay period "${payPeriodId}" not found`);
    }
    const period = mapPeriod(periodRow);

    const adjRows = await this.driver.all<{
      id: string;
      kind: PayAdjustmentKind;
      amount_minor: number;
      label: string;
    }>(
      'SELECT id, kind, amount_minor, label FROM pay_period_adjustments WHERE pay_period_id = ? ORDER BY created_at_utc ASC',
      [period.id],
    );
    const adjustments: PayrollAdjustmentInput[] = adjRows.map((a) => ({
      id: a.id,
      kind: a.kind,
      amountMinor: a.amount_minor,
      label: a.label,
    }));

    const allocatedRow = await this.driver.get<{ total: number | null }>(
      'SELECT COALESCE(SUM(allocated_minor), 0) AS total FROM pay_allocations WHERE pay_period_id = ?',
      [period.id],
    );
    const receivedMinor = allocatedRow?.total ?? 0;

    const receiptRows = await this.driver.all<PayReceiptRow>(
      `SELECT r.* FROM pay_receipts r
       INNER JOIN pay_allocations a ON a.receipt_id = r.id
       WHERE a.pay_period_id = ?
       ORDER BY r.local_date ASC, r.created_at_utc ASC`,
      [period.id],
    );
    const receipts = receiptRows.map(mapReceipt);

    // If period is FINALIZED, use its frozen rule snapshot so future rate changes NEVER alter it (T30)!
    if (period.status === 'FINALIZED' && periodRow.finalized_rule_snapshot_json) {
      const frozen = JSON.parse(periodRow.finalized_rule_snapshot_json) as {
        expected: PayrollPeriodCalculation['expected'];
        earned: PayrollPeriodCalculation['earned'];
        overtimeEntriesSnapshot?: readonly OvertimeEntryRecord[];
      };
      const payableNetMinor = period.finalizedNetMinor ?? frozen.earned.netMinor;
      return {
        period,
        calculation: {
          expected: frozen.expected,
          earned: frozen.earned,
          payableNetMinor,
          receivedMinor,
          outstandingMinor: Math.max(0, payableNetMinor - receivedMinor),
          overpaymentCreditMinor: Math.max(0, receivedMinor - payableNetMinor),
        },
        receipts,
        adjustments,
        overtimeEntries: frozen.overtimeEntriesSnapshot ?? [],
      };
    }

    const rateVersions = await this.workCore.listPayRateVersions(period.jobId);
    const shifts = await this.workCore.listShiftsInRange({
      bookId: period.bookId,
      jobId: period.jobId,
      startDate: period.startDate,
      endDate: period.endDate,
    });
    const overtimeEntries = await this.workCore.listOvertimeEntriesInRange({
      bookId: period.bookId,
      jobId: period.jobId,
      startDate: period.startDate,
      endDate: period.endDate,
    });
    const leaveTypes = await this.workCore.listLeaveTypes(period.jobId);
    const leaveTypeMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));
    const leaveEvents = await this.workCore.listLeaveEventsInRange(
      period.jobId,
      period.startDate,
      period.endDate,
    );

    const primaryPolicy = rateVersions[rateVersions.length - 1]?.policy;
    const nightStartMin = primaryPolicy?.nightStartMin ?? 1320;
    const nightEndMin = primaryPolicy?.nightEndMin ?? 360;

    const shiftInputs: PayrollShiftInput[] = shifts.map((s) => ({
      id: s.id,
      localDate: s.localDate,
      status: s.status,
      plannedPaidMin: s.plannedDurationMin - s.plannedUnpaidBreakMin,
      actualPaidMin:
        s.status === 'COMPLETED' && s.actualDurationMin !== null
          ? s.actualDurationMin - (s.actualUnpaidBreakMin ?? 0)
          : null,
      nightMin: this.workCore.computeNightMinutesForShift(s, nightStartMin, nightEndMin),
      isHoliday: s.isHoliday,
      dayClassification: s.dayClassification ?? (s.isHoliday ? 'HOLIDAY' : 'REGULAR'),
    }));

    const overtimeInputs: PayrollOvertimeEntryInput[] = overtimeEntries.map((oe) => ({
      id: oe.id,
      shiftId: oe.shiftId,
      localDate: oe.localDate,
      startMinuteOfDay: oe.startMinuteOfDay,
      endMinuteOfDay: oe.endMinuteOfDay,
      durationMin: oe.durationMin,
      status: oe.status,
      rateMode: oe.rateMode,
      multiplierBps: oe.multiplierBps,
      fixedHourlyRateMinor: oe.fixedHourlyRateMinor,
      fixedAmountMinor: oe.fixedAmountMinor,
      isOverride: oe.isOverride,
      appliesOnHoliday: oe.appliesOnHoliday,
      note: oe.note,
    }));

    const leaveInputs: PayrollLeaveInput[] = leaveEvents
      .map((ev) => {
        const lt = leaveTypeMap.get(ev.leaveTypeId);
        if (!lt) return null;
        return {
          id: ev.id,
          localDate: ev.localDate,
          minutes: ev.minutes,
          status: ev.status,
          isPaid: lt.isPaid,
          payFactorBps: lt.payFactorBps,
        };
      })
      .filter((x): x is PayrollLeaveInput => x !== null);

    const calculation = calculatePayrollPeriod({
      rateVersions,
      periodStartDate: period.startDate,
      shifts: shiftInputs,
      overtimeEntries: overtimeInputs,
      leaves: leaveInputs,
      adjustments,
      finalizedNetMinor: period.finalizedNetMinor,
      receivedMinor,
    });

    return { period, calculation, receipts, adjustments, overtimeEntries };
  }

  /**
   * Freezes a pay period's earned receivable amount & rule snapshot (T30).
   * Does NOT post any cash ledger entry (T32, T33).
   */
  async finalizePayPeriod(params: {
    readonly payPeriodId: string;
    readonly approvedNetMinorOverride?: MinorUnits;
    readonly note?: string | null;
  }): Promise<PayPeriodSummary> {
    const summary = await this.calculatePayPeriodSummary(params.payPeriodId);
    if (summary.period.status === 'FINALIZED') {
      throw new DomainError('PAY_PERIOD_ALREADY_FINALIZED', 'Pay period is already finalized');
    }

    const rateVersionsSnapshot = await this.workCore.listPayRateVersions(summary.period.jobId);
    const finalizedNetMinor =
      params.approvedNetMinorOverride !== undefined
        ? params.approvedNetMinorOverride
        : summary.calculation.earned.netMinor;
    const now = this.clock.nowIso();
    const snapshotJson = JSON.stringify({
      expected: summary.calculation.expected,
      earned: summary.calculation.earned,
      rateVersionsSnapshot,
      overtimeEntriesSnapshot: summary.overtimeEntries ?? [],
    });

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `UPDATE pay_periods
         SET status = 'FINALIZED',
             expected_gross_minor = ?,
             earned_gross_minor = ?,
             allowances_minor = ?,
             bonuses_minor = ?,
             deductions_minor = ?,
             earned_net_minor = ?,
             finalized_net_minor = ?,
             finalized_at_utc = ?,
             finalized_rule_snapshot_json = ?,
             note = COALESCE(?, note),
             updated_at_utc = ?
         WHERE id = ?`,
        [
          summary.calculation.expected.grossMinor,
          summary.calculation.earned.grossMinor,
          summary.calculation.earned.ruleAllowancesMinor +
            summary.calculation.earned.manualAllowancesMinor,
          summary.calculation.earned.bonusesMinor,
          summary.calculation.earned.deductionsMinor,
          summary.calculation.earned.netMinor,
          finalizedNetMinor,
          now,
          snapshotJson,
          params.note ?? null,
          now,
          summary.period.id,
        ],
      );

      // Persist earned comp-off minutes idempotently per shift when Schema v8 tables exist
      const hasCompOff = await tx.get<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'comp_off_ledger'",
      );
      if (hasCompOff) {
        for (const sb of summary.calculation.earned.shifts) {
          if (sb.compOffEarnedMinutes <= 0) continue;
          const existingComp = await tx.get<{ id: string }>(
            'SELECT id FROM comp_off_ledger WHERE shift_id = ? AND delta_min > 0',
            [sb.shiftId],
          );
          if (!existingComp) {
            await tx.run(
              `INSERT INTO comp_off_ledger (id, book_id, job_id, shift_id, leave_event_id, local_date, delta_min, reason, created_at_utc)
               VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
              [
                this.ids.next('col'),
                summary.period.bookId,
                summary.period.jobId,
                sb.shiftId,
                sb.localDate,
                sb.compOffEarnedMinutes,
                `Comp-off earned (${sb.appliedDayClassification})`,
                now,
              ],
            );
            await tx.run(
              'UPDATE shifts SET comp_off_earned_min = ?, updated_at_utc = ? WHERE id = ?',
              [sb.compOffEarnedMinutes, now, sb.shiftId],
            );
          }
        }
      }

      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, after_json, created_at_utc)
         VALUES (?, ?, 'pay_period', ?, 'FINALIZE', ?, ?)`,
        [
          this.ids.next('aud'),
          summary.period.bookId,
          summary.period.id,
          JSON.stringify({ finalizedNetMinor, earnedNetMinor: summary.calculation.earned.netMinor }),
          now,
        ],
      );
    });

    return this.calculatePayPeriodSummary(summary.period.id);
  }

  /**
   * Records an actual cash pay receipt (salary, advance, partial, or bonus) linked 1-to-1
   * to a single balanced `PAY_RECEIPT` journal entry in the Finance ledger (X02, T33, T34, T50).
   *
   * Idempotency guarantee (T34):
   * - Re-submitting with the same `idempotencyKey` (double tap, retry, or app restart) returns
   *   the existing receipt and existing `transactionId` without creating a second journal entry!
   * - All inserts (`financial_transactions`, `journal_entries`, `journal_postings`, `pay_receipts`,
   *   `pay_allocations`) execute in ONE atomic SQLite transaction.
   */
  async recordPayReceipt(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly depositAccountId: string;
    readonly receiptKind: Exclude<PayReceiptKind, 'REFUND_OVERPAYMENT'>;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly idempotencyKey: string;
    readonly allocations?: readonly { readonly payPeriodId: string; readonly allocatedMinor: MinorUnits }[];
    readonly note?: string | null;
  }): Promise<{ readonly receipt: PayReceiptRecord; readonly deduplicated: boolean }> {
    const amount = assertPositiveMinor(params.amountMinor, 'recordPayReceipt.amountMinor');
    parseLocalDate(params.localDate);
    const idempotencyKey = params.idempotencyKey.trim();
    if (!idempotencyKey) {
      throw new DomainError('INVALID_INPUT', 'idempotencyKey is required for pay receipts (T34)');
    }

    // 1. Idempotency check BEFORE touching the ledger (T34)
    const existing = await this.driver.get<PayReceiptRow>(
      'SELECT * FROM pay_receipts WHERE book_id = ? AND idempotency_key = ?',
      [params.bookId, idempotencyKey],
    );
    if (existing) {
      return { receipt: mapReceipt(existing), deduplicated: true };
    }

    const job = await this.workCore.getJobOrThrow(params.jobId);
    if (job.bookId !== params.bookId) {
      throw new DomainError(
        'CROSS_BOOK_MISMATCH',
        'Pay receipt job does not belong to the specified book',
      );
    }
    const allocations = params.allocations ?? [];
    if (allocations.length > 0) {
      let allocSum = 0;
      for (const al of allocations) {
        const val = assertPositiveMinor(al.allocatedMinor, 'allocatedMinor');
        const period = await this.getPayPeriodOrThrow(al.payPeriodId);
        if (period.bookId !== params.bookId) {
          throw new DomainError(
            'CROSS_BOOK_MISMATCH',
            'Pay allocation period must belong to the same book',
          );
        }
        if (period.jobId !== job.id) {
          throw new DomainError(
            'PAY_ALLOCATION_MISMATCH',
            'Pay allocation period must belong to the same job',
          );
        }
        allocSum += val;
      }
      if (allocSum > amount) {
        throw new DomainError(
          'PAY_ALLOCATION_MISMATCH',
          `Total allocations (${allocSum}) cannot exceed receipt amount (${amount})`,
        );
      }
    }

    const incomeControlId = await this.ledger.getOrCreateSystemAccountId(
      params.bookId,
      'INCOME_CONTROL',
      job.currencyCode,
    );

    const receiptId = this.ids.next('prc');
    const now = this.clock.nowIso();

    await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'PAY_RECEIPT',
      source: 'PAYROLL',
      externalKey: idempotencyKey,
      localDate: params.localDate,
      primaryCurrency: job.currencyCode,
      totalAmountMinor: amount,
      note: params.note ?? `${params.receiptKind}: ${job.titleEn}`,
      postings: [
        {
          accountId: params.depositAccountId,
          currencyCode: job.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          memo: `${params.receiptKind} (${job.titleEn})`,
        },
        {
          accountId: incomeControlId,
          currencyCode: job.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          memo: `${params.receiptKind} (${job.titleEn})`,
        },
      ],
      afterInsertInTx: async (tx, posted) => {
        await tx.run(
          `INSERT INTO pay_receipts (
            id, book_id, job_id, receipt_kind, idempotency_key, transaction_id,
            account_id, amount_minor, currency_code, local_date, note, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            receiptId,
            params.bookId,
            job.id,
            params.receiptKind,
            idempotencyKey,
            posted.transactionId,
            params.depositAccountId,
            amount,
            job.currencyCode,
            params.localDate,
            params.note ?? null,
            now,
          ],
        );

        for (const al of allocations) {
          await tx.run(
            `INSERT INTO pay_allocations (id, receipt_id, pay_period_id, allocated_minor, created_at_utc)
             VALUES (?, ?, ?, ?, ?)`,
            [this.ids.next('pal'), receiptId, al.payPeriodId, al.allocatedMinor, now],
          );
        }
      },
    });

    const row = await this.driver.get<PayReceiptRow>('SELECT * FROM pay_receipts WHERE id = ?', [
      receiptId,
    ]);
    return { receipt: mapReceipt(row!), deduplicated: false };
  }

  /**
   * Computes an aggregated cross-job Work KPI snapshot across all active jobs for a month,
   * strictly separating Expected, Earned, Received Cash, and Outstanding.
   */
  async getWorkKpiOverview(
    bookId: string,
    startDate: string,
    endDate: string,
  ): Promise<{
    readonly expectedNetMinor: number;
    readonly earnedNetMinor: number;
    readonly receivedMinor: number;
    readonly outstandingMinor: number;
    readonly overpaymentCreditMinor: number;
    readonly completedPaidMinutes: number;
    readonly uniqueWorkedMinutes: number;
  }> {
    const periods = await this.listPayPeriods(bookId);
    const matching = periods.filter((p) => p.endDate >= startDate && p.startDate <= endDate);

    let expectedNetMinor = 0;
    let earnedNetMinor = 0;
    let receivedMinor = 0;
    let outstandingMinor = 0;
    let overpaymentCreditMinor = 0;
    let completedPaidMinutes = 0;

    for (const p of matching) {
      const s = await this.calculatePayPeriodSummary(p.id);
      expectedNetMinor += s.calculation.expected.netMinor;
      earnedNetMinor += s.calculation.payableNetMinor;
      receivedMinor += s.calculation.receivedMinor;
      outstandingMinor += s.calculation.outstandingMinor;
      overpaymentCreditMinor += s.calculation.overpaymentCreditMinor;
      completedPaidMinutes += s.calculation.earned.totalPaidMinutes;
    }

    const uniqueWorkedMinutes = await this.workCore.getUniqueWorkedMinutes(
      bookId,
      startDate,
      endDate,
    );

    return {
      expectedNetMinor,
      earnedNetMinor,
      receivedMinor,
      outstandingMinor,
      overpaymentCreditMinor,
      completedPaidMinutes,
      uniqueWorkedMinutes,
    };
  }
}
