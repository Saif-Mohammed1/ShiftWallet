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
import { normalizeSearchText } from '../domain/search/normalizeText';
import type { LedgerService, PostedTransactionResult } from './ledgerService';

export interface PersonRecord {
  readonly id: string;
  readonly bookId: string;
  readonly name: string;
  readonly roleHint: string | null;
  readonly archivedAtUtc: string | null;
}

export interface DebtEventRecord {
  readonly id: string;
  readonly agreementId: string;
  readonly personId: string;
  readonly eventType: 'LEND' | 'RECOVER' | 'BORROW' | 'REPAY' | 'OFFSET' | 'SHARED_BILL_RECEIVABLE';
  readonly transactionId: string;
  readonly amountMinor: MinorUnits;
  readonly currencyCode: string;
  readonly consentConfirmed: boolean;
  readonly localDate: string;
  readonly note: string | null;
}

export interface PersonStatement {
  readonly person: PersonRecord;
  readonly currencyCode: string;
  /** Amount owed TO the user by this person (always >= 0 when net receivable). */
  readonly receivableMinor: MinorUnits;
  /** Amount owed BY the user to this person (always >= 0 when net liability). */
  readonly liabilityMinor: MinorUnits;
  /** Signed net: receivableMinor - liabilityMinor (displayed separately without forced merge). */
  readonly netPositionMinor: MinorUnits;
  readonly lentTotalMinor: MinorUnits;
  readonly recoveredTotalMinor: MinorUnits;
  readonly borrowedTotalMinor: MinorUnits;
  readonly repaidTotalMinor: MinorUnits;
  readonly offsetTotalMinor: MinorUnits;
  readonly events: readonly DebtEventRecord[];
}

/**
 * People, IOUs, Shared Bills, and Explicit Mutual Offset service (F06 / T05–T08).
 *
 * Accounting guarantees (Master Spec §2.2):
 * - Lending/recovering/borrowing/repaying NEVER touch INCOME_CONTROL or EXPENSE_CONTROL.
 * - Shared bill splits personal expense (EXPENSE_CONTROL) vs person receivable cleanly.
 * - Mutual offset is ONLY permitted for the SAME person with explicit `consentConfirmed: true`,
 *   capped at `min(receivable, liability)`, and leaves Cash/Liquid accounts completely unchanged.
 */
export class PeopleDebtService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createPerson(params: {
    readonly bookId: string;
    readonly name: string;
    readonly roleHint?: string | null;
  }): Promise<PersonRecord> {
    const cleanName = params.name.trim();
    if (!cleanName) {
      throw new DomainError('INVALID_INPUT', 'Person name cannot be empty');
    }
    const id = this.ids.next('person');
    const now = this.clock.nowIso();
    await this.driver.run(
      `INSERT INTO people (id, book_id, name, normalized_name, role_hint, created_at_utc)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, params.bookId, cleanName, normalizeSearchText(cleanName), params.roleHint ?? null, now],
    );
    return {
      id,
      bookId: params.bookId,
      name: cleanName,
      roleHint: params.roleHint ?? null,
      archivedAtUtc: null,
    };
  }

  async listPeople(
    bookId: string,
    options?: { readonly includeArchived?: boolean },
  ): Promise<readonly PersonRecord[]> {
    const where = options?.includeArchived
      ? 'book_id = ?'
      : 'book_id = ? AND archived_at_utc IS NULL';
    const rows = await this.driver.all<{
      id: string;
      book_id: string;
      name: string;
      role_hint: string | null;
      archived_at_utc: string | null;
    }>(
      `SELECT id, book_id, name, role_hint, archived_at_utc
       FROM people
       WHERE ${where}
       ORDER BY name ASC`,
      [bookId],
    );
    return rows.map((r) => ({
      id: r.id,
      bookId: r.book_id,
      name: r.name,
      roleHint: r.role_hint,
      archivedAtUtc: r.archived_at_utc,
    }));
  }

  async updatePerson(
    bookId: string,
    personId: string,
    patch: { readonly name?: string; readonly roleHint?: string | null },
  ): Promise<PersonRecord> {
    const existing = await this.getPersonOrThrow(bookId, personId);
    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!nextName) {
      throw new DomainError('INVALID_INPUT', 'Person name cannot be empty');
    }
    const nextRole = patch.roleHint !== undefined ? patch.roleHint : existing.roleHint;
    await this.driver.run(
      `UPDATE people SET name = ?, normalized_name = ?, role_hint = ? WHERE id = ? AND book_id = ?`,
      [nextName, normalizeSearchText(nextName), nextRole, personId, bookId],
    );
    return {
      ...existing,
      name: nextName,
      roleHint: nextRole,
    };
  }

  async archivePerson(bookId: string, personId: string): Promise<void> {
    const existing = await this.getPersonOrThrow(bookId, personId);
    if (existing.archivedAtUtc !== null) return;
    await this.driver.run(
      'UPDATE people SET archived_at_utc = ? WHERE id = ? AND book_id = ?',
      [this.clock.nowIso(), personId, bookId],
    );
  }

  async unarchivePerson(bookId: string, personId: string): Promise<void> {
    await this.getPersonOrThrow(bookId, personId);
    await this.driver.run(
      'UPDATE people SET archived_at_utc = NULL WHERE id = ? AND book_id = ?',
      [personId, bookId],
    );
  }

  private async getPersonOrThrow(bookId: string, personId: string): Promise<PersonRecord> {
    const row = await this.driver.get<{
      id: string;
      book_id: string;
      name: string;
      role_hint: string | null;
      archived_at_utc: string | null;
    }>(
      'SELECT id, book_id, name, role_hint, archived_at_utc FROM people WHERE id = ? AND book_id = ?',
      [personId, bookId],
    );
    if (!row) {
      throw new DomainError('PERSON_NOT_FOUND', `Person not found: ${personId}`);
    }
    return {
      id: row.id,
      bookId: row.book_id,
      name: row.name,
      roleHint: row.role_hint,
      archivedAtUtc: row.archived_at_utc,
    };
  }

  private async ensureDebtAgreement(
    bookId: string,
    person: PersonRecord,
    direction: 'RECEIVABLE' | 'LIABILITY',
    currencyCode: string,
  ): Promise<{ readonly agreementId: string; readonly accountId: string }> {
    const existing = await this.driver.get<{ id: string; account_id: string }>(
      `SELECT id, account_id FROM debt_agreements
       WHERE book_id = ? AND person_id = ? AND direction = ? AND currency_code = ?`,
      [bookId, person.id, direction, currencyCode],
    );
    if (existing) {
      return { agreementId: existing.id, accountId: existing.account_id };
    }

    const acct = await this.ledger.createAccount({
      bookId,
      accountClass: direction === 'RECEIVABLE' ? 'ASSET' : 'LIABILITY',
      subType: direction === 'RECEIVABLE' ? 'RECEIVABLE' : 'LIABILITY',
      liquidityClass: direction === 'RECEIVABLE' ? 'RECEIVABLE' : 'LIABILITY',
      currencyCode,
      nameEn: `${direction === 'RECEIVABLE' ? 'Receivable' : 'Payable'}: ${person.name}`,
      nameAr: `${direction === 'RECEIVABLE' ? 'مستحق من' : 'دين لـ'}: ${person.name}`,
      includeInNetWorth: true,
    });

    const agreementId = this.ids.next('dag');
    await this.driver.run(
      `INSERT INTO debt_agreements (id, book_id, person_id, direction, currency_code, account_id, created_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [agreementId, bookId, person.id, direction, currencyCode, acct.id, this.clock.nowIso()],
    );
    return { agreementId, accountId: acct.id };
  }

  /** T05: Lend from fundingAccount to person (Cash -, Receivable +; Expense = 0). */
  async lendMoney(params: {
    readonly bookId: string;
    readonly personId: string;
    readonly fundingAccountId: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly note?: string | null;
    readonly externalKey?: string | null;
  }): Promise<PostedTransactionResult> {
    const amount = assertPositiveMinor(params.amountMinor, 'lendMoney.amountMinor');
    const person = await this.getPersonOrThrow(params.bookId, params.personId);
    const { agreementId, accountId: recAccountId } = await this.ensureDebtAgreement(
      params.bookId,
      person,
      'RECEIVABLE',
      params.currencyCode,
    );

    const posted = await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'DEBT_EVENT',
      localDate: params.localDate,
      primaryCurrency: params.currencyCode,
      totalAmountMinor: amount,
      payeeId: person.id,
      note: params.note ?? `Lend to ${person.name}`,
      externalKey: params.externalKey ?? null,
      postings: [
        {
          accountId: recAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          personId: person.id,
        },
        {
          accountId: params.fundingAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          personId: person.id,
        },
      ],
    });

    await this.driver.run(
      `INSERT INTO debt_events (
        id, agreement_id, book_id, person_id, event_type, transaction_id,
        amount_minor, currency_code, consent_confirmed, local_date, note, created_at_utc
      ) VALUES (?, ?, ?, ?, 'LEND', ?, ?, ?, 1, ?, ?, ?)`,
      [
        this.ids.next('devt'),
        agreementId,
        params.bookId,
        person.id,
        posted.transactionId,
        amount,
        params.currencyCode,
        params.localDate,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return posted;
  }

  /** T05: Recover money lent to person (Cash +, Receivable -; Income = 0). */
  async recoverMoney(params: {
    readonly bookId: string;
    readonly personId: string;
    readonly targetAccountId: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly note?: string | null;
    readonly externalKey?: string | null;
  }): Promise<PostedTransactionResult> {
    const amount = assertPositiveMinor(params.amountMinor, 'recoverMoney.amountMinor');
    const person = await this.getPersonOrThrow(params.bookId, params.personId);
    const { agreementId, accountId: recAccountId } = await this.ensureDebtAgreement(
      params.bookId,
      person,
      'RECEIVABLE',
      params.currencyCode,
    );

    const currentReceivable = await this.ledger.getAccountNativeBalanceMinor(params.bookId, recAccountId);
    if (amount > currentReceivable) {
      throw new DomainError(
        'RECOVERY_EXCEEDS_RECEIVABLE',
        `Cannot recover ${amount} when outstanding receivable is ${currentReceivable}`,
      );
    }

    const posted = await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'DEBT_EVENT',
      localDate: params.localDate,
      primaryCurrency: params.currencyCode,
      totalAmountMinor: amount,
      payeeId: person.id,
      note: params.note ?? `Recovered from ${person.name}`,
      externalKey: params.externalKey ?? null,
      postings: [
        {
          accountId: params.targetAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          personId: person.id,
        },
        {
          accountId: recAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          personId: person.id,
        },
      ],
    });

    await this.driver.run(
      `INSERT INTO debt_events (
        id, agreement_id, book_id, person_id, event_type, transaction_id,
        amount_minor, currency_code, consent_confirmed, local_date, note, created_at_utc
      ) VALUES (?, ?, ?, ?, 'RECOVER', ?, ?, ?, 1, ?, ?, ?)`,
      [
        this.ids.next('devt'),
        agreementId,
        params.bookId,
        person.id,
        posted.transactionId,
        amount,
        params.currencyCode,
        params.localDate,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return posted;
  }

  /** T06: Borrow money from person (Cash +, Liability credit -amount; Income = 0). */
  async borrowMoney(params: {
    readonly bookId: string;
    readonly personId: string;
    readonly targetAccountId: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly note?: string | null;
    readonly externalKey?: string | null;
  }): Promise<PostedTransactionResult> {
    const amount = assertPositiveMinor(params.amountMinor, 'borrowMoney.amountMinor');
    const person = await this.getPersonOrThrow(params.bookId, params.personId);
    const { agreementId, accountId: liabAccountId } = await this.ensureDebtAgreement(
      params.bookId,
      person,
      'LIABILITY',
      params.currencyCode,
    );

    const posted = await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'DEBT_EVENT',
      localDate: params.localDate,
      primaryCurrency: params.currencyCode,
      totalAmountMinor: amount,
      payeeId: person.id,
      note: params.note ?? `Borrowed from ${person.name}`,
      externalKey: params.externalKey ?? null,
      postings: [
        {
          accountId: params.targetAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          personId: person.id,
        },
        {
          accountId: liabAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          personId: person.id,
        },
      ],
    });

    await this.driver.run(
      `INSERT INTO debt_events (
        id, agreement_id, book_id, person_id, event_type, transaction_id,
        amount_minor, currency_code, consent_confirmed, local_date, note, created_at_utc
      ) VALUES (?, ?, ?, ?, 'BORROW', ?, ?, ?, 1, ?, ?, ?)`,
      [
        this.ids.next('devt'),
        agreementId,
        params.bookId,
        person.id,
        posted.transactionId,
        amount,
        params.currencyCode,
        params.localDate,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return posted;
  }

  /** T06: Repay borrowed money to person (Liability debit +, Cash credit -; Expense = 0). */
  async repayMoney(params: {
    readonly bookId: string;
    readonly personId: string;
    readonly fundingAccountId: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly note?: string | null;
    readonly externalKey?: string | null;
  }): Promise<PostedTransactionResult> {
    const amount = assertPositiveMinor(params.amountMinor, 'repayMoney.amountMinor');
    const person = await this.getPersonOrThrow(params.bookId, params.personId);
    const { agreementId, accountId: liabAccountId } = await this.ensureDebtAgreement(
      params.bookId,
      person,
      'LIABILITY',
      params.currencyCode,
    );

    const outstandingLiability = await this.ledger.getAccountNativeBalanceMinor(
      params.bookId,
      liabAccountId,
    );
    if (amount > outstandingLiability) {
      throw new DomainError(
        'REPAY_EXCEEDS_LIABILITY',
        `Cannot repay ${amount} when outstanding liability is ${outstandingLiability}`,
      );
    }

    const posted = await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'DEBT_EVENT',
      localDate: params.localDate,
      primaryCurrency: params.currencyCode,
      totalAmountMinor: amount,
      payeeId: person.id,
      note: params.note ?? `Repaid ${person.name}`,
      externalKey: params.externalKey ?? null,
      postings: [
        {
          accountId: liabAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          personId: person.id,
        },
        {
          accountId: params.fundingAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          personId: person.id,
        },
      ],
    });

    await this.driver.run(
      `INSERT INTO debt_events (
        id, agreement_id, book_id, person_id, event_type, transaction_id,
        amount_minor, currency_code, consent_confirmed, local_date, note, created_at_utc
      ) VALUES (?, ?, ?, ?, 'REPAY', ?, ?, ?, 1, ?, ?, ?)`,
      [
        this.ids.next('devt'),
        agreementId,
        params.bookId,
        person.id,
        posted.transactionId,
        amount,
        params.currencyCode,
        params.localDate,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return posted;
  }

  /**
   * T07: Mutual offset between receivable and liability for the SAME person ONLY.
   * Refuses if consentConfirmed !== true, if amount > min(receivable, liability),
   * or if receivablePersonId !== liabilityPersonId. Cash NEVER changes.
   */
  async mutualOffset(params: {
    readonly bookId: string;
    readonly personId: string;
    readonly counterpartyCheckPersonId?: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly consentConfirmed: boolean;
    readonly localDate: string;
    readonly note?: string | null;
    readonly externalKey?: string | null;
  }): Promise<PostedTransactionResult> {
    if (params.counterpartyCheckPersonId && params.counterpartyCheckPersonId !== params.personId) {
      throw new DomainError(
        'OFFSET_DIFFERENT_PEOPLE_FORBIDDEN',
        'Mutual offset is strictly forbidden between two different people',
      );
    }
    if (params.consentConfirmed !== true) {
      throw new DomainError(
        'OFFSET_CONSENT_REQUIRED',
        'Mutual offset requires explicit consent confirmation from the counterparty',
      );
    }
    const amount = assertPositiveMinor(params.amountMinor, 'mutualOffset.amountMinor');
    const person = await this.getPersonOrThrow(params.bookId, params.personId);

    const rec = await this.ensureDebtAgreement(params.bookId, person, 'RECEIVABLE', params.currencyCode);
    const liab = await this.ensureDebtAgreement(params.bookId, person, 'LIABILITY', params.currencyCode);

    const currentReceivable = await this.ledger.getAccountNativeBalanceMinor(params.bookId, rec.accountId);
    const currentLiability = await this.ledger.getAccountNativeBalanceMinor(
      params.bookId,
      liab.accountId,
    );
    const maxOffset = Math.min(currentReceivable, currentLiability);
    if (amount > maxOffset) {
      throw new DomainError(
        'OFFSET_EXCEEDS_AVAILABLE_BALANCE',
        `Offset ${amount} exceeds mutual limit ${maxOffset} (receivable=${currentReceivable}, liability=${currentLiability})`,
      );
    }

    const posted = await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'DEBT_EVENT',
      localDate: params.localDate,
      primaryCurrency: params.currencyCode,
      totalAmountMinor: amount,
      payeeId: person.id,
      note: params.note ?? `Mutual offset with ${person.name}`,
      externalKey: params.externalKey ?? null,
      postings: [
        {
          accountId: liab.accountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: amount,
          bookAmountMinor: amount,
          fxRateDecimal: '1',
          personId: person.id,
          memo: 'Mutual offset reduces payable',
        },
        {
          accountId: rec.accountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: negateMinor(amount),
          bookAmountMinor: negateMinor(amount),
          fxRateDecimal: '1',
          personId: person.id,
          memo: 'Mutual offset reduces receivable',
        },
      ],
    });

    await this.driver.run(
      `INSERT INTO debt_events (
        id, agreement_id, book_id, person_id, event_type, transaction_id,
        amount_minor, currency_code, consent_confirmed, local_date, note, created_at_utc
      ) VALUES (?, ?, ?, ?, 'OFFSET', ?, ?, ?, 1, ?, ?, ?)`,
      [
        this.ids.next('devt'),
        rec.agreementId,
        params.bookId,
        person.id,
        posted.transactionId,
        amount,
        params.currencyCode,
        params.localDate,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return posted;
  }

  /**
   * T08: Shared bill paid from funding account — splits personal share (EXPENSE_CONTROL)
   * and recoverable share owed by `personId` (RECEIVABLE) atomically in one journal entry.
   */
  async postSharedBill(params: {
    readonly bookId: string;
    readonly fundingAccountId: string;
    readonly personId: string;
    readonly currencyCode: string;
    readonly totalPaidMinor: MinorUnits;
    readonly personalExpenseMinor: MinorUnits;
    readonly owedByPersonMinor: MinorUnits;
    readonly categoryId?: string | null;
    readonly localDate: string;
    readonly note?: string | null;
    readonly externalKey?: string | null;
  }): Promise<PostedTransactionResult> {
    const total = assertPositiveMinor(params.totalPaidMinor, 'totalPaidMinor');
    const personal = assertPositiveMinor(params.personalExpenseMinor, 'personalExpenseMinor');
    const owed = assertPositiveMinor(params.owedByPersonMinor, 'owedByPersonMinor');
    if (addMinor(personal, owed) !== total) {
      throw new DomainError(
        'SPLIT_TOTAL_MISMATCH',
        `Shared bill shares (${personal} + ${owed}) must equal totalPaidMinor (${total})`,
      );
    }

    const person = await this.getPersonOrThrow(params.bookId, params.personId);
    const expenseControlId = await this.ledger.getOrCreateSystemAccountId(
      params.bookId,
      'EXPENSE_CONTROL',
      params.currencyCode,
    );
    const { agreementId, accountId: recAccountId } = await this.ensureDebtAgreement(
      params.bookId,
      person,
      'RECEIVABLE',
      params.currencyCode,
    );

    const posted = await this.ledger.postJournal({
      bookId: params.bookId,
      kind: 'EXPENSE',
      localDate: params.localDate,
      primaryCurrency: params.currencyCode,
      totalAmountMinor: total,
      payeeId: person.id,
      note: params.note ?? `Shared bill with ${person.name}`,
      externalKey: params.externalKey ?? null,
      postings: [
        {
          accountId: expenseControlId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: personal,
          bookAmountMinor: personal,
          fxRateDecimal: '1',
          categoryId: params.categoryId ?? null,
          memo: 'Personal share of shared bill',
        },
        {
          accountId: recAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: owed,
          bookAmountMinor: owed,
          fxRateDecimal: '1',
          personId: person.id,
          memo: 'Recoverable share owed by counterparty',
        },
        {
          accountId: params.fundingAccountId,
          currencyCode: params.currencyCode,
          nativeAmountMinor: negateMinor(total),
          bookAmountMinor: negateMinor(total),
          fxRateDecimal: '1',
        },
      ],
    });

    await this.driver.run(
      `INSERT INTO debt_events (
        id, agreement_id, book_id, person_id, event_type, transaction_id,
        amount_minor, currency_code, consent_confirmed, local_date, note, created_at_utc
      ) VALUES (?, ?, ?, ?, 'SHARED_BILL_RECEIVABLE', ?, ?, ?, 1, ?, ?, ?)`,
      [
        this.ids.next('devt'),
        agreementId,
        params.bookId,
        person.id,
        posted.transactionId,
        owed,
        params.currencyCode,
        params.localDate,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return posted;
  }

  /** Master Spec §2.2 #9: Detailed person statement with separate receivable, liability, and net. */
  async getPersonStatement(
    bookId: string,
    personId: string,
    currencyCode = 'EGP',
  ): Promise<PersonStatement> {
    const person = await this.getPersonOrThrow(bookId, personId);
    const agreements = await this.driver.all<{
      direction: 'RECEIVABLE' | 'LIABILITY';
      account_id: string;
    }>(
      `SELECT direction, account_id FROM debt_agreements
       WHERE book_id = ? AND person_id = ? AND currency_code = ?`,
      [bookId, personId, currencyCode],
    );

    let receivableMinor = 0;
    let liabilityMinor = 0;
    for (const a of agreements) {
      const bal = await this.ledger.getAccountNativeBalanceMinor(bookId, a.account_id);
      if (a.direction === 'RECEIVABLE') {
        receivableMinor = addMinor(receivableMinor, bal);
      } else {
        liabilityMinor = addMinor(liabilityMinor, bal);
      }
    }

    const eventRows = await this.driver.all<{
      id: string;
      agreement_id: string;
      person_id: string;
      event_type: DebtEventRecord['eventType'];
      transaction_id: string;
      amount_minor: number;
      currency_code: string;
      consent_confirmed: number;
      local_date: string;
      note: string | null;
    }>(
      `SELECT id, agreement_id, person_id, event_type, transaction_id, amount_minor,
              currency_code, consent_confirmed, local_date, note
       FROM debt_events
       WHERE book_id = ? AND person_id = ? AND currency_code = ?
       ORDER BY local_date ASC, created_at_utc ASC`,
      [bookId, personId, currencyCode],
    );

    let lentTotalMinor = 0;
    let recoveredTotalMinor = 0;
    let borrowedTotalMinor = 0;
    let repaidTotalMinor = 0;
    let offsetTotalMinor = 0;

    const events: DebtEventRecord[] = eventRows.map((e) => {
      if (e.event_type === 'LEND' || e.event_type === 'SHARED_BILL_RECEIVABLE') {
        lentTotalMinor = addMinor(lentTotalMinor, e.amount_minor);
      } else if (e.event_type === 'RECOVER') {
        recoveredTotalMinor = addMinor(recoveredTotalMinor, e.amount_minor);
      } else if (e.event_type === 'BORROW') {
        borrowedTotalMinor = addMinor(borrowedTotalMinor, e.amount_minor);
      } else if (e.event_type === 'REPAY') {
        repaidTotalMinor = addMinor(repaidTotalMinor, e.amount_minor);
      } else if (e.event_type === 'OFFSET') {
        offsetTotalMinor = addMinor(offsetTotalMinor, e.amount_minor);
      }
      return {
        id: e.id,
        agreementId: e.agreement_id,
        personId: e.person_id,
        eventType: e.event_type,
        transactionId: e.transaction_id,
        amountMinor: e.amount_minor,
        currencyCode: e.currency_code,
        consentConfirmed: e.consent_confirmed === 1,
        localDate: e.local_date,
        note: e.note,
      };
    });

    return {
      person,
      currencyCode,
      receivableMinor,
      liabilityMinor,
      netPositionMinor: subtractMinor(receivableMinor, liabilityMinor),
      lentTotalMinor,
      recoveredTotalMinor,
      borrowedTotalMinor,
      repaidTotalMinor,
      offsetTotalMinor,
      events,
    };
  }
}
