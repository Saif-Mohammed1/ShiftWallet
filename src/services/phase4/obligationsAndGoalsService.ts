import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import { parseLocalDate } from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import {
  assertNonNegativeMinor,
  assertPositiveMinor,
  negateMinor,
  type MinorUnits,
} from '../../domain/money/money';
import type { PostingDraft } from '../../domain/ledger/types';
import type { LedgerService } from '../ledgerService';
import { advanceScheduleDate } from './scheduleService';

export interface InstallmentPlanStatus {
  readonly id: string;
  readonly bookId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly creditorName: string | null;
  readonly currencyCode: string;
  readonly principalMinor: number;
  readonly feeTotalMinor: number;
  readonly totalInstallments: number;
  readonly installmentMinor: number;
  readonly liabilityAccountId: string;
  readonly remainingLiabilityMinor: number;
  readonly paidCount: number;
  readonly status: 'ACTIVE' | 'PAID_OFF' | 'CANCELLED';
  readonly payments: readonly {
    readonly id: string;
    readonly installmentNumber: number;
    readonly dueDate: string;
    readonly principalMinor: number;
    readonly feeMinor: number;
    readonly status: 'PENDING' | 'PAID' | 'OVERDUE';
    readonly transactionId: string | null;
  }[];
}

export interface SavingsGoalStatus {
  readonly id: string;
  readonly bookId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly currencyCode: string;
  readonly targetMinor: number;
  readonly targetDate: string | null;
  readonly savingsAccountId: string;
  readonly savedMinor: number;
  readonly remainingMinor: number;
  readonly percentComplete: number;
  readonly status: 'ACTIVE' | 'ACHIEVED' | 'ARCHIVED';
}

/**
 * Installment Obligations & Savings Goals Service (Phase 4 Focus #4).
 *
 * Guarantees:
 * - Installment principal repayments reduce `LIABILITY` (ZERO consumer expense!); only
 *   explicit financing fees/interest post to `EXPENSE_CONTROL`.
 * - Savings goal contributions are balanced internal `TRANSFER`s from liquid cash into
 *   an `ALLOCATED_SAVINGS` account (ZERO consumer expense! Reduces Available Liquid while
 *   preserving Net Worth and keeping savings strictly separate from free cash!).
 */
export class ObligationsAndGoalsService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createInstallmentPlan(params: {
    readonly bookId: string;
    readonly nameEn: string;
    readonly nameAr?: string;
    readonly creditorName?: string | null;
    readonly currencyCode?: string;
    readonly principalMinor: MinorUnits;
    readonly feeTotalMinor?: MinorUnits;
    readonly totalInstallments: number;
    readonly startDate: string;
    readonly note?: string | null;
  }): Promise<InstallmentPlanStatus> {
    const nameEn = params.nameEn.trim();
    const nameAr = (params.nameAr ?? params.nameEn).trim();
    if (!nameEn) throw new DomainError('INVALID_INPUT', 'Installment plan name is required');
    parseLocalDate(params.startDate);
    const principalMinor = assertPositiveMinor(params.principalMinor, 'principalMinor');
    const feeTotalMinor = assertNonNegativeMinor(params.feeTotalMinor ?? 0, 'feeTotalMinor');
    if (
      !Number.isInteger(params.totalInstallments) ||
      params.totalInstallments < 1 ||
      params.totalInstallments > 240
    ) {
      throw new DomainError('INVALID_INPUT', 'totalInstallments must be in 1..240');
    }

    const currencyCode = params.currencyCode ?? 'EGP';
    const liabAcct = await this.ledger.createAccount({
      bookId: params.bookId,
      accountClass: 'LIABILITY',
      subType: 'LIABILITY',
      liquidityClass: 'LIABILITY',
      currencyCode,
      nameEn: `Installment: ${nameEn}`,
      nameAr: `قسط: ${nameAr}`,
      includeInNetWorth: true,
    });

    // Establish initial principal liability via OPENING equity (never consumer income/expense!)
    const openingEquity = await this.ledger.getOrCreateSystemAccountId(
      params.bookId,
      'OPENING_EQUITY',
      currencyCode,
    );
    await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'OPENING',
      localDate: params.startDate,
      primaryCurrency: currencyCode,
      totalAmountMinor: principalMinor,
      note: `Installment principal opening: ${nameEn}`,
      postings: [
        {
          accountId: openingEquity,
          currencyCode,
          nativeAmountMinor: principalMinor,
          bookAmountMinor: principalMinor,
          fxRateDecimal: '1',
        },
        {
          accountId: liabAcct.id,
          currencyCode,
          nativeAmountMinor: negateMinor(principalMinor),
          bookAmountMinor: negateMinor(principalMinor),
          fxRateDecimal: '1',
        },
      ],
    });

    const basePrincipalPerInst = Math.floor(principalMinor / params.totalInstallments);
    const remPrincipal = principalMinor - basePrincipalPerInst * params.totalInstallments;
    const baseFeePerInst = Math.floor(feeTotalMinor / params.totalInstallments);
    const remFee = feeTotalMinor - baseFeePerInst * params.totalInstallments;
    const installmentMinor = basePrincipalPerInst + baseFeePerInst;

    const planId = this.ids.next('ipl');
    const now = this.clock.nowIso();

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO installment_plans (
          id, book_id, name_en, name_ar, creditor_name, currency_code,
          principal_minor, fee_total_minor, total_installments, installment_minor,
          start_date, liability_account_id, status, note, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
        [
          planId,
          params.bookId,
          nameEn,
          nameAr,
          params.creditorName ?? null,
          currencyCode,
          principalMinor,
          feeTotalMinor,
          params.totalInstallments,
          Math.max(1, installmentMinor),
          params.startDate,
          liabAcct.id,
          params.note ?? null,
          now,
        ],
      );

      for (let i = 1; i <= params.totalInstallments; i += 1) {
        const dueDate = advanceScheduleDate(params.startDate, 'MONTHLY', 1, i - 1);
        const pAmt = basePrincipalPerInst + (i === params.totalInstallments ? remPrincipal : 0);
        const fAmt = baseFeePerInst + (i === params.totalInstallments ? remFee : 0);
        await tx.run(
          `INSERT INTO installment_payments (
            id, plan_id, book_id, installment_number, due_date, principal_minor, fee_minor,
            status, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
          [this.ids.next('ipm'), planId, params.bookId, i, dueDate, pAmt, fAmt, now],
        );
      }
    });

    return this.getInstallmentPlanStatus(planId);
  }

  async getInstallmentPlanStatus(planId: string): Promise<InstallmentPlanStatus> {
    const row = await this.driver.get<{
      id: string;
      book_id: string;
      name_en: string;
      name_ar: string;
      creditor_name: string | null;
      currency_code: string;
      principal_minor: number;
      fee_total_minor: number;
      total_installments: number;
      installment_minor: number;
      liability_account_id: string;
      status: 'ACTIVE' | 'PAID_OFF' | 'CANCELLED';
    }>('SELECT * FROM installment_plans WHERE id = ?', [planId]);
    if (!row) {
      throw new DomainError('INSTALLMENT_PLAN_NOT_FOUND', `Installment plan "${planId}" not found`);
    }

    const payRows = await this.driver.all<{
      id: string;
      installment_number: number;
      due_date: string;
      principal_minor: number;
      fee_minor: number;
      status: 'PENDING' | 'PAID' | 'OVERDUE';
      transaction_id: string | null;
    }>('SELECT * FROM installment_payments WHERE plan_id = ? ORDER BY installment_number ASC', [
      planId,
    ]);

    const remainingLiabilityMinor = await this.ledger.getAccountNativeBalanceMinor(
      row.book_id,
      row.liability_account_id,
    );

    return {
      id: row.id,
      bookId: row.book_id,
      nameEn: row.name_en,
      nameAr: row.name_ar,
      creditorName: row.creditor_name,
      currencyCode: row.currency_code,
      principalMinor: row.principal_minor,
      feeTotalMinor: row.fee_total_minor,
      totalInstallments: row.total_installments,
      installmentMinor: row.installment_minor,
      liabilityAccountId: row.liability_account_id,
      remainingLiabilityMinor,
      paidCount: payRows.filter((p) => p.status === 'PAID').length,
      status: row.status,
      payments: payRows.map((p) => ({
        id: p.id,
        installmentNumber: p.installment_number,
        dueDate: p.due_date,
        principalMinor: p.principal_minor,
        feeMinor: p.fee_minor,
        status: p.status,
        transactionId: p.transaction_id,
      })),
    };
  }

  async listInstallmentPlans(bookId: string): Promise<readonly InstallmentPlanStatus[]> {
    const rows = await this.driver.all<{ id: string }>(
      'SELECT id FROM installment_plans WHERE book_id = ? ORDER BY created_at_utc ASC',
      [bookId],
    );
    const out: InstallmentPlanStatus[] = [];
    for (const r of rows) out.push(await this.getInstallmentPlanStatus(r.id));
    return out;
  }

  async payInstallment(params: {
    readonly planId: string;
    readonly installmentNumber: number;
    readonly fundingAccountId: string;
    readonly localDate: string;
  }): Promise<InstallmentPlanStatus> {
    parseLocalDate(params.localDate);
    const plan = await this.getInstallmentPlanStatus(params.planId);
    const target = plan.payments.find((p) => p.installmentNumber === params.installmentNumber);
    if (!target) {
      throw new DomainError('INVALID_INPUT', `Installment #${params.installmentNumber} not found`);
    }
    if (target.status === 'PAID') {
      throw new DomainError('OCCURRENCE_ALREADY_SETTLED', 'Installment already paid');
    }

    const totalOutflow = target.principalMinor + target.feeMinor;
    const postings: PostingDraft[] = [
      {
        accountId: plan.liabilityAccountId,
        currencyCode: plan.currencyCode,
        nativeAmountMinor: target.principalMinor,
        bookAmountMinor: target.principalMinor,
        fxRateDecimal: '1',
        memo: `Installment principal #${target.installmentNumber}`,
      },
      {
        accountId: params.fundingAccountId,
        currencyCode: plan.currencyCode,
        nativeAmountMinor: negateMinor(totalOutflow),
        bookAmountMinor: negateMinor(totalOutflow),
        fxRateDecimal: '1',
        memo: `${plan.nameEn} #${target.installmentNumber}`,
      },
    ];

    if (target.feeMinor > 0) {
      const expControl = await this.ledger.getOrCreateSystemAccountId(
        plan.bookId,
        'EXPENSE_CONTROL',
        plan.currencyCode,
      );
      postings.push({
        accountId: expControl,
        currencyCode: plan.currencyCode,
        nativeAmountMinor: target.feeMinor,
        bookAmountMinor: target.feeMinor,
        fxRateDecimal: '1',
        memo: `Installment fee #${target.installmentNumber}`,
      });
    }

    const now = this.clock.nowIso();
    await this.ledger.postJournal({
      bookId: plan.bookId,
      kind: 'DEBT_EVENT',
      localDate: params.localDate,
      primaryCurrency: plan.currencyCode,
      totalAmountMinor: totalOutflow,
      externalKey: `inst:${plan.id}:${target.installmentNumber}`,
      note: `${plan.nameEn} #${target.installmentNumber}`,
      postings,
      afterInsertInTx: async (tx, posted) => {
        await tx.run(
          `UPDATE installment_payments SET status = 'PAID', transaction_id = ?, paid_at_utc = ? WHERE id = ?`,
          [posted.transactionId, now, target.id],
        );
        const remaining = await tx.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM installment_payments WHERE plan_id = ? AND status != 'PAID'`,
          [plan.id],
        );
        if ((remaining?.cnt ?? 0) === 0) {
          await tx.run(`UPDATE installment_plans SET status = 'PAID_OFF' WHERE id = ?`, [plan.id]);
        }
      },
    });

    return this.getInstallmentPlanStatus(plan.id);
  }

  async createSavingsGoal(params: {
    readonly bookId: string;
    readonly nameEn: string;
    readonly nameAr?: string;
    readonly currencyCode?: string;
    readonly targetMinor: MinorUnits;
    readonly targetDate?: string | null;
    readonly note?: string | null;
  }): Promise<SavingsGoalStatus> {
    const nameEn = params.nameEn.trim();
    const nameAr = (params.nameAr ?? params.nameEn).trim();
    if (!nameEn) throw new DomainError('INVALID_INPUT', 'Goal name is required');
    const targetMinor = assertPositiveMinor(params.targetMinor, 'goal.targetMinor');
    if (params.targetDate) parseLocalDate(params.targetDate);
    const currencyCode = params.currencyCode ?? 'EGP';

    const savingsAcct = await this.ledger.createAccount({
      bookId: params.bookId,
      accountClass: 'ASSET',
      subType: 'SAVINGS',
      liquidityClass: 'ALLOCATED_SAVINGS',
      currencyCode,
      nameEn: `Goal: ${nameEn}`,
      nameAr: `هدف: ${nameAr}`,
      includeInNetWorth: true,
    });

    const id = this.ids.next('gol');
    await this.driver.run(
      `INSERT INTO savings_goals (
        id, book_id, name_en, name_ar, currency_code, target_minor, target_date,
        savings_account_id, status, note, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      [
        id,
        params.bookId,
        nameEn,
        nameAr,
        currencyCode,
        targetMinor,
        params.targetDate ?? null,
        savingsAcct.id,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );

    return this.getSavingsGoalStatus(id);
  }

  async getSavingsGoalStatus(goalId: string): Promise<SavingsGoalStatus> {
    const row = await this.driver.get<{
      id: string;
      book_id: string;
      name_en: string;
      name_ar: string;
      currency_code: string;
      target_minor: number;
      target_date: string | null;
      savings_account_id: string;
      status: 'ACTIVE' | 'ACHIEVED' | 'ARCHIVED';
    }>('SELECT * FROM savings_goals WHERE id = ?', [goalId]);
    if (!row) throw new DomainError('GOAL_NOT_FOUND', `Savings goal "${goalId}" not found`);

    const savedMinor = await this.ledger.getAccountNativeBalanceMinor(
      row.book_id,
      row.savings_account_id,
    );
    const remainingMinor = Math.max(0, row.target_minor - savedMinor);
    const percentComplete = Math.min(100, Math.round((savedMinor / row.target_minor) * 100));

    return {
      id: row.id,
      bookId: row.book_id,
      nameEn: row.name_en,
      nameAr: row.name_ar,
      currencyCode: row.currency_code,
      targetMinor: row.target_minor,
      targetDate: row.target_date,
      savingsAccountId: row.savings_account_id,
      savedMinor,
      remainingMinor,
      percentComplete,
      status: row.status,
    };
  }

  async listSavingsGoals(bookId: string): Promise<readonly SavingsGoalStatus[]> {
    const rows = await this.driver.all<{ id: string }>(
      `SELECT id FROM savings_goals WHERE book_id = ? AND status != 'ARCHIVED' ORDER BY created_at_utc ASC`,
      [bookId],
    );
    const out: SavingsGoalStatus[] = [];
    for (const r of rows) out.push(await this.getSavingsGoalStatus(r.id));
    return out;
  }

  /**
   * Contributes cash into a savings goal as an internal TRANSFER (ZERO consumer expense!).
   * Decreases Available Liquid and increases Allocated Savings atomically.
   */
  async contributeToGoal(params: {
    readonly goalId: string;
    readonly fundingAccountId: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly note?: string | null;
  }): Promise<SavingsGoalStatus> {
    parseLocalDate(params.localDate);
    const amount = assertPositiveMinor(params.amountMinor, 'goal.amountMinor');
    const goal = await this.getSavingsGoalStatus(params.goalId);
    const now = this.clock.nowIso();

    await this.ledger.postJournal({
      bookId: goal.bookId,
      kind: 'TRANSFER',
      localDate: params.localDate,
      primaryCurrency: goal.currencyCode,
      totalAmountMinor: amount,
      note: params.note ?? `Savings goal: ${goal.nameEn}`,
      postings: [
        {
          accountId: goal.savingsAccountId,
          currencyCode: goal.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          memo: `Contribution to ${goal.nameEn}`,
        },
        {
          accountId: params.fundingAccountId,
          currencyCode: goal.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          memo: `Contribution to ${goal.nameEn}`,
        },
      ],
      afterInsertInTx: async (tx, posted) => {
        await tx.run(
          `INSERT INTO goal_contributions (id, goal_id, book_id, amount_minor, transaction_id, local_date, note, created_at_utc)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            this.ids.next('gct'),
            goal.id,
            goal.bookId,
            amount,
            posted.transactionId,
            params.localDate,
            params.note ?? null,
            now,
          ],
        );
        if (goal.savedMinor + amount >= goal.targetMinor) {
          await tx.run(`UPDATE savings_goals SET status = 'ACHIEVED' WHERE id = ?`, [goal.id]);
        }
      },
    });

    return this.getSavingsGoalStatus(goal.id);
  }
}
