import type { Clock } from '../core/domain/clock';
import { DomainError } from '../core/domain/errors';
import type { IdGenerator } from '../core/domain/ids';
import type { SqlDriver } from '../core/ports/storage';
import { assertPositiveMinor, subtractMinor, type MinorUnits } from '../domain/money/money';

export type BudgetPeriodKind = 'MONTHLY' | 'WEEKLY' | 'CUSTOM';

export interface BudgetRecord {
  readonly id: string;
  readonly bookId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly periodKind: BudgetPeriodKind;
  readonly currencyCode: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly limitMinor: MinorUnits;
  readonly categoryId: string | null;
  readonly alertThresholdPct: number;
}

export interface BudgetStatus {
  readonly budget: BudgetRecord;
  readonly spentMinor: MinorUnits;
  readonly remainingMinor: MinorUnits;
  readonly percentUsed: number;
  readonly isAlertTriggered: boolean;
  readonly isOverBudget: boolean;
}

/**
 * Budgets service (F12 / T57).
 *
 * Computes spent strictly from `EXPENSE_CONTROL` postings in `[startDate, endDate]`:
 * - Includes EXPENSE and naturally subtracts linked REFUNDS and REVERSALS.
 * - Excludes transfers, opening balances, debt/IOU lending & repayments, and reconciliation adjustments.
 */
export class BudgetService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createBudget(params: {
    readonly bookId: string;
    readonly nameEn: string;
    readonly nameAr: string;
    readonly periodKind: BudgetPeriodKind;
    readonly currencyCode: string;
    readonly startDate: string;
    readonly endDate: string;
    readonly limitMinor: MinorUnits;
    readonly categoryId?: string | null;
    readonly alertThresholdPct?: number;
  }): Promise<BudgetRecord> {
    const limit = assertPositiveMinor(params.limitMinor, 'budget.limitMinor');
    if (params.endDate < params.startDate) {
      throw new DomainError('INVALID_DATE_RANGE', 'Budget endDate cannot precede startDate');
    }
    const alertPct = params.alertThresholdPct ?? 80;
    if (!Number.isInteger(alertPct) || alertPct < 1 || alertPct > 100) {
      throw new DomainError('INVALID_INPUT', 'alertThresholdPct must be an integer between 1 and 100');
    }
    const id = this.ids.next('bud');
    await this.driver.run(
      `INSERT INTO budgets (
        id, book_id, name_en, name_ar, period_kind, currency_code,
        start_date, end_date, limit_minor, category_id, alert_threshold_pct, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        params.nameEn.trim(),
        params.nameAr.trim(),
        params.periodKind,
        params.currencyCode,
        params.startDate,
        params.endDate,
        limit,
        params.categoryId ?? null,
        alertPct,
        this.clock.nowIso(),
      ],
    );
    return {
      id,
      bookId: params.bookId,
      nameEn: params.nameEn.trim(),
      nameAr: params.nameAr.trim(),
      periodKind: params.periodKind,
      currencyCode: params.currencyCode,
      startDate: params.startDate,
      endDate: params.endDate,
      limitMinor: limit,
      categoryId: params.categoryId ?? null,
      alertThresholdPct: alertPct,
    };
  }

  async getBudgetStatus(bookId: string, budgetId: string): Promise<BudgetStatus> {
    const row = await this.driver.get<{
      id: string;
      book_id: string;
      name_en: string;
      name_ar: string;
      period_kind: BudgetPeriodKind;
      currency_code: string;
      start_date: string;
      end_date: string;
      limit_minor: number;
      category_id: string | null;
      alert_threshold_pct: number;
    }>(
      `SELECT id, book_id, name_en, name_ar, period_kind, currency_code,
              start_date, end_date, limit_minor, category_id, alert_threshold_pct
       FROM budgets
       WHERE id = ? AND book_id = ?`,
      [budgetId, bookId],
    );
    if (!row) throw new DomainError('BUDGET_NOT_FOUND', `Budget not found: ${budgetId}`);
    return this.computeStatus({
      id: row.id,
      bookId: row.book_id,
      nameEn: row.name_en,
      nameAr: row.name_ar,
      periodKind: row.period_kind,
      currencyCode: row.currency_code,
      startDate: row.start_date,
      endDate: row.end_date,
      limitMinor: row.limit_minor,
      categoryId: row.category_id,
      alertThresholdPct: row.alert_threshold_pct,
    });
  }

  async listBudgetStatuses(bookId: string): Promise<readonly BudgetStatus[]> {
    const rows = await this.driver.all<{
      id: string;
      book_id: string;
      name_en: string;
      name_ar: string;
      period_kind: BudgetPeriodKind;
      currency_code: string;
      start_date: string;
      end_date: string;
      limit_minor: number;
      category_id: string | null;
      alert_threshold_pct: number;
    }>(
      `SELECT id, book_id, name_en, name_ar, period_kind, currency_code,
              start_date, end_date, limit_minor, category_id, alert_threshold_pct
       FROM budgets
       WHERE book_id = ? AND archived_at_utc IS NULL
       ORDER BY start_date DESC, name_en ASC`,
      [bookId],
    );
    const out: BudgetStatus[] = [];
    for (const r of rows) {
      out.push(
        await this.computeStatus({
          id: r.id,
          bookId: r.book_id,
          nameEn: r.name_en,
          nameAr: r.name_ar,
          periodKind: r.period_kind,
          currencyCode: r.currency_code,
          startDate: r.start_date,
          endDate: r.end_date,
          limitMinor: r.limit_minor,
          categoryId: r.category_id,
          alertThresholdPct: r.alert_threshold_pct,
        }),
      );
    }
    return out;
  }

  private async computeStatus(budget: BudgetRecord): Promise<BudgetStatus> {
    const spentRow = budget.categoryId
      ? await this.driver.get<{ total: number }>(
          `SELECT COALESCE(SUM(jp.book_amount_minor), 0) AS total
           FROM journal_postings jp
           JOIN journal_entries je ON je.id = jp.entry_id
           JOIN accounts a ON a.id = jp.account_id
           WHERE je.book_id = ?
             AND a.system_role = 'EXPENSE_CONTROL'
             AND jp.category_id IN (SELECT id FROM categories WHERE id = ? OR parent_id = ?)
             AND je.entry_date >= ? AND je.entry_date <= ?`,
          [budget.bookId, budget.categoryId, budget.categoryId, budget.startDate, budget.endDate],
        )
      : await this.driver.get<{ total: number }>(
          `SELECT COALESCE(SUM(jp.book_amount_minor), 0) AS total
           FROM journal_postings jp
           JOIN journal_entries je ON je.id = jp.entry_id
           JOIN accounts a ON a.id = jp.account_id
           WHERE je.book_id = ?
             AND a.system_role = 'EXPENSE_CONTROL'
             AND je.entry_date >= ? AND je.entry_date <= ?`,
          [budget.bookId, budget.startDate, budget.endDate],
        );

    const spentMinor = Math.max(0, spentRow?.total ?? 0);
    const remainingMinor = subtractMinor(budget.limitMinor, spentMinor);
    const percentUsed = Math.round((spentMinor / budget.limitMinor) * 100);
    return {
      budget,
      spentMinor,
      remainingMinor,
      percentUsed,
      isAlertTriggered: percentUsed >= budget.alertThresholdPct,
      isOverBudget: spentMinor > budget.limitMinor,
    };
  }
}
