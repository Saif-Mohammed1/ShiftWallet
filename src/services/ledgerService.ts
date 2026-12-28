import { createSingleFlight } from '../core/application/singleFlight';
import type { Clock } from '../core/domain/clock';
import { DomainError } from '../core/domain/errors';
import type { IdGenerator } from '../core/domain/ids';
import type { SqlDriver, SqlExecutor } from '../core/ports/storage';
import {
  buildExpensePostings,
  buildFxExchangePostings,
  buildIncomePostings,
  buildOpeningBalancePostings,
  buildReversalPostings,
  buildTransferPostings,
  type FundingSource,
} from '../domain/ledger/builders';
import { assertBalancedPostings, assertSplitsMatchTotal } from '../domain/ledger/invariants';
import type {
  AccountClass,
  AccountSubType,
  CategoryKind,
  LiquidityClass,
  PostingDraft,
  SplitDraft,
  SystemAccountRole,
  TransactionKind,
  TransactionSource,
} from '../domain/ledger/types';
import {
  addMinor,
  assertNonNegativeMinor,
  assertPositiveMinor,
  DEFAULT_CURRENCIES,
  negateMinor,
  subtractMinor,
  type MinorUnits,
} from '../domain/money/money';
import { normalizeSearchText } from '../domain/search/normalizeText';
import {
  MONEY_MANAGER_EXPENSE_CATEGORIES,
  MONEY_MANAGER_INCOME_CATEGORIES,
  MONEY_MANAGER_STANDARD_TAGS,
  STARTER_USER_ACCOUNTS,
} from '../data/seed/moneyManagerSeed';

export interface BookRecord {
  readonly id: string;
  readonly name: string;
  readonly reportingCurrency: string;
  readonly timezone: string;
  readonly periodStartDay: number;
}

export interface AccountRecord {
  readonly id: string;
  readonly bookId: string;
  readonly systemRole: SystemAccountRole | null;
  readonly accountClass: AccountClass;
  readonly subType: AccountSubType;
  readonly liquidityClass: LiquidityClass;
  readonly currencyCode: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly includeInNetWorth: boolean;
  readonly isHidden: boolean;
  readonly archivedAtUtc: string | null;
}

export interface CategoryRecord {
  readonly id: string;
  readonly bookId: string;
  readonly parentId: string | null;
  readonly kind: CategoryKind;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly legacyAlias: string | null;
  readonly archivedAtUtc: string | null;
}

export interface TagRecord {
  readonly id: string;
  readonly bookId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly normalizedKey: string;
  readonly archivedAtUtc: string | null;
}

export interface PostedTransactionResult {
  readonly transactionId: string;
  readonly journalEntryId: string;
  readonly postingCount: number;
}

export interface BookBalancesSummary {
  readonly bookCurrency: string;
  /** Truly liquid cash/bank/card/e-wallet funds available for spending. */
  readonly availableLiquidMinor: MinorUnits;
  /** Allocated savings (excluded from free liquidity, included in gross assets/net worth). */
  readonly allocatedSavingsMinor: MinorUnits;
  /** Receivables owed to owner (excluded from free liquidity). */
  readonly receivablesMinor: MinorUnits;
  /** Custody / trust funds (excluded from free liquidity and net worth). */
  readonly custodyMinor: MinorUnits;
  /** Restricted rewards/vouchers (shown separately, excluded from default net worth). */
  readonly restrictedRewardsMinor: MinorUnits;
  /** Positive magnitude of total liabilities owed by owner. */
  readonly liabilitiesMinor: MinorUnits;
  /** Assets included in net worth (liquid + allocated savings + receivables + other included assets). */
  readonly grossNetWorthAssetsMinor: MinorUnits;
  /** Gross included assets minus liabilities. */
  readonly netWorthMinor: MinorUnits;
}

export interface PeriodIncomeExpenseSummary {
  readonly bookCurrency: string;
  readonly grossIncomeMinor: MinorUnits;
  readonly grossExpenseMinor: MinorUnits;
  readonly netIncomeMinor: MinorUnits;
}

export interface TaggedTransactionRow {
  readonly id: string;
  readonly kind: TransactionKind;
  readonly localDate: string;
  readonly totalAmountMinor: MinorUnits;
  readonly primaryCurrency: string;
  readonly note: string | null;
}

const SYSTEM_ACCOUNTS_BLUEPRINT: readonly {
  readonly role: SystemAccountRole;
  readonly accountClass: AccountClass;
  readonly nameEn: string;
  readonly nameAr: string;
}[] = [
  { role: 'OPENING_EQUITY', accountClass: 'EQUITY', nameEn: 'Opening Balances Equity', nameAr: 'رصيد افتتاحي' },
  { role: 'EXPENSE_CONTROL', accountClass: 'EXPENSE', nameEn: 'Expenses Control', nameAr: 'حساب المصروفات' },
  { role: 'INCOME_CONTROL', accountClass: 'INCOME', nameEn: 'Income Control', nameAr: 'حساب الإيرادات' },
  { role: 'FX_CLEARING', accountClass: 'EQUITY', nameEn: 'FX Clearing & Rounding', nameAr: 'تسوية فروق العملة' },
  { role: 'ADJUSTMENT_EQUITY', accountClass: 'EQUITY', nameEn: 'Reconciliation Adjustments', nameAr: 'تسويات المطابقة' },
];

export class LedgerService {
  private readonly writeFlight = createSingleFlight();

  constructor(
    private readonly driver: SqlDriver,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  /**
   * Initializes currencies, default personal book, and required system control accounts.
   * Contains ZERO financial transactions. Idempotent if called again with same bookId.
   */
  async bootstrapBook(params?: {
    readonly bookId?: string;
    readonly name?: string;
    readonly reportingCurrency?: string;
    readonly timezone?: string;
  }): Promise<BookRecord> {
    const bookId = params?.bookId ?? 'book_personal_default';
    const name = params?.name ?? 'Personal';
    const reportingCurrency = params?.reportingCurrency ?? 'EGP';
    const timezone = params?.timezone ?? 'Africa/Cairo';
    const now = this.clock.nowIso();

    return this.driver.transaction(async (tx) => {
      for (const cur of DEFAULT_CURRENCIES) {
        await tx.run(
          `INSERT OR IGNORE INTO currencies (code, minor_unit, symbol, name_en, name_ar)
           VALUES (?, ?, ?, ?, ?)`,
          [cur.code, cur.minorUnit, cur.symbol, cur.nameEn, cur.nameAr],
        );
      }

      const existing = await tx.get<{
        id: string;
        name: string;
        reporting_currency: string;
        timezone: string;
        period_start_day: number;
      }>('SELECT id, name, reporting_currency, timezone, period_start_day FROM books WHERE id = ?', [
        bookId,
      ]);

      if (!existing) {
        await tx.run(
          `INSERT INTO books (id, name, reporting_currency, timezone, period_start_day, is_default, created_at_utc)
           VALUES (?, ?, ?, ?, 1, 1, ?)`,
          [bookId, name, reportingCurrency, timezone, now],
        );
        await this.recordAudit(tx, bookId, 'book', bookId, 'CREATE', null, {
          name,
          reportingCurrency,
          timezone,
        });
      }

      await this.ensureSystemAccounts(tx, bookId, reportingCurrency, now);

      return {
        id: bookId,
        name: existing?.name ?? name,
        reportingCurrency: existing?.reporting_currency ?? reportingCurrency,
        timezone: existing?.timezone ?? timezone,
        periodStartDay: existing?.period_start_day ?? 1,
      };
    });
  }

  /**
   * Applies the optional non-financial Money Manager bilingual seed pack (categories,
   * starter accounts, standard tags). Strictly idempotent and inserts ZERO transactions.
   */
  async applyMoneyManagerSeedPack(
    bookId: string,
    currencyCode = 'EGP',
    options?: { readonly includeStarterAccounts?: boolean },
  ): Promise<{ readonly categoriesAdded: number; readonly tagsAdded: number; readonly accountsAdded: number }> {
    const now = this.clock.nowIso();
    const includeStarterAccounts = options?.includeStarterAccounts ?? true;

    return this.driver.transaction(async (tx) => {
      await this.assertBookExists(tx, bookId);
      await this.ensureSystemAccounts(tx, bookId, currencyCode, now);

      let categoriesAdded = 0;
      const allCategories = [...MONEY_MANAGER_EXPENSE_CATEGORIES, ...MONEY_MANAGER_INCOME_CATEGORIES];
      let parentOrder = 0;
      for (const parent of allCategories) {
        parentOrder += 1;
        const parentRes = await tx.run(
          `INSERT OR IGNORE INTO categories (
            id, book_id, parent_id, kind, name_en, name_ar, legacy_alias, is_system, sort_order, created_at_utc
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, 0, ?, ?)`,
          [parent.id, bookId, parent.kind, parent.nameEn, parent.nameAr, parent.legacyAlias, parentOrder, now],
        );
        categoriesAdded += parentRes.rowsAffected;

        let childOrder = 0;
        for (const child of parent.children) {
          childOrder += 1;
          const childRes = await tx.run(
            `INSERT OR IGNORE INTO categories (
              id, book_id, parent_id, kind, name_en, name_ar, legacy_alias, is_system, sort_order, created_at_utc
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            [
              child.id,
              bookId,
              parent.id,
              parent.kind,
              child.nameEn,
              child.nameAr,
              child.legacyAlias,
              childOrder,
              now,
            ],
          );
          categoriesAdded += childRes.rowsAffected;
        }
      }

      let tagsAdded = 0;
      for (const tag of MONEY_MANAGER_STANDARD_TAGS) {
        const res = await tx.run(
          `INSERT OR IGNORE INTO tags (id, book_id, name_en, name_ar, normalized_key, created_at_utc)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [tag.id, bookId, tag.nameEn, tag.nameAr, tag.normalizedKey, now],
        );
        tagsAdded += res.rowsAffected;
      }

      let accountsAdded = 0;
      if (includeStarterAccounts) {
        let sortOrder = 0;
        for (const acct of STARTER_USER_ACCOUNTS) {
          sortOrder += 1;
          const res = await tx.run(
            `INSERT OR IGNORE INTO accounts (
              id, book_id, parent_id, system_role, account_class, sub_type, liquidity_class,
              currency_code, name_en, name_ar, include_in_net_worth, is_hidden, sort_order, created_at_utc
            ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            [
              acct.id,
              bookId,
              acct.accountClass,
              acct.subType,
              acct.liquidityClass,
              currencyCode,
              acct.nameEn,
              acct.nameAr,
              acct.includeInNetWorth ? 1 : 0,
              sortOrder,
              now,
            ],
          );
          accountsAdded += res.rowsAffected;
        }
      }

      return { categoriesAdded, tagsAdded, accountsAdded };
    });
  }

  async createAccount(params: {
    readonly id?: string;
    readonly bookId: string;
    readonly accountClass: AccountClass;
    readonly subType: AccountSubType;
    readonly liquidityClass: LiquidityClass;
    readonly currencyCode: string;
    readonly nameEn: string;
    readonly nameAr: string;
    readonly includeInNetWorth?: boolean;
  }): Promise<AccountRecord> {
    const id = params.id ?? this.ids.next('acct');
    const now = this.clock.nowIso();
    const includeInNetWorth = params.includeInNetWorth ?? params.liquidityClass !== 'RESTRICTED';

    return this.driver.transaction(async (tx) => {
      await this.assertBookExists(tx, params.bookId);
      await this.assertCurrencyExists(tx, params.currencyCode);
      await this.ensureSystemAccounts(tx, params.bookId, params.currencyCode, now);

      await tx.run(
        `INSERT INTO accounts (
          id, book_id, parent_id, system_role, account_class, sub_type, liquidity_class,
          currency_code, name_en, name_ar, include_in_net_worth, is_hidden, sort_order, created_at_utc
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        [
          id,
          params.bookId,
          params.accountClass,
          params.subType,
          params.liquidityClass,
          params.currencyCode,
          params.nameEn.trim(),
          params.nameAr.trim(),
          includeInNetWorth ? 1 : 0,
          now,
        ],
      );

      await this.recordAudit(tx, params.bookId, 'account', id, 'CREATE', null, {
        accountClass: params.accountClass,
        subType: params.subType,
        currencyCode: params.currencyCode,
        nameEn: params.nameEn.trim(),
      });

      return {
        id,
        bookId: params.bookId,
        systemRole: null,
        accountClass: params.accountClass,
        subType: params.subType,
        liquidityClass: params.liquidityClass,
        currencyCode: params.currencyCode,
        nameEn: params.nameEn.trim(),
        nameAr: params.nameAr.trim(),
        includeInNetWorth,
        isHidden: false,
        archivedAtUtc: null,
      };
    });
  }

  async archiveAccount(bookId: string, accountId: string, reason = 'archived by user'): Promise<void> {
    const now = this.clock.nowIso();
    await this.driver.transaction(async (tx) => {
      const account = await this.getAccountOrThrow(tx, bookId, accountId);
      if (account.systemRole !== null) {
        throw new DomainError('INVALID_INPUT', 'System control accounts cannot be archived');
      }
      if (account.archivedAtUtc !== null) return;
      await tx.run('UPDATE accounts SET archived_at_utc = ? WHERE id = ? AND book_id = ?', [
        now,
        accountId,
        bookId,
      ]);
      await this.recordAudit(tx, bookId, 'account', accountId, 'ARCHIVE', { archived: false }, { archived: true }, reason);
    });
  }

  async deleteAccountIfUnused(bookId: string, accountId: string): Promise<void> {
    await this.driver.transaction(async (tx) => {
      const account = await this.getAccountOrThrow(tx, bookId, accountId);
      if (account.systemRole !== null) {
        throw new DomainError('INVALID_INPUT', 'System control accounts cannot be deleted');
      }
      const usage = await tx.get<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM journal_postings WHERE account_id = ?',
        [accountId],
      );
      if ((usage?.cnt ?? 0) > 0) {
        throw new DomainError(
          'ACCOUNT_HAS_HISTORY',
          'Cannot delete an account that has posted journal history; archive it instead',
        );
      }
      await tx.run('DELETE FROM accounts WHERE id = ? AND book_id = ?', [accountId, bookId]);
      await this.recordAudit(tx, bookId, 'account', accountId, 'DELETE', { nameEn: account.nameEn }, null);
    });
  }

  async listActiveAccounts(bookId: string): Promise<readonly AccountRecord[]> {
    const rows = await this.driver.all<{
      id: string;
      book_id: string;
      system_role: SystemAccountRole | null;
      account_class: AccountClass;
      sub_type: AccountSubType;
      liquidity_class: LiquidityClass;
      currency_code: string;
      name_en: string;
      name_ar: string;
      include_in_net_worth: number;
      is_hidden: number;
      archived_at_utc: string | null;
    }>(
      `SELECT id, book_id, system_role, account_class, sub_type, liquidity_class, currency_code,
              name_en, name_ar, include_in_net_worth, is_hidden, archived_at_utc
       FROM accounts
       WHERE book_id = ? AND system_role IS NULL AND archived_at_utc IS NULL
       ORDER BY sort_order ASC, name_en ASC`,
      [bookId],
    );
    return rows.map((r) => ({
      id: r.id,
      bookId: r.book_id,
      systemRole: r.system_role,
      accountClass: r.account_class,
      subType: r.sub_type,
      liquidityClass: r.liquidity_class,
      currencyCode: r.currency_code,
      nameEn: r.name_en,
      nameAr: r.name_ar,
      includeInNetWorth: r.include_in_net_worth === 1,
      isHidden: r.is_hidden === 1,
      archivedAtUtc: r.archived_at_utc,
    }));
  }

  async createCategory(params: {
    readonly id?: string;
    readonly bookId: string;
    readonly parentId?: string | null;
    readonly kind: CategoryKind;
    readonly nameEn: string;
    readonly nameAr: string;
    readonly legacyAlias?: string | null;
  }): Promise<CategoryRecord> {
    const id = params.id ?? this.ids.next('cat');
    const now = this.clock.nowIso();

    return this.driver.transaction(async (tx) => {
      await this.assertBookExists(tx, params.bookId);
      if (params.parentId) {
        const parent = await tx.get<{ kind: CategoryKind }>(
          'SELECT kind FROM categories WHERE id = ? AND book_id = ?',
          [params.parentId, params.bookId],
        );
        if (!parent) {
          throw new DomainError('CATEGORY_NOT_FOUND', `Parent category not found: ${params.parentId}`);
        }
        if (parent.kind !== params.kind) {
          throw new DomainError(
            'CATEGORY_KIND_MISMATCH',
            `Subcategory kind ${params.kind} does not match parent kind ${parent.kind}`,
          );
        }
      }
      await tx.run(
        `INSERT INTO categories (
          id, book_id, parent_id, kind, name_en, name_ar, legacy_alias, is_system, sort_order, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        [
          id,
          params.bookId,
          params.parentId ?? null,
          params.kind,
          params.nameEn.trim(),
          params.nameAr.trim(),
          params.legacyAlias ?? null,
          now,
        ],
      );
      return {
        id,
        bookId: params.bookId,
        parentId: params.parentId ?? null,
        kind: params.kind,
        nameEn: params.nameEn.trim(),
        nameAr: params.nameAr.trim(),
        legacyAlias: params.legacyAlias ?? null,
        archivedAtUtc: null,
      };
    });
  }

  async renameCategory(bookId: string, categoryId: string, nameEn: string, nameAr: string): Promise<void> {
    await this.driver.transaction(async (tx) => {
      const existing = await tx.get<{ name_en: string; name_ar: string }>(
        'SELECT name_en, name_ar FROM categories WHERE id = ? AND book_id = ?',
        [categoryId, bookId],
      );
      if (!existing) {
        throw new DomainError('CATEGORY_NOT_FOUND', `Category not found: ${categoryId}`);
      }
      await tx.run('UPDATE categories SET name_en = ?, name_ar = ? WHERE id = ? AND book_id = ?', [
        nameEn.trim(),
        nameAr.trim(),
        categoryId,
        bookId,
      ]);
      await this.recordAudit(
        tx,
        bookId,
        'category',
        categoryId,
        'RENAME',
        { nameEn: existing.name_en, nameAr: existing.name_ar },
        { nameEn: nameEn.trim(), nameAr: nameAr.trim() },
      );
    });
  }

  async createTag(params: {
    readonly id?: string;
    readonly bookId: string;
    readonly nameEn: string;
    readonly nameAr: string;
  }): Promise<TagRecord> {
    const id = params.id ?? this.ids.next('tag');
    const normalizedKey = normalizeSearchText(params.nameEn);
    const now = this.clock.nowIso();

    return this.driver.transaction(async (tx) => {
      await this.assertBookExists(tx, params.bookId);
      await tx.run(
        `INSERT INTO tags (id, book_id, name_en, name_ar, normalized_key, created_at_utc)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, params.bookId, params.nameEn.trim(), params.nameAr.trim(), normalizedKey, now],
      );
      return {
        id,
        bookId: params.bookId,
        nameEn: params.nameEn.trim(),
        nameAr: params.nameAr.trim(),
        normalizedKey,
        archivedAtUtc: null,
      };
    });
  }

  async renameTag(bookId: string, tagId: string, nameEn: string, nameAr: string): Promise<void> {
    await this.driver.transaction(async (tx) => {
      const existing = await tx.get<{ name_en: string; name_ar: string }>(
        'SELECT name_en, name_ar FROM tags WHERE id = ? AND book_id = ?',
        [tagId, bookId],
      );
      if (!existing) {
        throw new DomainError('INVALID_INPUT', `Tag not found: ${tagId}`);
      }
      await tx.run(
        'UPDATE tags SET name_en = ?, name_ar = ?, normalized_key = ? WHERE id = ? AND book_id = ?',
        [nameEn.trim(), nameAr.trim(), normalizeSearchText(nameEn), tagId, bookId],
      );
      await this.recordAudit(
        tx,
        bookId,
        'tag',
        tagId,
        'RENAME',
        { nameEn: existing.name_en, nameAr: existing.name_ar },
        { nameEn: nameEn.trim(), nameAr: nameAr.trim() },
      );
    });
  }

  /**
   * High-level convenience methods enforcing Master Spec accounting rules:
   */
  async postOpeningBalance(params: {
    readonly bookId: string;
    readonly accountId: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly note?: string;
    readonly externalKey?: string;
  }): Promise<PostedTransactionResult> {
    return this.writeFlight.run(async () => {
      const account = await this.driver.get<{ currency_code: string }>(
        'SELECT currency_code FROM accounts WHERE id = ? AND book_id = ?',
        [params.accountId, params.bookId],
      );
      if (!account) {
        throw new DomainError('ACCOUNT_NOT_FOUND', `Account not found: ${params.accountId}`);
      }
      const openingEquityId = await this.getSystemAccountId(
        params.bookId,
        'OPENING_EQUITY',
        account.currency_code,
      );
      const postings = buildOpeningBalancePostings({
        accountId: params.accountId,
        openingEquityAccountId: openingEquityId,
        currencyCode: account.currency_code,
        amountMinor: params.amountMinor,
      });
      return this.postJournal({
        bookId: params.bookId,
        kind: 'OPENING',
        localDate: params.localDate,
        primaryCurrency: account.currency_code,
        totalAmountMinor: params.amountMinor,
        postings,
        note: params.note ?? 'Opening balance',
        externalKey: params.externalKey,
      });
    });
  }

  async postExpense(params: {
    readonly bookId: string;
    readonly currencyCode: string;
    readonly totalAmountMinor: MinorUnits;
    readonly fundingSources: readonly FundingSource[];
    readonly localDate: string;
    readonly categoryId?: string | null;
    readonly splits?: readonly SplitDraft[];
    readonly tagIds?: readonly string[];
    readonly note?: string;
    readonly externalKey?: string;
  }): Promise<PostedTransactionResult> {
    return this.writeFlight.run(async () => {
      const expenseControlId = await this.getSystemAccountId(
        params.bookId,
        'EXPENSE_CONTROL',
        params.currencyCode,
      );
      const postings = buildExpensePostings({
        expenseControlAccountId: expenseControlId,
        currencyCode: params.currencyCode,
        totalAmountMinor: params.totalAmountMinor,
        fundingSources: params.fundingSources,
        categoryId: params.categoryId,
        splits: params.splits,
      });
      return this.postJournal({
        bookId: params.bookId,
        kind: 'EXPENSE',
        localDate: params.localDate,
        primaryCurrency: params.currencyCode,
        totalAmountMinor: params.totalAmountMinor,
        postings,
        splits: params.splits,
        tagIds: params.tagIds,
        note: params.note,
        externalKey: params.externalKey,
      });
    });
  }

  async postIncome(params: {
    readonly bookId: string;
    readonly destinationAccountId: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly localDate: string;
    readonly categoryId?: string | null;
    readonly tagIds?: readonly string[];
    readonly note?: string;
    readonly externalKey?: string;
  }): Promise<PostedTransactionResult> {
    return this.writeFlight.run(async () => {
      const incomeControlId = await this.getSystemAccountId(
        params.bookId,
        'INCOME_CONTROL',
        params.currencyCode,
      );
      const postings = buildIncomePostings({
        destinationAccountId: params.destinationAccountId,
        incomeControlAccountId: incomeControlId,
        currencyCode: params.currencyCode,
        amountMinor: params.amountMinor,
        categoryId: params.categoryId,
      });
      return this.postJournal({
        bookId: params.bookId,
        kind: 'INCOME',
        localDate: params.localDate,
        primaryCurrency: params.currencyCode,
        totalAmountMinor: params.amountMinor,
        postings,
        tagIds: params.tagIds,
        note: params.note,
        externalKey: params.externalKey,
      });
    });
  }

  async postTransfer(params: {
    readonly bookId: string;
    readonly fromAccountId: string;
    readonly toAccountId: string;
    readonly currencyCode: string;
    readonly amountMinor: MinorUnits;
    readonly feeMinor?: MinorUnits;
    readonly feeCategoryId?: string | null;
    readonly localDate: string;
    readonly tagIds?: readonly string[];
    readonly note?: string;
    readonly externalKey?: string;
  }): Promise<PostedTransactionResult> {
    return this.writeFlight.run(async () => {
      const fee = params.feeMinor ?? 0;
      const expenseControlId =
        fee > 0
          ? await this.getSystemAccountId(params.bookId, 'EXPENSE_CONTROL', params.currencyCode)
          : undefined;
      const postings = buildTransferPostings({
        fromAccountId: params.fromAccountId,
        toAccountId: params.toAccountId,
        currencyCode: params.currencyCode,
        amountMinor: params.amountMinor,
        feeMinor: fee,
        expenseControlAccountId: expenseControlId,
        feeCategoryId: params.feeCategoryId,
      });
      return this.postJournal({
        bookId: params.bookId,
        kind: 'TRANSFER',
        localDate: params.localDate,
        primaryCurrency: params.currencyCode,
        totalAmountMinor: addMinor(params.amountMinor, fee),
        postings,
        tagIds: params.tagIds,
        note: params.note,
        externalKey: params.externalKey,
      });
    });
  }

  async postFxExchange(params: {
    readonly bookId: string;
    readonly fromAccountId: string;
    readonly fromCurrency: string;
    readonly fromAmountMinor: MinorUnits;
    readonly fromToBookFxRate: string;
    readonly toAccountId: string;
    readonly toCurrency: string;
    readonly toAmountMinor: MinorUnits;
    readonly toToBookFxRate: string;
    readonly feeInFromCurrencyMinor?: MinorUnits;
    readonly feeCategoryId?: string | null;
    readonly localDate: string;
    readonly note?: string;
    readonly externalKey?: string;
  }): Promise<PostedTransactionResult> {
    return this.writeFlight.run(async () => {
      const book = await this.driver.get<{ reporting_currency: string }>(
        'SELECT reporting_currency FROM books WHERE id = ?',
        [params.bookId],
      );
      if (!book) throw new DomainError('BOOK_NOT_FOUND', `Book not found: ${params.bookId}`);
      const [fromCur, toCur, bookCur] = await Promise.all([
        this.driver.get<{ minor_unit: number }>('SELECT minor_unit FROM currencies WHERE code = ?', [
          params.fromCurrency,
        ]),
        this.driver.get<{ minor_unit: number }>('SELECT minor_unit FROM currencies WHERE code = ?', [
          params.toCurrency,
        ]),
        this.driver.get<{ minor_unit: number }>('SELECT minor_unit FROM currencies WHERE code = ?', [
          book.reporting_currency,
        ]),
      ]);
      if (!fromCur || !toCur || !bookCur) {
        throw new DomainError('INVALID_CURRENCY', 'One or more exchange currencies are not registered');
      }

      const fxClearingId = await this.getSystemAccountId(
        params.bookId,
        'FX_CLEARING',
        book.reporting_currency,
      );
      const fee = params.feeInFromCurrencyMinor ?? 0;
      const expenseControlId =
        fee > 0
          ? await this.getSystemAccountId(params.bookId, 'EXPENSE_CONTROL', params.fromCurrency)
          : undefined;

      const postings = buildFxExchangePostings({
        fromAccountId: params.fromAccountId,
        fromCurrency: params.fromCurrency,
        fromAmountMinor: params.fromAmountMinor,
        fromMinorUnit: fromCur.minor_unit,
        fromToBookFxRate: params.fromToBookFxRate,
        toAccountId: params.toAccountId,
        toCurrency: params.toCurrency,
        toAmountMinor: params.toAmountMinor,
        toMinorUnit: toCur.minor_unit,
        toToBookFxRate: params.toToBookFxRate,
        bookMinorUnit: bookCur.minor_unit,
        fxClearingAccountId: fxClearingId,
        bookCurrency: book.reporting_currency,
        feeInFromCurrencyMinor: fee,
        expenseControlAccountId: expenseControlId,
        feeCategoryId: params.feeCategoryId,
      });

      return this.postJournal({
        bookId: params.bookId,
        kind: 'TRANSFER',
        localDate: params.localDate,
        primaryCurrency: params.fromCurrency,
        totalAmountMinor: addMinor(params.fromAmountMinor, fee),
        postings,
        note: params.note,
        externalKey: params.externalKey,
      });
    });
  }

  /**
   * Core atomic journal poster. Validates balance invariant, split invariant,
   * active (non-archived) accounts, idempotency key, and writes audit event.
   */
  async postJournal(params: {
    readonly bookId: string;
    readonly kind: TransactionKind;
    readonly localDate: string;
    readonly primaryCurrency: string;
    readonly totalAmountMinor: MinorUnits;
    readonly postings: readonly PostingDraft[];
    readonly splits?: readonly SplitDraft[];
    readonly tagIds?: readonly string[];
    readonly note?: string | null;
    readonly source?: TransactionSource;
    readonly externalKey?: string | null;
    readonly payeeId?: string | null;
    readonly refundOfId?: string | null;
    readonly reversalOfId?: string | null;
    readonly reversalOfEntryId?: string | null;
    readonly afterInsertInTx?: (tx: SqlExecutor, posted: PostedTransactionResult) => Promise<void>;
  }): Promise<PostedTransactionResult> {
    assertBalancedPostings(params.postings);
    const total = assertNonNegativeMinor(params.totalAmountMinor, 'totalAmountMinor');
    if (params.splits && params.splits.length > 0) {
      assertSplitsMatchTotal(total, params.splits);
    }

    const now = this.clock.nowIso();
    const source = params.source ?? 'MANUAL';
    const txnId = this.ids.next('txn');
    const entryId = this.ids.next('je');

    return this.driver.transaction(async (tx) => {
      const book = await this.assertBookExists(tx, params.bookId);

      if (params.externalKey) {
        const dup = await tx.get<{ id: string }>(
          'SELECT id FROM financial_transactions WHERE book_id = ? AND source = ? AND external_key = ?',
          [params.bookId, source, params.externalKey],
        );
        if (dup) {
          throw new DomainError(
            'DUPLICATE_EXTERNAL_KEY',
            `Transaction with external key "${params.externalKey}" already exists`,
          );
        }
      }

      // Verify every referenced account exists and is NOT archived (unless posting a reversal of historical entry).
      for (const line of params.postings) {
        const acct = await this.getAccountOrThrow(tx, params.bookId, line.accountId);
        if (acct.archivedAtUtc !== null && params.kind !== 'REVERSAL') {
          throw new DomainError(
            'ACCOUNT_ARCHIVED',
            `Account "${acct.nameEn}" is archived and cannot accept new transactions`,
          );
        }
        if (acct.currencyCode !== line.currencyCode && acct.systemRole === null) {
          throw new DomainError(
            'CURRENCY_MISMATCH',
            `Posting currency ${line.currencyCode} does not match account currency ${acct.currencyCode}`,
          );
        }
      }

      const cleanNote = params.note?.trim() ? params.note.trim() : null;
      const normNote = cleanNote ? normalizeSearchText(cleanNote) : null;

      await tx.run(
        `INSERT INTO financial_transactions (
          id, book_id, kind, status, local_date, occurred_at_utc, timezone, primary_currency,
          total_amount_minor, payee_id, note, normalized_note, source, external_key,
          reversal_of_id, refund_of_id, revision, is_reconciled, created_at_utc
        ) VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`,
        [
          txnId,
          params.bookId,
          params.kind,
          params.localDate,
          now,
          book.timezone,
          params.primaryCurrency,
          total,
          params.payeeId ?? null,
          cleanNote,
          normNote,
          source,
          params.externalKey ?? null,
          params.reversalOfId ?? null,
          params.refundOfId ?? null,
          now,
        ],
      );

      await tx.run(
        `INSERT INTO journal_entries (
          id, book_id, transaction_id, entry_date, posted_at_utc, reporting_currency,
          status, reversal_of_entry_id
        ) VALUES (?, ?, ?, ?, ?, ?, 'POSTED', ?)`,
        [
          entryId,
          params.bookId,
          txnId,
          params.localDate,
          now,
          book.reporting_currency,
          params.reversalOfEntryId ?? null,
        ],
      );

      for (let i = 0; i < params.postings.length; i += 1) {
        const line = params.postings[i]!;
        await tx.run(
          `INSERT INTO journal_postings (
            id, entry_id, ordinal, account_id, currency_code, native_amount_minor,
            book_amount_minor, fx_rate_decimal, category_id, person_id, memo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            this.ids.next('jp'),
            entryId,
            i,
            line.accountId,
            line.currencyCode,
            line.nativeAmountMinor,
            line.bookAmountMinor,
            line.fxRateDecimal,
            line.categoryId ?? null,
            line.personId ?? null,
            line.memo ?? null,
          ],
        );
      }

      if (params.splits && params.splits.length > 0) {
        for (let i = 0; i < params.splits.length; i += 1) {
          const split = params.splits[i]!;
          await tx.run(
            `INSERT INTO transaction_splits (
              id, transaction_id, ordinal, amount_minor, category_id, person_id, project_id, memo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              this.ids.next('spl'),
              txnId,
              i,
              split.amountMinor,
              split.categoryId ?? null,
              split.personId ?? null,
              split.projectId ?? null,
              split.memo ?? null,
            ],
          );
        }
      }

      if (params.tagIds && params.tagIds.length > 0) {
        const uniqueTags = [...new Set(params.tagIds)];
        for (const tagId of uniqueTags) {
          await tx.run('INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)', [
            txnId,
            tagId,
          ]);
        }
      }

      await this.recordAudit(tx, params.bookId, 'financial_transaction', txnId, 'POST', null, {
        kind: params.kind,
        totalAmountMinor: total,
        primaryCurrency: params.primaryCurrency,
        journalEntryId: entryId,
      });

      const posted: PostedTransactionResult = {
        transactionId: txnId,
        journalEntryId: entryId,
        postingCount: params.postings.length,
      };

      if (params.afterInsertInTx) {
        await params.afterInsertInTx(tx, posted);
      }

      return posted;
    });
  }

  /**
   * Append-only reversal: never deletes posted history. Marks original POSTED -> REVERSED
   * and atomically posts exact negated lines linked via reversal_of_id/reversal_of_entry_id (T47).
   */
  async reverseTransaction(
    bookId: string,
    transactionId: string,
    reason = 'reversed by user',
  ): Promise<PostedTransactionResult> {
    return this.writeFlight.run(async () => {
      const now = this.clock.nowIso();
      return this.driver.transaction(async (tx) => {
        const origTxn = await tx.get<{
          id: string;
          status: string;
          local_date: string;
          primary_currency: string;
          total_amount_minor: number;
          timezone: string;
        }>(
          `SELECT id, status, local_date, primary_currency, total_amount_minor, timezone
           FROM financial_transactions WHERE id = ? AND book_id = ?`,
          [transactionId, bookId],
        );
        if (!origTxn) {
          throw new DomainError('TRANSACTION_NOT_FOUND', `Transaction not found: ${transactionId}`);
        }
        if (origTxn.status === 'REVERSED') {
          throw new DomainError(
            'TRANSACTION_ALREADY_REVERSED',
            `Transaction ${transactionId} has already been reversed`,
          );
        }

        const origEntry = await tx.get<{ id: string; reporting_currency: string; status: string }>(
          'SELECT id, reporting_currency, status FROM journal_entries WHERE transaction_id = ?',
          [transactionId],
        );
        if (!origEntry) {
          throw new DomainError('TRANSACTION_NOT_FOUND', `Journal entry missing for ${transactionId}`);
        }

        const origPostings = await tx.all<{
          account_id: string;
          currency_code: string;
          native_amount_minor: number;
          book_amount_minor: number;
          fx_rate_decimal: string;
          category_id: string | null;
          person_id: string | null;
          memo: string | null;
        }>(
          `SELECT account_id, currency_code, native_amount_minor, book_amount_minor,
                  fx_rate_decimal, category_id, person_id, memo
           FROM journal_postings WHERE entry_id = ? ORDER BY ordinal ASC`,
          [origEntry.id],
        );

        const reversalPostings = buildReversalPostings(
          origPostings.map((p) => ({
            accountId: p.account_id,
            currencyCode: p.currency_code,
            nativeAmountMinor: p.native_amount_minor,
            bookAmountMinor: p.book_amount_minor,
            fxRateDecimal: p.fx_rate_decimal,
            categoryId: p.category_id,
            personId: p.person_id,
            memo: p.memo,
          })),
        );

        await tx.run(
          "UPDATE financial_transactions SET status = 'REVERSED', revision = revision + 1 WHERE id = ?",
          [transactionId],
        );
        await tx.run("UPDATE journal_entries SET status = 'REVERSED' WHERE id = ?", [origEntry.id]);

        const revTxnId = this.ids.next('txn');
        const revEntryId = this.ids.next('je');
        const cleanNote = `Reversal: ${reason}`;

        await tx.run(
          `INSERT INTO financial_transactions (
            id, book_id, kind, status, local_date, occurred_at_utc, timezone, primary_currency,
            total_amount_minor, note, normalized_note, source, reversal_of_id, revision, is_reconciled, created_at_utc
          ) VALUES (?, ?, 'REVERSAL', 'POSTED', ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, 1, 0, ?)`,
          [
            revTxnId,
            bookId,
            origTxn.local_date,
            now,
            origTxn.timezone,
            origTxn.primary_currency,
            origTxn.total_amount_minor,
            cleanNote,
            normalizeSearchText(cleanNote),
            transactionId,
            now,
          ],
        );

        await tx.run(
          `INSERT INTO journal_entries (
            id, book_id, transaction_id, entry_date, posted_at_utc, reporting_currency,
            status, reversal_of_entry_id
          ) VALUES (?, ?, ?, ?, ?, ?, 'POSTED', ?)`,
          [
            revEntryId,
            bookId,
            revTxnId,
            origTxn.local_date,
            now,
            origEntry.reporting_currency,
            origEntry.id,
          ],
        );

        for (let i = 0; i < reversalPostings.length; i += 1) {
          const line = reversalPostings[i]!;
          await tx.run(
            `INSERT INTO journal_postings (
              id, entry_id, ordinal, account_id, currency_code, native_amount_minor,
              book_amount_minor, fx_rate_decimal, category_id, person_id, memo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              this.ids.next('jp'),
              revEntryId,
              i,
              line.accountId,
              line.currencyCode,
              line.nativeAmountMinor,
              line.bookAmountMinor,
              line.fxRateDecimal,
              line.categoryId ?? null,
              line.personId ?? null,
              line.memo ?? null,
            ],
          );
        }

        await this.recordAudit(
          tx,
          bookId,
          'financial_transaction',
          transactionId,
          'REVERSE',
          { status: 'POSTED' },
          { status: 'REVERSED', reversalTransactionId: revTxnId },
          reason,
        );

        return {
          transactionId: revTxnId,
          journalEntryId: revEntryId,
          postingCount: reversalPostings.length,
        };
      });
    });
  }

  /**
   * Derives native balance directly from `journal_postings` (never a mutable cached column).
   * For ASSET/EXPENSE (debit-normal): positive = balance.
   * For LIABILITY/EQUITY/INCOME (credit-normal): positive returned magnitude = -sum(debit-credit).
   */
  async getAccountNativeBalanceMinor(bookId: string, accountId: string): Promise<MinorUnits> {
    const row = await this.driver.get<{ account_class: AccountClass; raw_sum: number | null }>(
      `SELECT a.account_class, COALESCE(SUM(jp.native_amount_minor), 0) AS raw_sum
       FROM accounts a
       LEFT JOIN journal_postings jp ON jp.account_id = a.id
       WHERE a.id = ? AND a.book_id = ?
       GROUP BY a.id`,
      [accountId, bookId],
    );
    if (!row) {
      throw new DomainError('ACCOUNT_NOT_FOUND', `Account not found: ${accountId}`);
    }
    const raw = row.raw_sum ?? 0;
    if (row.account_class === 'ASSET' || row.account_class === 'EXPENSE') {
      return raw;
    }
    return negateMinor(raw);
  }

  /**
   * Computes non-overlapping liquidity, savings, receivables, custody, restricted rewards,
   * liabilities, and net worth in book reporting currency (Master Spec §2.1).
   */
  async getBookBalancesSummary(bookId: string): Promise<BookBalancesSummary> {
    const book = await this.driver.get<{ reporting_currency: string }>(
      'SELECT reporting_currency FROM books WHERE id = ?',
      [bookId],
    );
    if (!book) throw new DomainError('BOOK_NOT_FOUND', `Book not found: ${bookId}`);

    const rows = await this.driver.all<{
      account_class: AccountClass;
      liquidity_class: LiquidityClass;
      include_in_net_worth: number;
      book_sum: number;
    }>(
      `SELECT a.account_class, a.liquidity_class, a.include_in_net_worth,
              COALESCE(SUM(jp.book_amount_minor), 0) AS book_sum
       FROM accounts a
       LEFT JOIN journal_postings jp ON jp.account_id = a.id
       WHERE a.book_id = ? AND a.system_role IS NULL
       GROUP BY a.id`,
      [bookId],
    );

    let availableLiquid = 0;
    let allocatedSavings = 0;
    let receivables = 0;
    let custody = 0;
    let restrictedRewards = 0;
    let liabilities = 0;
    let grossNetWorthAssets = 0;

    for (const r of rows) {
      if (r.account_class === 'LIABILITY') {
        const liabilityMag = negateMinor(r.book_sum);
        liabilities = addMinor(liabilities, liabilityMag);
        continue;
      }
      if (r.account_class === 'ASSET') {
        switch (r.liquidity_class) {
          case 'LIQUID':
            availableLiquid = addMinor(availableLiquid, r.book_sum);
            break;
          case 'ALLOCATED_SAVINGS':
            allocatedSavings = addMinor(allocatedSavings, r.book_sum);
            break;
          case 'RECEIVABLE':
            receivables = addMinor(receivables, r.book_sum);
            break;
          case 'CUSTODY':
            custody = addMinor(custody, r.book_sum);
            break;
          case 'RESTRICTED':
            restrictedRewards = addMinor(restrictedRewards, r.book_sum);
            break;
          case 'LIABILITY':
          case 'SYSTEM':
            break;
        }
        if (r.include_in_net_worth === 1 && r.liquidity_class !== 'CUSTODY') {
          grossNetWorthAssets = addMinor(grossNetWorthAssets, r.book_sum);
        }
      }
    }

    return {
      bookCurrency: book.reporting_currency,
      availableLiquidMinor: availableLiquid,
      allocatedSavingsMinor: allocatedSavings,
      receivablesMinor: receivables,
      custodyMinor: custody,
      restrictedRewardsMinor: restrictedRewards,
      liabilitiesMinor: liabilities,
      grossNetWorthAssetsMinor: grossNetWorthAssets,
      netWorthMinor: subtractMinor(grossNetWorthAssets, liabilities),
    };
  }

  /**
   * Computes gross income, gross expense, and net income strictly from INCOME_CONTROL
   * and EXPENSE_CONTROL postings in book reporting currency (never counting opening
   * balances, transfers, debt principals, or shared-bill receivables).
   *
   * Optional filters mirror `queryLedgerRegister` so Finance's Period Summary Strip
   * and Reports always share the exact same single source of truth (B-018 / §11 / U22).
   */
  async getPeriodIncomeExpenseSummary(
    bookId: string,
    fromDate: string,
    toDate: string,
    filters?: {
      readonly accountId?: string | null;
      readonly categoryId?: string | null;
      readonly tagId?: string | null;
      readonly kind?: TransactionKind | null;
      readonly query?: string | null;
    },
  ): Promise<PeriodIncomeExpenseSummary> {
    const book = await this.driver.get<{ reporting_currency: string }>(
      'SELECT reporting_currency FROM books WHERE id = ?',
      [bookId],
    );
    if (!book) throw new DomainError('BOOK_NOT_FOUND', `Book not found: ${bookId}`);

    const clauses: string[] = [
      'je.book_id = ?',
      'je.entry_date >= ?',
      'je.entry_date <= ?',
      "a.system_role IN ('INCOME_CONTROL', 'EXPENSE_CONTROL')",
    ];
    const params: (string | number)[] = [bookId, fromDate, toDate];

    if (filters?.accountId) {
      clauses.push(
        `EXISTS (
          SELECT 1 FROM journal_postings jp_acc
          WHERE jp_acc.entry_id = je.id AND jp_acc.account_id = ?
        )`,
      );
      params.push(filters.accountId);
    }
    if (filters?.categoryId) {
      clauses.push(
        `jp.category_id IN (SELECT id FROM categories WHERE id = ? OR parent_id = ?)`,
      );
      params.push(filters.categoryId, filters.categoryId);
    }
    if (filters?.tagId) {
      clauses.push(
        `EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = je.transaction_id AND tt.tag_id = ?)`,
      );
      params.push(filters.tagId);
    }
    if (filters?.kind) {
      clauses.push('ft.kind = ?');
      params.push(filters.kind);
    }
    const cleanQuery = filters?.query?.trim();
    if (cleanQuery) {
      const norm = normalizeSearchText(cleanQuery);
      const rawLower = cleanQuery.toLowerCase();
      const pattern = `%${norm}%`;
      const rawPattern = `%${rawLower}%`;
      const numericClean = cleanQuery.replace(/,/g, '');
      const numericVal = /^\d+(\.\d{1,2})?$/.test(numericClean)
        ? Math.round(Number.parseFloat(numericClean) * 100)
        : null;

      const qParts = [
        `ft.normalized_note LIKE ?`,
        `LOWER(COALESCE(ft.note, '')) LIKE ?`,
        `EXISTS (
          SELECT 1 FROM journal_postings jp_c
          LEFT JOIN categories c ON c.id = jp_c.category_id
          LEFT JOIN categories pc ON pc.id = c.parent_id
          WHERE jp_c.entry_id = je.id
            AND (LOWER(COALESCE(c.name_en, '')) LIKE ? OR LOWER(COALESCE(c.name_ar, '')) LIKE ?
                 OR LOWER(COALESCE(pc.name_en, '')) LIKE ? OR LOWER(COALESCE(pc.name_ar, '')) LIKE ?)
        )`,
        `EXISTS (
          SELECT 1 FROM people p
          WHERE p.id = ft.payee_id
            AND (p.normalized_name LIKE ? OR LOWER(p.name) LIKE ?)
        )`,
      ];
      params.push(pattern, rawPattern, rawPattern, rawPattern, rawPattern, rawPattern, pattern, rawPattern);
      if (numericVal !== null) {
        qParts.push('ft.total_amount_minor = ?');
        params.push(numericVal);
      }
      clauses.push(`(${qParts.join(' OR ')})`);
    }

    const rows = await this.driver.all<{ system_role: SystemAccountRole; book_sum: number }>(
      `SELECT a.system_role, COALESCE(SUM(jp.book_amount_minor), 0) AS book_sum
       FROM journal_postings jp
       JOIN journal_entries je ON je.id = jp.entry_id
       JOIN financial_transactions ft ON ft.id = je.transaction_id
       JOIN accounts a ON a.id = jp.account_id
       WHERE ${clauses.join(' AND ')}
       GROUP BY a.system_role`,
      params,
    );

    let grossIncome = 0;
    let grossExpense = 0;
    for (const r of rows) {
      if (r.system_role === 'INCOME_CONTROL') {
        grossIncome = negateMinor(r.book_sum);
      } else if (r.system_role === 'EXPENSE_CONTROL') {
        grossExpense = r.book_sum;
      }
    }

    return {
      bookCurrency: book.reporting_currency,
      grossIncomeMinor: grossIncome,
      grossExpenseMinor: grossExpense,
      netIncomeMinor: subtractMinor(grossIncome, grossExpense),
    };
  }

  /**
   * Queries distinct posted transactions by multiple tags (OR / AND) without duplicating
   * transaction totals when a transaction carries multiple matching tags (T39).
   */
  async queryTransactionsByTags(
    bookId: string,
    tagIds: readonly string[],
    mode: 'OR' | 'AND',
  ): Promise<{ readonly transactions: readonly TaggedTransactionRow[]; readonly totalMinor: MinorUnits }> {
    const uniqueTags = [...new Set(tagIds)];
    if (uniqueTags.length === 0) {
      return { transactions: [], totalMinor: 0 };
    }
    const placeholders = uniqueTags.map(() => '?').join(', ');
    const sql =
      mode === 'OR'
        ? `SELECT DISTINCT ft.id, ft.kind, ft.local_date, ft.total_amount_minor, ft.primary_currency, ft.note
           FROM financial_transactions ft
           JOIN transaction_tags tt ON tt.transaction_id = ft.id
           WHERE ft.book_id = ? AND ft.status = 'POSTED' AND tt.tag_id IN (${placeholders})
           ORDER BY ft.local_date DESC, ft.id ASC`
        : `SELECT ft.id, ft.kind, ft.local_date, ft.total_amount_minor, ft.primary_currency, ft.note
           FROM financial_transactions ft
           JOIN transaction_tags tt ON tt.transaction_id = ft.id
           WHERE ft.book_id = ? AND ft.status = 'POSTED' AND tt.tag_id IN (${placeholders})
           GROUP BY ft.id
           HAVING COUNT(DISTINCT tt.tag_id) = ?
           ORDER BY ft.local_date DESC, ft.id ASC`;

    const params =
      mode === 'OR' ? [bookId, ...uniqueTags] : [bookId, ...uniqueTags, uniqueTags.length];
    const rows = await this.driver.all<{
      id: string;
      kind: TransactionKind;
      local_date: string;
      total_amount_minor: number;
      primary_currency: string;
      note: string | null;
    }>(sql, params);

    const transactions: TaggedTransactionRow[] = rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      localDate: r.local_date,
      totalAmountMinor: r.total_amount_minor,
      primaryCurrency: r.primary_currency,
      note: r.note,
    }));

    let totalMinor = 0;
    for (const t of transactions) {
      totalMinor = addMinor(totalMinor, t.totalAmountMinor);
    }
    return { transactions, totalMinor };
  }

  /**
   * Verifies whole-database double-entry balance across EVERY posted journal entry.
   * Used by tests, diagnostics, and pre-swap backup/restore verification.
   */
  async verifyAllJournalsBalanced(): Promise<{ readonly ok: boolean; readonly unbalancedEntryIds: readonly string[] }> {
    const rows = await this.driver.all<{ entry_id: string; sum_book: number; line_count: number }>(
      `SELECT je.id AS entry_id,
              COALESCE(SUM(jp.book_amount_minor), 0) AS sum_book,
              COUNT(jp.id) AS line_count
       FROM journal_entries je
       LEFT JOIN journal_postings jp ON jp.entry_id = je.id
       GROUP BY je.id
       HAVING sum_book <> 0 OR line_count < 2`,
    );
    return {
      ok: rows.length === 0,
      unbalancedEntryIds: rows.map((r) => r.entry_id),
    };
  }

  async getCategoryExpenseTotalMinor(bookId: string, categoryId: string): Promise<MinorUnits> {
    const row = await this.driver.get<{ total: number }>(
      `SELECT COALESCE(SUM(jp.book_amount_minor), 0) AS total
       FROM journal_postings jp
       JOIN journal_entries je ON je.id = jp.entry_id
       JOIN accounts a ON a.id = jp.account_id
       WHERE je.book_id = ? AND a.system_role = 'EXPENSE_CONTROL' AND jp.category_id = ?`,
      [bookId, categoryId],
    );
    return row?.total ?? 0;
  }

  /**
   * Public accessor for canonical system control accounts (used by Refund, Reconciliation, etc.).
   */
  async getOrCreateSystemAccountId(
    bookId: string,
    role: SystemAccountRole,
    currencyCode: string,
  ): Promise<string> {
    return this.getSystemAccountId(bookId, role, currencyCode);
  }

  /**
   * Bilingual normalized search & filter over transactions (F10).
   * Matches Arabic/English notes, transaction kind, or category names without duplicating totals.
   */
  async searchTransactions(
    bookId: string,
    options?: {
      readonly query?: string;
      readonly kind?: TransactionKind;
      readonly includeReversed?: boolean;
      readonly limit?: number;
    },
  ): Promise<
    readonly {
      readonly id: string;
      readonly kind: TransactionKind;
      readonly status: 'POSTED' | 'REVERSED' | 'VOIDED';
      readonly localDate: string;
      readonly primaryCurrency: string;
      readonly totalAmountMinor: MinorUnits;
      readonly note: string | null;
      readonly reversalOfId: string | null;
      readonly refundOfId: string | null;
    }[]
  > {
    const clauses = ['ft.book_id = ?'];
    const params: (string | number)[] = [bookId];

    if (options?.kind) {
      clauses.push('ft.kind = ?');
      params.push(options.kind);
    }
    if (!options?.includeReversed) {
      clauses.push("ft.status = 'POSTED'");
    }
    const cleanQuery = options?.query?.trim();
    if (cleanQuery) {
      const norm = normalizeSearchText(cleanQuery);
      clauses.push(
        `(ft.normalized_note LIKE ? OR LOWER(COALESCE(ft.note, '')) LIKE ? OR EXISTS (
          SELECT 1 FROM journal_entries je
          JOIN journal_postings jp ON jp.entry_id = je.id
          LEFT JOIN categories c ON c.id = jp.category_id
          WHERE je.transaction_id = ft.id
            AND (LOWER(COALESCE(c.name_en, '')) LIKE ? OR LOWER(COALESCE(c.name_ar, '')) LIKE ?)
        ))`,
      );
      const pattern = `%${norm}%`;
      const rawPattern = `%${cleanQuery.toLowerCase()}%`;
      params.push(pattern, rawPattern, rawPattern, rawPattern);
    }

    const limit = Math.max(1, Math.min(options?.limit ?? 100, 500));
    params.push(limit);

    const rows = await this.driver.all<{
      id: string;
      kind: TransactionKind;
      status: 'POSTED' | 'REVERSED' | 'VOIDED';
      local_date: string;
      primary_currency: string;
      total_amount_minor: number;
      note: string | null;
      reversal_of_id: string | null;
      refund_of_id: string | null;
    }>(
      `SELECT ft.id, ft.kind, ft.status, ft.local_date, ft.primary_currency,
              ft.total_amount_minor, ft.note, ft.reversal_of_id, ft.refund_of_id
       FROM financial_transactions ft
       WHERE ${clauses.join(' AND ')}
       ORDER BY ft.local_date DESC, ft.created_at_utc DESC
       LIMIT ?`,
      params,
    );

    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      localDate: r.local_date,
      primaryCurrency: r.primary_currency,
      totalAmountMinor: r.total_amount_minor,
      note: r.note,
      reversalOfId: r.reversal_of_id,
      refundOfId: r.refund_of_id,
    }));
  }

  async listCategories(
    bookId: string,
    kind?: 'EXPENSE' | 'INCOME',
  ): Promise<
    readonly {
      readonly id: string;
      readonly parentId: string | null;
      readonly kind: 'EXPENSE' | 'INCOME';
      readonly nameEn: string;
      readonly nameAr: string;
    }[]
  > {
    const rows = kind
      ? await this.driver.all<{
          id: string;
          parent_id: string | null;
          kind: 'EXPENSE' | 'INCOME';
          name_en: string;
          name_ar: string;
        }>(
          `SELECT id, parent_id, kind, name_en, name_ar
           FROM categories
           WHERE book_id = ? AND kind = ? AND archived_at_utc IS NULL
           ORDER BY sort_order ASC, name_en ASC`,
          [bookId, kind],
        )
      : await this.driver.all<{
          id: string;
          parent_id: string | null;
          kind: 'EXPENSE' | 'INCOME';
          name_en: string;
          name_ar: string;
        }>(
          `SELECT id, parent_id, kind, name_en, name_ar
           FROM categories
           WHERE book_id = ? AND archived_at_utc IS NULL
           ORDER BY kind ASC, sort_order ASC, name_en ASC`,
          [bookId],
        );

    return rows.map((r) => ({
      id: r.id,
      parentId: r.parent_id,
      kind: r.kind,
      nameEn: r.name_en,
      nameAr: r.name_ar,
    }));
  }

  async listTags(bookId: string): Promise<
    readonly { readonly id: string; readonly nameEn: string; readonly nameAr: string }[]
  > {
    const rows = await this.driver.all<{ id: string; name_en: string; name_ar: string }>(
      `SELECT id, name_en, name_ar FROM tags WHERE book_id = ? AND archived_at_utc IS NULL ORDER BY name_en ASC`,
      [bookId],
    );
    return rows.map((r) => ({ id: r.id, nameEn: r.name_en, nameAr: r.name_ar }));
  }

  /**
   * Lists all active non-system user accounts with their exact ledger-derived native balances.
   */
  async listAccountsWithBalances(bookId: string): Promise<
    readonly (AccountRecord & { readonly nativeBalanceMinor: MinorUnits })[]
  > {
    const active = await this.listActiveAccounts(bookId);
    const out: (AccountRecord & { readonly nativeBalanceMinor: MinorUnits })[] = [];
    for (const acc of active) {
      const nativeBalanceMinor = await this.getAccountNativeBalanceMinor(bookId, acc.id);
      out.push({ ...acc, nativeBalanceMinor });
    }
    return out;
  }

  /**
   * Archives a category without deleting it so all historical transactions remain intact (F03 / T16).
   */
  async archiveCategory(bookId: string, categoryId: string): Promise<void> {
    const existing = await this.driver.get<{ id: string; name_en: string }>(
      'SELECT id, name_en FROM categories WHERE id = ? AND book_id = ?',
      [categoryId, bookId],
    );
    if (!existing) {
      throw new DomainError('CATEGORY_NOT_FOUND', `Category not found: ${categoryId}`);
    }
    const now = this.clock.nowIso();
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE categories SET archived_at_utc = ? WHERE id = ? AND book_id = ?', [
        now,
        categoryId,
        bookId,
      ]);
      await this.recordAudit(tx, bookId, 'category', categoryId, 'ARCHIVE', { nameEn: existing.name_en }, { archivedAtUtc: now });
    });
  }

  /**
   * Single-source-of-truth monthly/filtered Transaction Register (UX-12, U16, U17, U21).
   *
   * Returns strictly ONE row per financial transaction (never duplicating multi-posting rows),
   * enriched with account(s), category + parent category, split flag, person, and tags.
   */
  async queryLedgerRegister(
    bookId: string,
    options?: {
      readonly fromDate?: string;
      readonly toDate?: string;
      readonly accountId?: string;
      readonly kind?: TransactionKind;
      readonly categoryId?: string;
      readonly tagId?: string;
      readonly personId?: string;
      readonly query?: string;
      readonly includeReversed?: boolean;
      readonly limit?: number;
      readonly offset?: number;
    },
  ): Promise<{
    readonly items: readonly {
      readonly id: string;
      readonly kind: TransactionKind;
      readonly status: 'POSTED' | 'REVERSED' | 'VOIDED';
      readonly source: TransactionSource;
      readonly localDate: string;
      readonly primaryCurrency: string;
      readonly totalAmountMinor: MinorUnits;
      readonly note: string | null;
      readonly reversalOfId: string | null;
      readonly refundOfId: string | null;
      readonly accountId: string | null;
      readonly accountNameEn: string | null;
      readonly accountNameAr: string | null;
      readonly destinationAccountId: string | null;
      readonly destinationAccountNameEn: string | null;
      readonly destinationAccountNameAr: string | null;
      readonly categoryId: string | null;
      readonly categoryNameEn: string | null;
      readonly categoryNameAr: string | null;
      readonly parentCategoryId: string | null;
      readonly parentCategoryNameEn: string | null;
      readonly parentCategoryNameAr: string | null;
      readonly isSplit: boolean;
      readonly personId: string | null;
      readonly personName: string | null;
      readonly tags: readonly { readonly id: string; readonly nameEn: string; readonly nameAr: string }[];
    }[];
    readonly totalCount: number;
  }> {
    const clauses: string[] = ['ft.book_id = ?'];
    const params: (string | number)[] = [bookId];

    if (!options?.includeReversed) {
      clauses.push("ft.status = 'POSTED'");
    }
    if (options?.fromDate) {
      clauses.push('ft.local_date >= ?');
      params.push(options.fromDate);
    }
    if (options?.toDate) {
      clauses.push('ft.local_date <= ?');
      params.push(options.toDate);
    }
    if (options?.kind) {
      clauses.push('ft.kind = ?');
      params.push(options.kind);
    }
    if (options?.accountId) {
      clauses.push(
        `EXISTS (
          SELECT 1 FROM journal_entries je
          JOIN journal_postings jp ON jp.entry_id = je.id
          WHERE je.transaction_id = ft.id AND jp.account_id = ?
        )`,
      );
      params.push(options.accountId);
    }
    if (options?.categoryId) {
      clauses.push(
        `EXISTS (
          SELECT 1 FROM journal_entries je
          JOIN journal_postings jp ON jp.entry_id = je.id
          WHERE je.transaction_id = ft.id
            AND jp.category_id IN (SELECT id FROM categories WHERE id = ? OR parent_id = ?)
        )`,
      );
      params.push(options.categoryId, options.categoryId);
    }
    if (options?.tagId) {
      clauses.push(
        `EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = ft.id AND tt.tag_id = ?)`,
      );
      params.push(options.tagId);
    }
    if (options?.personId) {
      clauses.push(
        `(ft.payee_id = ? OR EXISTS (
          SELECT 1 FROM journal_entries je
          JOIN journal_postings jp ON jp.entry_id = je.id
          WHERE je.transaction_id = ft.id AND jp.person_id = ?
        ))`,
      );
      params.push(options.personId, options.personId);
    }

    const cleanQuery = options?.query?.trim();
    if (cleanQuery) {
      const norm = normalizeSearchText(cleanQuery);
      const rawLower = cleanQuery.toLowerCase();
      const pattern = `%${norm}%`;
      const rawPattern = `%${rawLower}%`;
      const numericClean = cleanQuery.replace(/,/g, '');
      const numericVal = /^\d+(\.\d{1,2})?$/.test(numericClean)
        ? Math.round(Number.parseFloat(numericClean) * 100)
        : null;

      const qParts = [
        `ft.normalized_note LIKE ?`,
        `LOWER(COALESCE(ft.note, '')) LIKE ?`,
        `EXISTS (
          SELECT 1 FROM journal_entries je
          JOIN journal_postings jp ON jp.entry_id = je.id
          LEFT JOIN categories c ON c.id = jp.category_id
          LEFT JOIN categories pc ON pc.id = c.parent_id
          WHERE je.transaction_id = ft.id
            AND (LOWER(COALESCE(c.name_en, '')) LIKE ? OR LOWER(COALESCE(c.name_ar, '')) LIKE ?
                 OR LOWER(COALESCE(pc.name_en, '')) LIKE ? OR LOWER(COALESCE(pc.name_ar, '')) LIKE ?)
        )`,
        `EXISTS (
          SELECT 1 FROM people p
          WHERE p.id = ft.payee_id
            AND (p.normalized_name LIKE ? OR LOWER(p.name) LIKE ?)
        )`,
      ];
      params.push(pattern, rawPattern, rawPattern, rawPattern, rawPattern, rawPattern, pattern, rawPattern);
      if (numericVal !== null) {
        qParts.push('ft.total_amount_minor = ?');
        params.push(numericVal);
      }
      clauses.push(`(${qParts.join(' OR ')})`);
    }

    const whereSql = clauses.join(' AND ');
    const countRow = await this.driver.get<{ total: number }>(
      `SELECT COUNT(*) AS total FROM financial_transactions ft WHERE ${whereSql}`,
      params,
    );
    const totalCount = countRow?.total ?? 0;

    const limit = Math.max(1, Math.min(options?.limit ?? 200, 1000));
    const offset = Math.max(0, options?.offset ?? 0);

    const rows = await this.driver.all<{
      id: string;
      kind: TransactionKind;
      status: 'POSTED' | 'REVERSED' | 'VOIDED';
      source: TransactionSource;
      local_date: string;
      primary_currency: string;
      total_amount_minor: number;
      note: string | null;
      reversal_of_id: string | null;
      refund_of_id: string | null;
      payee_id: string | null;
      person_name: string | null;
    }>(
      `SELECT ft.id, ft.kind, ft.status, ft.source, ft.local_date, ft.primary_currency,
              ft.total_amount_minor, ft.note, ft.reversal_of_id, ft.refund_of_id,
              ft.payee_id, p.name AS person_name
       FROM financial_transactions ft
       LEFT JOIN people p ON p.id = ft.payee_id
       WHERE ${whereSql}
       ORDER BY ft.local_date DESC, ft.created_at_utc DESC, ft.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    const items = [];
    for (const r of rows) {
      const postings = await this.driver.all<{
        account_id: string;
        account_name_en: string;
        account_name_ar: string;
        system_role: string | null;
        native_amount_minor: number;
        category_id: string | null;
        cat_name_en: string | null;
        cat_name_ar: string | null;
        parent_cat_id: string | null;
        parent_cat_en: string | null;
        parent_cat_ar: string | null;
      }>(
        `SELECT jp.account_id, a.name_en AS account_name_en, a.name_ar AS account_name_ar,
                a.system_role, jp.native_amount_minor, jp.category_id,
                c.name_en AS cat_name_en, c.name_ar AS cat_name_ar,
                pc.id AS parent_cat_id, pc.name_en AS parent_cat_en, pc.name_ar AS parent_cat_ar
         FROM journal_entries je
         JOIN journal_postings jp ON jp.entry_id = je.id
         JOIN accounts a ON a.id = jp.account_id
         LEFT JOIN categories c ON c.id = jp.category_id
         LEFT JOIN categories pc ON pc.id = c.parent_id
         WHERE je.transaction_id = ?
         ORDER BY jp.ordinal ASC`,
        [r.id],
      );

      const userPostings = postings.filter((p) => p.system_role === null);
      const outflowAcct = userPostings.find((p) => p.native_amount_minor < 0) ?? userPostings[0] ?? null;
      const inflowAcct = userPostings.find((p) => p.native_amount_minor > 0) ?? null;

      let primaryAcct = outflowAcct;
      let destAcct: typeof outflowAcct = null;
      if (r.kind === 'TRANSFER') {
        primaryAcct = outflowAcct;
        destAcct = inflowAcct && inflowAcct.account_id !== outflowAcct?.account_id ? inflowAcct : null;
      } else if (r.kind === 'INCOME' || r.kind === 'REFUND' || r.kind === 'OPENING' || r.kind === 'PAY_RECEIPT') {
        primaryAcct = inflowAcct ?? outflowAcct;
      }

      const catPostings = postings.filter((p) => p.category_id !== null);
      const distinctCatIds = new Set(catPostings.map((p) => p.category_id!));
      const firstCat = catPostings[0] ?? null;

      const tagRows = await this.driver.all<{ id: string; name_en: string; name_ar: string }>(
        `SELECT t.id, t.name_en, t.name_ar
         FROM transaction_tags tt
         JOIN tags t ON t.id = tt.tag_id
         WHERE tt.transaction_id = ?
         ORDER BY t.name_en ASC`,
        [r.id],
      );

      items.push({
        id: r.id,
        kind: r.kind,
        status: r.status,
        source: r.source,
        localDate: r.local_date,
        primaryCurrency: r.primary_currency,
        totalAmountMinor: r.total_amount_minor,
        note: r.note,
        reversalOfId: r.reversal_of_id,
        refundOfId: r.refund_of_id,
        accountId: primaryAcct?.account_id ?? null,
        accountNameEn: primaryAcct?.account_name_en ?? null,
        accountNameAr: primaryAcct?.account_name_ar ?? null,
        destinationAccountId: destAcct?.account_id ?? null,
        destinationAccountNameEn: destAcct?.account_name_en ?? null,
        destinationAccountNameAr: destAcct?.account_name_ar ?? null,
        categoryId: firstCat?.category_id ?? null,
        categoryNameEn: firstCat?.cat_name_en ?? null,
        categoryNameAr: firstCat?.cat_name_ar ?? null,
        parentCategoryId: firstCat?.parent_cat_id ?? null,
        parentCategoryNameEn: firstCat?.parent_cat_en ?? null,
        parentCategoryNameAr: firstCat?.parent_cat_ar ?? null,
        isSplit: distinctCatIds.size > 1,
        personId: r.payee_id,
        personName: r.person_name,
        tags: tagRows.map((t) => ({ id: t.id, nameEn: t.name_en, nameAr: t.name_ar })),
      });
    }

    return { items, totalCount };
  }

  private async getSystemAccountId(
    bookId: string,
    role: SystemAccountRole,
    currencyCode: string,
  ): Promise<string> {
    const existing = await this.driver.get<{ id: string }>(
      'SELECT id FROM accounts WHERE book_id = ? AND system_role = ? AND currency_code = ?',
      [bookId, role, currencyCode],
    );
    if (existing) return existing.id;

    // Auto-provision system control account for newly used currency inside atomic transaction.
    await this.driver.transaction(async (tx) => {
      await this.ensureSystemAccounts(tx, bookId, currencyCode, this.clock.nowIso());
    });
    const created = await this.driver.get<{ id: string }>(
      'SELECT id FROM accounts WHERE book_id = ? AND system_role = ? AND currency_code = ?',
      [bookId, role, currencyCode],
    );
    if (!created) {
      throw new DomainError('ACCOUNT_NOT_FOUND', `Missing system account ${role}/${currencyCode}`);
    }
    return created.id;
  }

  private async ensureSystemAccounts(
    tx: SqlExecutor,
    bookId: string,
    currencyCode: string,
    now: string,
  ): Promise<void> {
    await this.assertCurrencyExists(tx, currencyCode);
    for (const bp of SYSTEM_ACCOUNTS_BLUEPRINT) {
      const id = `sys_${bookId}_${bp.role.toLowerCase()}_${currencyCode.toLowerCase()}`;
      await tx.run(
        `INSERT OR IGNORE INTO accounts (
          id, book_id, parent_id, system_role, account_class, sub_type, liquidity_class,
          currency_code, name_en, name_ar, include_in_net_worth, is_hidden, sort_order, created_at_utc
        ) VALUES (?, ?, NULL, ?, ?, 'SYSTEM', 'SYSTEM', ?, ?, ?, 0, 1, -1, ?)`,
        [id, bookId, bp.role, bp.accountClass, currencyCode, bp.nameEn, bp.nameAr, now],
      );
    }
  }

  private async assertBookExists(
    tx: SqlExecutor,
    bookId: string,
  ): Promise<{ id: string; reporting_currency: string; timezone: string }> {
    const book = await tx.get<{ id: string; reporting_currency: string; timezone: string }>(
      'SELECT id, reporting_currency, timezone FROM books WHERE id = ?',
      [bookId],
    );
    if (!book) throw new DomainError('BOOK_NOT_FOUND', `Book not found: ${bookId}`);
    return book;
  }

  private async assertCurrencyExists(tx: SqlExecutor, code: string): Promise<void> {
    const cur = await tx.get<{ code: string }>('SELECT code FROM currencies WHERE code = ?', [code]);
    if (!cur) throw new DomainError('INVALID_CURRENCY', `Unknown currency: ${code}`);
  }

  private async getAccountOrThrow(
    tx: SqlExecutor,
    bookId: string,
    accountId: string,
  ): Promise<AccountRecord> {
    const row = await tx.get<{
      id: string;
      book_id: string;
      system_role: SystemAccountRole | null;
      account_class: AccountClass;
      sub_type: AccountSubType;
      liquidity_class: LiquidityClass;
      currency_code: string;
      name_en: string;
      name_ar: string;
      include_in_net_worth: number;
      is_hidden: number;
      archived_at_utc: string | null;
    }>(
      `SELECT id, book_id, system_role, account_class, sub_type, liquidity_class, currency_code,
              name_en, name_ar, include_in_net_worth, is_hidden, archived_at_utc
       FROM accounts WHERE id = ? AND book_id = ?`,
      [accountId, bookId],
    );
    if (!row) {
      throw new DomainError('ACCOUNT_NOT_FOUND', `Account not found: ${accountId}`);
    }
    return {
      id: row.id,
      bookId: row.book_id,
      systemRole: row.system_role,
      accountClass: row.account_class,
      subType: row.sub_type,
      liquidityClass: row.liquidity_class,
      currencyCode: row.currency_code,
      nameEn: row.name_en,
      nameAr: row.name_ar,
      includeInNetWorth: row.include_in_net_worth === 1,
      isHidden: row.is_hidden === 1,
      archivedAtUtc: row.archived_at_utc,
    };
  }

  private async recordAudit(
    tx: SqlExecutor,
    bookId: string,
    entityType: string,
    entityId: string,
    action: string,
    beforeObj: unknown,
    afterObj: unknown,
    reason?: string,
  ): Promise<void> {
    await tx.run(
      `INSERT INTO audit_events (
        id, book_id, entity_type, entity_id, action, before_json, after_json, reason, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        this.ids.next('aud'),
        bookId,
        entityType,
        entityId,
        action,
        beforeObj === null ? null : JSON.stringify(beforeObj),
        afterObj === null ? null : JSON.stringify(afterObj),
        reason ?? null,
        this.clock.nowIso(),
      ],
    );
  }
}

export function assertPositiveAmountForTests(amount: number): MinorUnits {
  return assertPositiveMinor(amount);
}
