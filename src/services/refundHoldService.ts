import type { Clock } from '../core/domain/clock';
import { DomainError } from '../core/domain/errors';
import type { IdGenerator } from '../core/domain/ids';
import type { SqlDriver } from '../core/ports/storage';
import {
  addMinor,
  assertPositiveMinor,
  negateMinor,
  subtractMinor,
  type MinorUnits,
} from '../domain/money/money';
import type { LedgerService, PostedTransactionResult } from './ledgerService';

export interface HoldRecord {
  readonly id: string;
  readonly bookId: string;
  readonly accountId: string;
  readonly currencyCode: string;
  readonly amountMinor: MinorUnits;
  readonly status: 'PENDING' | 'RELEASED' | 'CAPTURED';
  readonly capturedTransactionId: string | null;
  readonly note: string | null;
  readonly placedAtUtc: string;
  readonly resolvedAtUtc: string | null;
}

/**
 * Refunds and Pending Holds service (F09 / T09–T10).
 *
 * - Refunds link strictly to an original POSTED EXPENSE (`refund_of_id`) and credit
 *   `EXPENSE_CONTROL` so net expense decreases cleanly without fabricating income.
 *   Duplicate or over-limit refunds (`priorRefunded + amount > originalExpense`) are refused.
 * - Pending holds reduce an account's `availableBalanceMinor` WITHOUT touching `journal_postings`
 *   so `postedBalanceMinor` stays completely unchanged until captured or released.
 */
export class RefundHoldService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  /** T09: Post a refund linked to an original EXPENSE transaction. */
  async postRefund(params: {
    readonly bookId: string;
    readonly originalTransactionId: string;
    readonly refundToAccountId: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly note?: string | null;
    readonly externalKey?: string | null;
  }): Promise<PostedTransactionResult> {
    const amount = assertPositiveMinor(params.amountMinor, 'postRefund.amountMinor');

    const orig = await this.driver.get<{
      id: string;
      kind: string;
      status: string;
      primary_currency: string;
      total_amount_minor: number;
    }>(
      `SELECT id, kind, status, primary_currency, total_amount_minor
       FROM financial_transactions
       WHERE id = ? AND book_id = ?`,
      [params.originalTransactionId, params.bookId],
    );
    if (!orig) {
      throw new DomainError(
        'TRANSACTION_NOT_FOUND',
        `Original transaction not found: ${params.originalTransactionId}`,
      );
    }
    if (orig.kind !== 'EXPENSE') {
      throw new DomainError(
        'REFUND_TARGET_NOT_EXPENSE',
        `Refunds can only target EXPENSE transactions (got ${orig.kind})`,
      );
    }
    if (orig.status !== 'POSTED') {
      throw new DomainError(
        'REFUND_TARGET_NOT_POSTED',
        `Cannot refund a transaction in status ${orig.status}`,
      );
    }

    // Sum EXPENSE_CONTROL debit of the original transaction (handles shared bills accurately).
    const origExpRow = await this.driver.get<{
      exp_total: number;
      category_id: string | null;
    }>(
      `SELECT COALESCE(SUM(jp.native_amount_minor), 0) AS exp_total,
              MIN(jp.category_id) AS category_id
       FROM journal_entries je
       JOIN journal_postings jp ON jp.entry_id = je.id
       JOIN accounts a ON a.id = jp.account_id
       WHERE je.transaction_id = ? AND a.system_role = 'EXPENSE_CONTROL'`,
      [orig.id],
    );
    const refundableCap = origExpRow?.exp_total ?? orig.total_amount_minor;

    const priorRow = await this.driver.get<{ refunded: number }>(
      `SELECT COALESCE(SUM(total_amount_minor), 0) AS refunded
       FROM financial_transactions
       WHERE book_id = ? AND refund_of_id = ? AND status = 'POSTED'`,
      [params.bookId, orig.id],
    );
    const alreadyRefunded = priorRow?.refunded ?? 0;

    if (addMinor(alreadyRefunded, amount) > refundableCap) {
      throw new DomainError(
        'REFUND_EXCEEDS_ORIGINAL',
        `Refund ${amount} exceeds remaining refundable amount ${subtractMinor(refundableCap, alreadyRefunded)}`,
      );
    }

    const expenseControlId = await this.ledger.getOrCreateSystemAccountId(
      params.bookId,
      'EXPENSE_CONTROL',
      orig.primary_currency,
    );

    return this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'REFUND',
      localDate: params.localDate,
      primaryCurrency: orig.primary_currency,
      totalAmountMinor: amount,
      refundOfId: orig.id,
      note: params.note ?? `Refund for ${orig.id}`,
      externalKey: params.externalKey ?? null,
      postings: [
        {
          accountId: params.refundToAccountId,
          currencyCode: orig.primary_currency,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          memo: 'Refund credited to account',
        },
        {
          accountId: expenseControlId,
          currencyCode: orig.primary_currency,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          categoryId: origExpRow?.category_id ?? null,
          memo: 'Reduces original expense',
        },
      ],
    });
  }

  /** T10: Place a pending hold (does NOT alter posted balance). */
  async placeHold(params: {
    readonly bookId: string;
    readonly accountId: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly note?: string | null;
  }): Promise<HoldRecord> {
    const amount = assertPositiveMinor(params.amountMinor, 'placeHold.amountMinor');
    const acct = await this.driver.get<{ id: string; archived_at_utc: string | null }>(
      'SELECT id, archived_at_utc FROM accounts WHERE id = ? AND book_id = ?',
      [params.accountId, params.bookId],
    );
    if (!acct) {
      throw new DomainError('ACCOUNT_NOT_FOUND', `Account not found: ${params.accountId}`);
    }
    if (acct.archived_at_utc !== null) {
      throw new DomainError('ACCOUNT_ARCHIVED', 'Cannot place hold on archived account');
    }

    const id = this.ids.next('hold');
    const now = this.clock.nowIso();
    await this.driver.run(
      `INSERT INTO holds (id, book_id, account_id, currency_code, amount_minor, status, note, placed_at_utc)
       VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      [id, params.bookId, params.accountId, params.currencyCode, amount, params.note ?? null, now],
    );

    return {
      id,
      bookId: params.bookId,
      accountId: params.accountId,
      currencyCode: params.currencyCode,
      amountMinor: amount,
      status: 'PENDING',
      capturedTransactionId: null,
      note: params.note ?? null,
      placedAtUtc: now,
      resolvedAtUtc: null,
    };
  }

  /** T10: Release a pending hold without posting any expense; restores available balance. */
  async releaseHold(bookId: string, holdId: string): Promise<void> {
    const row = await this.driver.get<{ status: string }>(
      'SELECT status FROM holds WHERE id = ? AND book_id = ?',
      [holdId, bookId],
    );
    if (!row) throw new DomainError('HOLD_NOT_FOUND', `Hold not found: ${holdId}`);
    if (row.status !== 'PENDING') {
      throw new DomainError('HOLD_ALREADY_RESOLVED', `Hold ${holdId} is already ${row.status}`);
    }
    await this.driver.run(
      "UPDATE holds SET status = 'RELEASED', resolved_at_utc = ? WHERE id = ? AND book_id = ?",
      [this.clock.nowIso(), holdId, bookId],
    );
  }

  /** Capture a pending hold as an actual posted EXPENSE. */
  async captureHold(params: {
    readonly bookId: string;
    readonly holdId: string;
    readonly localDate: string;
    readonly categoryId?: string | null;
    readonly note?: string | null;
  }): Promise<PostedTransactionResult> {
    const hold = await this.driver.get<{
      id: string;
      account_id: string;
      currency_code: string;
      amount_minor: number;
      status: string;
      note: string | null;
    }>(
      'SELECT id, account_id, currency_code, amount_minor, status, note FROM holds WHERE id = ? AND book_id = ?',
      [params.holdId, params.bookId],
    );
    if (!hold) throw new DomainError('HOLD_NOT_FOUND', `Hold not found: ${params.holdId}`);
    if (hold.status !== 'PENDING') {
      throw new DomainError('HOLD_ALREADY_RESOLVED', `Hold ${params.holdId} is already ${hold.status}`);
    }

    const posted = await this.ledger.postExpense({
      bookId: params.bookId,
      currencyCode: hold.currency_code,
      totalAmountMinor: hold.amount_minor,
      fundingSources: [{ accountId: hold.account_id, amountMinor: hold.amount_minor }],
      categoryId: params.categoryId ?? null,
      localDate: params.localDate,
      note: params.note ?? hold.note ?? 'Captured hold',
      externalKey: `hold_capture:${hold.id}`,
    });

    await this.driver.run(
      `UPDATE holds
       SET status = 'CAPTURED', captured_transaction_id = ?, resolved_at_utc = ?
       WHERE id = ? AND book_id = ?`,
      [posted.transactionId, this.clock.nowIso(), hold.id, params.bookId],
    );
    return posted;
  }

  async getPendingHoldsTotalMinor(bookId: string, accountId: string): Promise<MinorUnits> {
    const row = await this.driver.get<{ total: number }>(
      `SELECT COALESCE(SUM(amount_minor), 0) AS total
       FROM holds
       WHERE book_id = ? AND account_id = ? AND status = 'PENDING'`,
      [bookId, accountId],
    );
    return row?.total ?? 0;
  }

  /** Returns posted balance, pending holds, and available balance (posted - pending holds). */
  async getAccountPostedAndAvailableMinor(
    bookId: string,
    accountId: string,
  ): Promise<{
    readonly postedBalanceMinor: MinorUnits;
    readonly pendingHoldsMinor: MinorUnits;
    readonly availableBalanceMinor: MinorUnits;
  }> {
    const postedBalanceMinor = await this.ledger.getAccountNativeBalanceMinor(bookId, accountId);
    const pendingHoldsMinor = await this.getPendingHoldsTotalMinor(bookId, accountId);
    return {
      postedBalanceMinor,
      pendingHoldsMinor,
      availableBalanceMinor: subtractMinor(postedBalanceMinor, pendingHoldsMinor),
    };
  }

  async listActiveHolds(bookId: string): Promise<readonly HoldRecord[]> {
    const rows = await this.driver.all<{
      id: string;
      book_id: string;
      account_id: string;
      currency_code: string;
      amount_minor: number;
      status: HoldRecord['status'];
      captured_transaction_id: string | null;
      note: string | null;
      placed_at_utc: string;
      resolved_at_utc: string | null;
    }>(
      `SELECT id, book_id, account_id, currency_code, amount_minor, status,
              captured_transaction_id, note, placed_at_utc, resolved_at_utc
       FROM holds
       WHERE book_id = ? AND status = 'PENDING'
       ORDER BY placed_at_utc DESC`,
      [bookId],
    );
    return rows.map((r) => ({
      id: r.id,
      bookId: r.book_id,
      accountId: r.account_id,
      currencyCode: r.currency_code,
      amountMinor: r.amount_minor,
      status: r.status,
      capturedTransactionId: r.captured_transaction_id,
      note: r.note,
      placedAtUtc: r.placed_at_utc,
      resolvedAtUtc: r.resolved_at_utc,
    }));
  }
}
