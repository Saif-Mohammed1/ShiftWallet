import type { Clock } from '../core/domain/clock';
import { DomainError } from '../core/domain/errors';
import type { IdGenerator } from '../core/domain/ids';
import type { SqlDriver } from '../core/ports/storage';
import {
  assertSafeMinor,
  negateMinor,
  subtractMinor,
  type MinorUnits,
} from '../domain/money/money';
import type { LedgerService, PostedTransactionResult } from './ledgerService';

export interface ReconciliationSessionRecord {
  readonly id: string;
  readonly bookId: string;
  readonly accountId: string;
  readonly asOfDate: string;
  readonly ledgerBalanceMinor: MinorUnits;
  readonly actualBalanceMinor: MinorUnits;
  readonly differenceMinor: MinorUnits;
  readonly status: 'OPEN' | 'INVESTIGATING' | 'RECONCILED' | 'CANCELLED';
  readonly adjustmentTransactionId: string | null;
  readonly note: string | null;
}

/**
 * Account Reconciliation service (F07 / T14).
 *
 * - Compares actual counted balance vs derived ledger posted balance.
 * - Keeps discrepancies in `INVESTIGATING` first so the user inspects before posting.
 * - Posts confirmed adjustments against `ADJUSTMENT_EQUITY` (NEVER ordinary income or expense).
 */
export class ReconciliationService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async startSession(params: {
    readonly bookId: string;
    readonly accountId: string;
    readonly actualBalanceMinor: MinorUnits;
    readonly asOfDate: string;
    readonly note?: string | null;
  }): Promise<ReconciliationSessionRecord> {
    const actual = assertSafeMinor(params.actualBalanceMinor, 'actualBalanceMinor');
    const ledgerBal = await this.ledger.getAccountNativeBalanceMinor(params.bookId, params.accountId);
    const diff = subtractMinor(actual, ledgerBal);
    const status: ReconciliationSessionRecord['status'] = diff === 0 ? 'RECONCILED' : 'INVESTIGATING';
    const id = this.ids.next('recon');
    const now = this.clock.nowIso();

    await this.driver.run(
      `INSERT INTO reconciliation_sessions (
        id, book_id, account_id, as_of_date, ledger_balance_minor, actual_balance_minor,
        difference_minor, status, note, created_at_utc, completed_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        params.accountId,
        params.asOfDate,
        ledgerBal,
        actual,
        diff,
        status,
        params.note ?? null,
        now,
        status === 'RECONCILED' ? now : null,
      ],
    );

    return {
      id,
      bookId: params.bookId,
      accountId: params.accountId,
      asOfDate: params.asOfDate,
      ledgerBalanceMinor: ledgerBal,
      actualBalanceMinor: actual,
      differenceMinor: diff,
      status,
      adjustmentTransactionId: null,
      note: params.note ?? null,
    };
  }

  /**
   * Posts a documented adjustment against ADJUSTMENT_EQUITY (never INCOME_CONTROL/EXPENSE_CONTROL)
   * after explicit user confirmation (`confirmed === true`).
   */
  async confirmAdjustment(params: {
    readonly bookId: string;
    readonly sessionId: string;
    readonly confirmed: boolean;
    readonly note?: string | null;
  }): Promise<{ readonly session: ReconciliationSessionRecord; readonly posted: PostedTransactionResult | null }> {
    if (!params.confirmed) {
      throw new DomainError(
        'RECONCILIATION_CONFIRM_REQUIRED',
        'Reconciliation adjustment requires explicit confirmation after investigation',
      );
    }

    const row = await this.driver.get<{
      id: string;
      book_id: string;
      account_id: string;
      as_of_date: string;
      ledger_balance_minor: number;
      actual_balance_minor: number;
      difference_minor: number;
      status: ReconciliationSessionRecord['status'];
      adjustment_transaction_id: string | null;
      note: string | null;
    }>(
      `SELECT id, book_id, account_id, as_of_date, ledger_balance_minor, actual_balance_minor,
              difference_minor, status, adjustment_transaction_id, note
       FROM reconciliation_sessions
       WHERE id = ? AND book_id = ?`,
      [params.sessionId, params.bookId],
    );
    if (!row) {
      throw new DomainError('RECONCILIATION_NOT_FOUND', `Session not found: ${params.sessionId}`);
    }
    if (row.status === 'RECONCILED') {
      throw new DomainError('RECONCILIATION_ALREADY_DONE', 'Session is already reconciled');
    }

    const acct = await this.driver.get<{ currency_code: string }>(
      'SELECT currency_code FROM accounts WHERE id = ? AND book_id = ?',
      [row.account_id, params.bookId],
    );
    if (!acct) {
      throw new DomainError('ACCOUNT_NOT_FOUND', `Account not found: ${row.account_id}`);
    }

    let posted: PostedTransactionResult | null = null;
    if (row.difference_minor !== 0) {
      const adjEquityId = await this.ledger.getOrCreateSystemAccountId(
        params.bookId,
        'ADJUSTMENT_EQUITY',
        acct.currency_code,
      );
      const mag = Math.abs(row.difference_minor);
      posted = await this.ledger.postJournal({
        bookId: params.bookId,
        kind: 'ADJUSTMENT',
        localDate: row.as_of_date,
        primaryCurrency: acct.currency_code,
        totalAmountMinor: mag,
        note: params.note ?? row.note ?? `Reconciliation adjustment (${row.id})`,
        externalKey: `reconciliation:${row.id}`,
        postings: [
          {
            accountId: row.account_id,
            currencyCode: acct.currency_code,
            nativeAmountMinor: row.difference_minor,
            bookAmountMinor: row.difference_minor,
            fxRateDecimal: '1',
            memo: 'Reconciliation balance alignment',
          },
          {
            accountId: adjEquityId,
            currencyCode: acct.currency_code,
            nativeAmountMinor: negateMinor(row.difference_minor),
            bookAmountMinor: negateMinor(row.difference_minor),
            fxRateDecimal: '1',
            memo: 'Reconciliation adjustment equity offset',
          },
        ],
      });
    }

    const now = this.clock.nowIso();
    await this.driver.run(
      `UPDATE reconciliation_sessions
       SET status = 'RECONCILED', adjustment_transaction_id = ?, completed_at_utc = ?, note = COALESCE(?, note)
       WHERE id = ? AND book_id = ?`,
      [posted?.transactionId ?? null, now, params.note ?? null, row.id, params.bookId],
    );

    return {
      session: {
        id: row.id,
        bookId: row.book_id,
        accountId: row.account_id,
        asOfDate: row.as_of_date,
        ledgerBalanceMinor: row.ledger_balance_minor,
        actualBalanceMinor: row.actual_balance_minor,
        differenceMinor: row.difference_minor,
        status: 'RECONCILED',
        adjustmentTransactionId: posted?.transactionId ?? null,
        note: params.note ?? row.note,
      },
      posted,
    };
  }
}
