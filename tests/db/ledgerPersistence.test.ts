import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';

describe('Phase 1 Ledger Persistence & Acceptance Tests (T01-T04, T12-T13, T15-T16, T39, T46-T47, T56, T64)', () => {
  let dir: string;
  let dbPath: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let bookId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-ledger-'));
    dbPath = join(dir, 'shiftwallet_test.db');
    driver = new BetterSqlite3Driver({ path: dbPath });
    clock = new FixedClock('2026-12-27T10:00:00.000Z');
    ids = new SequentialIdGenerator('p1');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'jest');
    ledger = new LedgerService(driver, clock, ids);
    const book = await ledger.bootstrapBook();
    bookId = book.id;
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('Seed pack is idempotent, bilingual, and inserts ZERO financial transactions in REAL DB', async () => {
    const first = await ledger.applyMoneyManagerSeedPack(bookId, 'EGP');
    expect(first.categoriesAdded).toBeGreaterThan(80);
    expect(first.tagsAdded).toBe(15);
    expect(first.accountsAdded).toBe(8);

    // Second run adds zero duplicates
    const second = await ledger.applyMoneyManagerSeedPack(bookId, 'EGP');
    expect(second).toEqual({ categoriesAdded: 0, tagsAdded: 0, accountsAdded: 0 });

    // ZERO financial transactions seeded
    const txnCount = await driver.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM financial_transactions');
    expect(txnCount?.cnt).toBe(0);
  });

  it('T01 + T02 + T03: opening 1000 (not income) -> expense 120 -> transfer 100 bank->cash fee 5', async () => {
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    const bank = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'BANK',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Bank',
      nameAr: 'بنك',
    });
    const food = await ledger.createCategory({
      bookId,
      kind: 'EXPENSE',
      nameEn: 'Food',
      nameAr: 'طعام',
    });
    const feeCat = await ledger.createCategory({
      bookId,
      kind: 'EXPENSE',
      nameEn: 'Bank Fees',
      nameAr: 'رسوم بنكية',
    });

    // T01: Opening Cash 1000 -> no income, liquidity 1000
    await ledger.postOpeningBalance({
      bookId,
      accountId: cash.id,
      amountMinor: 100000,
      localDate: '2026-12-01',
    });
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(100000);
    expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(100000);
    expect(await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31')).toEqual({
      bookCurrency: 'EGP',
      grossIncomeMinor: 0,
      grossExpenseMinor: 0,
      netIncomeMinor: 0,
    });

    // T02: Expense 120 -> cash 880, expense 120
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 12000,
      fundingSources: [{ accountId: cash.id, amountMinor: 12000 }],
      categoryId: food.id,
      localDate: '2026-12-02',
    });
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(88000);
    expect((await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31')).grossExpenseMinor).toBe(
      12000,
    );

    // T03: Open Bank 500, Transfer 100 bank->cash with fee 5 -> total liquid falls by 5, income unchanged
    await ledger.postOpeningBalance({
      bookId,
      accountId: bank.id,
      amountMinor: 50000,
      localDate: '2026-12-02',
    });
    const liquidBeforeTransfer = (await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor;
    expect(liquidBeforeTransfer).toBe(138000);

    await ledger.postTransfer({
      bookId,
      fromAccountId: bank.id,
      toAccountId: cash.id,
      currencyCode: 'EGP',
      amountMinor: 10000,
      feeMinor: 500,
      feeCategoryId: feeCat.id,
      localDate: '2026-12-03',
    });

    expect(await ledger.getAccountNativeBalanceMinor(bookId, bank.id)).toBe(39500);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(98000);
    expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(liquidBeforeTransfer - 500);
    expect(await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31')).toEqual({
      bookCurrency: 'EGP',
      grossIncomeMinor: 0,
      grossExpenseMinor: 12500, // 120 + 5 fee
      netIncomeMinor: -12500,
    });
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('T04 + T56: split 600 (300/200/100) credits cash once; mixed bill 30 (20 cash + 10 borrowed) records single 30 expense', async () => {
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    const liability = await ledger.createAccount({
      bookId,
      accountClass: 'LIABILITY',
      subType: 'LIABILITY',
      liquidityClass: 'LIABILITY',
      currencyCode: 'EGP',
      nameEn: 'Borrowed',
      nameAr: 'دين',
    });
    const c1 = await ledger.createCategory({ bookId, kind: 'EXPENSE', nameEn: 'Groceries', nameAr: 'بقالة' });
    const c2 = await ledger.createCategory({ bookId, kind: 'EXPENSE', nameEn: 'Household', nameAr: 'منزل' });
    const c3 = await ledger.createCategory({ bookId, kind: 'EXPENSE', nameEn: 'Drinks', nameAr: 'مشروبات' });

    await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 100000, localDate: '2026-12-01' });

    // T04
    const splitRes = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 60000,
      fundingSources: [{ accountId: cash.id, amountMinor: 60000 }],
      localDate: '2026-12-04',
      splits: [
        { amountMinor: 30000, categoryId: c1.id },
        { amountMinor: 20000, categoryId: c2.id },
        { amountMinor: 10000, categoryId: c3.id },
      ],
    });
    const cashPostings = await driver.all<{ native_amount_minor: number }>(
      'SELECT native_amount_minor FROM journal_postings WHERE entry_id = ? AND account_id = ?',
      [splitRes.journalEntryId, cash.id],
    );
    expect(cashPostings).toEqual([{ native_amount_minor: -60000 }]);

    // T56: 30 bill funded 20 cash + 10 borrowed
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 3000,
      categoryId: c1.id,
      fundingSources: [
        { accountId: cash.id, amountMinor: 2000 },
        { accountId: liability.id, amountMinor: 1000 },
      ],
      localDate: '2026-12-05',
    });

    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(38000); // 1000 - 600 - 20
    expect(await ledger.getAccountNativeBalanceMinor(bookId, liability.id)).toBe(1000); // +10 owed
    const summary = await ledger.getBookBalancesSummary(bookId);
    expect(summary.availableLiquidMinor).toBe(38000);
    expect(summary.liabilitiesMinor).toBe(1000);
    expect(summary.netWorthMinor).toBe(37000);
    expect((await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31')).grossExpenseMinor).toBe(
      63000, // 600 + 30 (NOT duplicated)
    );
  });

  it('T12: multi-currency exchange preserves native USD & EGP balances and stays balanced in EGP', async () => {
    const usdAcct = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'BANK',
      liquidityClass: 'LIQUID',
      currencyCode: 'USD',
      nameEn: 'USD Account',
      nameAr: 'حساب دولار',
    });
    const egpCash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'EGP Cash',
      nameAr: 'نقدي جنيه',
    });

    await ledger.postOpeningBalance({ bookId, accountId: usdAcct.id, amountMinor: 20000, localDate: '2026-12-01' });
    await ledger.postFxExchange({
      bookId,
      fromAccountId: usdAcct.id,
      fromCurrency: 'USD',
      fromAmountMinor: 10000, // 100 USD
      fromToBookFxRate: '50.00',
      toAccountId: egpCash.id,
      toCurrency: 'EGP',
      toAmountMinor: 497500, // 4975 EGP
      toToBookFxRate: '1',
      feeInFromCurrencyMinor: 100, // 1 USD fee
      localDate: '2026-12-06',
    });

    expect(await ledger.getAccountNativeBalanceMinor(bookId, usdAcct.id)).toBe(9900); // 200 - 101 USD
    expect(await ledger.getAccountNativeBalanceMinor(bookId, egpCash.id)).toBe(497500); // 4975 EGP
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('T15 + T16 + T39: archive blocks new writes/deletion, rename preserves totals, multi-tag does not double count', async () => {
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Old Wallet',
      nameAr: 'محفظة قديمة',
    });
    const cat = await ledger.createCategory({ bookId, kind: 'EXPENSE', nameEn: 'Coffee', nameAr: 'قهوة' });
    const tagWork = await ledger.createTag({ bookId, nameEn: 'Work', nameAr: 'عمل' });
    const tagTrip = await ledger.createTag({ bookId, nameEn: 'Trip', nameAr: 'رحلة' });

    await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 50000, localDate: '2026-12-01' });
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 7500,
      fundingSources: [{ accountId: cash.id, amountMinor: 7500 }],
      categoryId: cat.id,
      tagIds: [tagWork.id, tagTrip.id],
      localDate: '2026-12-07',
    });

    // T39: OR and AND query over both tags must NOT double-count 75.00 EGP
    const orResult = await ledger.queryTransactionsByTags(bookId, [tagWork.id, tagTrip.id], 'OR');
    expect(orResult.transactions).toHaveLength(1);
    expect(orResult.totalMinor).toBe(7500);
    const andResult = await ledger.queryTransactionsByTags(bookId, [tagWork.id, tagTrip.id], 'AND');
    expect(andResult.transactions).toHaveLength(1);
    expect(andResult.totalMinor).toBe(7500);

    // T16: Rename category & tag -> IDs stable, historical total unchanged
    await ledger.renameCategory(bookId, cat.id, 'Cafe & Drinks', 'كافيه ومشروبات');
    await ledger.renameTag(bookId, tagWork.id, 'WorkShift', 'شغل');
    expect(await ledger.getCategoryExpenseTotalMinor(bookId, cat.id)).toBe(7500);
    expect((await ledger.queryTransactionsByTags(bookId, [tagWork.id], 'OR')).totalMinor).toBe(7500);

    // T15: Delete refused with history; archive retains balance, hides from active list, rejects new postings
    let delErr: unknown;
    try {
      await ledger.deleteAccountIfUnused(bookId, cash.id);
    } catch (err) {
      delErr = err;
    }
    expect((delErr as DomainError).code).toBe('ACCOUNT_HAS_HISTORY');

    await ledger.archiveAccount(bookId, cash.id);
    expect((await ledger.listActiveAccounts(bookId)).some((a) => a.id === cash.id)).toBe(false);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(42500);

    let archivedPostErr: unknown;
    try {
      await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 1000,
        fundingSources: [{ accountId: cash.id, amountMinor: 1000 }],
        categoryId: cat.id,
        localDate: '2026-12-08',
      });
    } catch (err) {
      archivedPostErr = err;
    }
    expect((archivedPostErr as DomainError).code).toBe('ACCOUNT_ARCHIVED');
  });

  it('T46 + T47 + T64: atomic rollback on error, append-only reversal + audit, triggers proven on real rows', async () => {
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    const cat = await ledger.createCategory({ bookId, kind: 'EXPENSE', nameEn: 'Lunch', nameAr: 'غداء' });

    await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 20000, localDate: '2026-12-01' });

    // T46: Duplicate externalKey fails atomically with zero extra rows
    const posted = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 5000,
      fundingSources: [{ accountId: cash.id, amountMinor: 5000 }],
      categoryId: cat.id,
      localDate: '2026-12-08',
      externalKey: 'ext-key-1',
    });

    let dupErr: unknown;
    try {
      await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 5000,
        fundingSources: [{ accountId: cash.id, amountMinor: 5000 }],
        categoryId: cat.id,
        localDate: '2026-12-08',
        externalKey: 'ext-key-1',
      });
    } catch (err) {
      dupErr = err;
    }
    expect((dupErr as DomainError).code).toBe('DUPLICATE_EXTERNAL_KEY');
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(15000);

    // T46: Failed mid-transaction write (invalid tag FK) rolls back transaction + journal + postings completely
    let fkErr: unknown;
    try {
      await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 4000,
        fundingSources: [{ accountId: cash.id, amountMinor: 4000 }],
        categoryId: cat.id,
        tagIds: ['nonexistent_tag_id'],
        localDate: '2026-12-08',
      });
    } catch (err) {
      fkErr = err;
    }
    expect(fkErr).toBeDefined();
    expect((fkErr as { message?: string }).message).toContain('FOREIGN KEY constraint failed');
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(15000);

    // T64: Prove real rows exist BEFORE testing append-only triggers (Lesson 12 & 13)
    const postingRow = await driver.get<{ id: string }>(
      'SELECT id FROM journal_postings WHERE entry_id = ? LIMIT 1',
      [posted.journalEntryId],
    );
    expect(postingRow?.id).toBeDefined();

    let postingUpdateErr: unknown;
    try {
      await driver.run('UPDATE journal_postings SET native_amount_minor = 1 WHERE id = ?', [postingRow!.id]);
    } catch (err) {
      postingUpdateErr = err;
    }
    expect((postingUpdateErr as Error).message).toContain('journal_postings is append-only');

    let postingDeleteErr: unknown;
    try {
      await driver.run('DELETE FROM journal_postings WHERE id = ?', [postingRow!.id]);
    } catch (err) {
      postingDeleteErr = err;
    }
    expect((postingDeleteErr as Error).message).toContain('journal_postings is append-only');

    const auditRow = await driver.get<{ id: string }>('SELECT id FROM audit_events LIMIT 1');
    expect(auditRow?.id).toBeDefined();
    let auditDeleteErr: unknown;
    try {
      await driver.run('DELETE FROM audit_events WHERE id = ?', [auditRow!.id]);
    } catch (err) {
      auditDeleteErr = err;
    }
    expect((auditDeleteErr as Error).message).toContain('audit_events is append-only');

    // T47: Append-only reversal restores balance, preserves both entries, logs audit, refuses double reversal
    const rev = await ledger.reverseTransaction(bookId, posted.transactionId, 'entered wrong amount');
    expect(rev.transactionId).not.toBe(posted.transactionId);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(20000);
    expect((await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31')).grossExpenseMinor).toBe(0);

    let doubleRevErr: unknown;
    try {
      await ledger.reverseTransaction(bookId, posted.transactionId, 'again');
    } catch (err) {
      doubleRevErr = err;
    }
    expect((doubleRevErr as DomainError).code).toBe('TRANSACTION_ALREADY_REVERSED');

    // Close & reopen file to prove real SQLite persistence across restart
    await driver.close();
    driver = new BetterSqlite3Driver({ path: dbPath });
    const reopenedLedger = new LedgerService(driver, clock, ids);
    expect(await reopenedLedger.getAccountNativeBalanceMinor(bookId, cash.id)).toBe(20000);
    expect((await reopenedLedger.verifyAllJournalsBalanced()).ok).toBe(true);
  });
});
