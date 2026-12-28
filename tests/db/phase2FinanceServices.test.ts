import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { BudgetService } from '../../src/services/budgetService';
import { ExportService } from '../../src/services/exportService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { ReconciliationService } from '../../src/services/reconciliationService';
import { RefundHoldService } from '../../src/services/refundHoldService';

describe('Phase 2 Finance Services on real SQLite (T05-T10, T14, T57, T62, F10)', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let peopleDebt: PeopleDebtService;
  let refundHold: RefundHoldService;
  let recon: ReconciliationService;
  let budgets: BudgetService;
  let exporter: ExportService;
  let bookId: string;
  let cashId: string;
  let bankId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p2-fin-'));
    driver = new BetterSqlite3Driver({ path: join(dir, 'phase2.db') });
    clock = new FixedClock('2026-12-27T12:00:00.000Z');
    ids = new SequentialIdGenerator('p2');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'phase2-test');

    ledger = new LedgerService(driver, clock, ids);
    peopleDebt = new PeopleDebtService(driver, ledger, clock, ids);
    refundHold = new RefundHoldService(driver, ledger, clock, ids);
    recon = new ReconciliationService(driver, ledger, clock, ids);
    budgets = new BudgetService(driver, clock, ids);
    exporter = new ExportService(driver, ledger, clock);

    bookId = (await ledger.bootstrapBook()).id;
    cashId = (
      await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'نقدي',
      })
    ).id;
    bankId = (
      await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'BANK',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Bank',
        nameAr: 'بنك',
      })
    ).id;
    await ledger.postOpeningBalance({
      bookId,
      accountId: cashId,
      amountMinor: 100_000, // 1,000.00 EGP
      localDate: '2026-12-01',
    });
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('T05 & T06 & T07: Lend 100, recover 40, borrow 30, repay 12, mutual offset with explicit consent only, append-only debt_events', async () => {
    const alice = await peopleDebt.createPerson({ bookId, name: 'Alice' });
    const bob = await peopleDebt.createPerson({ bookId, name: 'Bob' });

    // T05: Lend 100, recover 40 -> receivable 60, cash 940, expense=0, income=0
    await peopleDebt.lendMoney({
      bookId,
      personId: alice.id,
      fundingAccountId: cashId,
      currencyCode: 'EGP',
      amountMinor: 10_000,
      localDate: '2026-12-02',
    });
    await peopleDebt.recoverMoney({
      bookId,
      personId: alice.id,
      targetAccountId: cashId,
      currencyCode: 'EGP',
      amountMinor: 4_000,
      localDate: '2026-12-03',
    });

    // T06: Borrow 30, repay 12 -> liability 18
    await peopleDebt.borrowMoney({
      bookId,
      personId: alice.id,
      targetAccountId: cashId,
      currencyCode: 'EGP',
      amountMinor: 3_000,
      localDate: '2026-12-04',
    });
    await peopleDebt.repayMoney({
      bookId,
      personId: alice.id,
      fundingAccountId: cashId,
      currencyCode: 'EGP',
      amountMinor: 1_200,
      localDate: '2026-12-05',
    });

    const beforeOffset = await peopleDebt.getPersonStatement(bookId, alice.id);
    expect(beforeOffset.receivableMinor).toBe(6_000);
    expect(beforeOffset.liabilityMinor).toBe(1_800);
    expect(beforeOffset.netPositionMinor).toBe(4_200);

    const cashBeforeOffset = await ledger.getAccountNativeBalanceMinor(bookId, cashId);
    expect(cashBeforeOffset).toBe(95_800); // 1000 - 100 + 40 + 30 - 12 = 958.00

    // Refuse mutual offset without explicit consent
    await expect(
      peopleDebt.mutualOffset({
        bookId,
        personId: alice.id,
        currencyCode: 'EGP',
        amountMinor: 1_800,
        consentConfirmed: false,
        localDate: '2026-12-06',
      }),
    ).rejects.toThrow(DomainError);

    // Refuse mutual offset across two different people
    await expect(
      peopleDebt.mutualOffset({
        bookId,
        personId: alice.id,
        counterpartyCheckPersonId: bob.id,
        currencyCode: 'EGP',
        amountMinor: 1_800,
        consentConfirmed: true,
        localDate: '2026-12-06',
      }),
    ).rejects.toThrow('two different people');

    // T07: Execute explicit mutual offset 18.00 -> receivable 42.00, liability 0, cash UNCHANGED
    await peopleDebt.mutualOffset({
      bookId,
      personId: alice.id,
      currencyCode: 'EGP',
      amountMinor: 1_800,
      consentConfirmed: true,
      localDate: '2026-12-06',
    });

    const afterOffset = await peopleDebt.getPersonStatement(bookId, alice.id);
    expect(afterOffset.receivableMinor).toBe(4_200);
    expect(afterOffset.liabilityMinor).toBe(0);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(cashBeforeOffset);

    // Income & Expense must BOTH still be 0!
    const pnl = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31');
    expect(pnl.grossIncomeMinor).toBe(0);
    expect(pnl.grossExpenseMinor).toBe(0);

    // Append-only trigger on debt_events must fire on real rows!
    const evId = afterOffset.events[0]!.id;
    let updErr: unknown;
    try {
      await driver.run('UPDATE debt_events SET amount_minor = 1 WHERE id = ?', [evId]);
    } catch (e) {
      updErr = e;
    }
    expect(updErr).toBeDefined();
    expect((updErr as { message?: string }).message).toContain('debt_events is append-only');

    let delErr: unknown;
    try {
      await driver.run('DELETE FROM debt_events WHERE id = ?', [evId]);
    } catch (e) {
      delErr = e;
    }
    expect(delErr).toBeDefined();
    expect((delErr as { message?: string }).message).toContain('debt_events is append-only');

    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('T08: Shared bill 200 with 80 owed back -> personal expense 120, receivable 80, cash -200', async () => {
    const friend = await peopleDebt.createPerson({ bookId, name: 'Omar' });

    await peopleDebt.postSharedBill({
      bookId,
      fundingAccountId: cashId,
      personId: friend.id,
      currencyCode: 'EGP',
      totalPaidMinor: 20_000,
      personalExpenseMinor: 12_000,
      owedByPersonMinor: 8_000,
      localDate: '2026-12-07',
      note: 'Dinner split',
    });

    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(80_000);
    const stmt = await peopleDebt.getPersonStatement(bookId, friend.id);
    expect(stmt.receivableMinor).toBe(8_000);
    const pnl = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31');
    expect(pnl.grossExpenseMinor).toBe(12_000);
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('T09: Refund 100 on 300 expense -> net expense 200; duplicate/over-limit refund rejected', async () => {
    const exp = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 30_000,
      fundingSources: [{ accountId: cashId, amountMinor: 30_000 }],
      localDate: '2026-12-08',
      note: 'Groceries',
    });

    await refundHold.postRefund({
      bookId,
      originalTransactionId: exp.transactionId,
      refundToAccountId: cashId,
      amountMinor: 10_000,
      localDate: '2026-12-09',
      externalKey: 'ref-1',
    });

    const pnl = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31');
    expect(pnl.grossExpenseMinor).toBe(20_000);
    expect(pnl.grossIncomeMinor).toBe(0);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(80_000);

    // Duplicate external key refused
    await expect(
      refundHold.postRefund({
        bookId,
        originalTransactionId: exp.transactionId,
        refundToAccountId: cashId,
        amountMinor: 10_000,
        localDate: '2026-12-09',
        externalKey: 'ref-1',
      }),
    ).rejects.toThrow('already exists');

    // Excess refund (250 more -> 350 > 300) refused
    await expect(
      refundHold.postRefund({
        bookId,
        originalTransactionId: exp.transactionId,
        refundToAccountId: cashId,
        amountMinor: 25_000,
        localDate: '2026-12-10',
      }),
    ).rejects.toThrow('exceeds remaining refundable');

    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('T10: Pending hold 500 lowers available without altering posted balance; release restores available', async () => {
    const hold = await refundHold.placeHold({
      bookId,
      accountId: cashId,
      currencyCode: 'EGP',
      amountMinor: 50_000,
      note: 'Hotel deposit hold',
    });

    const duringHold = await refundHold.getAccountPostedAndAvailableMinor(bookId, cashId);
    expect(duringHold.postedBalanceMinor).toBe(100_000);
    expect(duringHold.pendingHoldsMinor).toBe(50_000);
    expect(duringHold.availableBalanceMinor).toBe(50_000);

    await refundHold.releaseHold(bookId, hold.id);
    const afterRelease = await refundHold.getAccountPostedAndAvailableMinor(bookId, cashId);
    expect(afterRelease.postedBalanceMinor).toBe(100_000);
    expect(afterRelease.pendingHoldsMinor).toBe(0);
    expect(afterRelease.availableBalanceMinor).toBe(100_000);
  });

  it('T14: Reconciliation ledger 980 vs actual 1000 investigates first, posts +20 to ADJUSTMENT_EQUITY (not income)', async () => {
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 2_000,
      fundingSources: [{ accountId: cashId, amountMinor: 2_000 }],
      localDate: '2026-12-10',
      note: 'Coffee',
    });
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(98_000);

    const session = await recon.startSession({
      bookId,
      accountId: cashId,
      actualBalanceMinor: 100_000,
      asOfDate: '2026-12-11',
      note: 'Wallet recount',
    });
    expect(session.status).toBe('INVESTIGATING');
    expect(session.differenceMinor).toBe(2_000);

    await expect(
      recon.confirmAdjustment({ bookId, sessionId: session.id, confirmed: false }),
    ).rejects.toThrow('explicit confirmation');

    const { session: done } = await recon.confirmAdjustment({
      bookId,
      sessionId: session.id,
      confirmed: true,
    });
    expect(done.status).toBe('RECONCILED');
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(100_000);

    // Ordinary income MUST remain 0 — adjustment lives in ADJUSTMENT_EQUITY!
    const pnl = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31');
    expect(pnl.grossIncomeMinor).toBe(0);
    expect(pnl.grossExpenseMinor).toBe(2_000);
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('T57 & T62 & F10: Budgets exclude transfers/loans, subtract refunds; CSV/JSON exports & bilingual search match ledger', async () => {
    const foodCat = await ledger.createCategory({
      bookId,
      kind: 'EXPENSE',
      nameEn: 'Food',
      nameAr: 'طعام',
    });

    const bud = await budgets.createBudget({
      bookId,
      nameEn: 'Food Dec',
      nameAr: 'طعام ديسمبر',
      periodKind: 'MONTHLY',
      currencyCode: 'EGP',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      limitMinor: 50_000,
      categoryId: foodCat.id,
      alertThresholdPct: 80,
    });

    const exp = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 45_000,
      fundingSources: [{ accountId: cashId, amountMinor: 45_000 }],
      categoryId: foodCat.id,
      localDate: '2026-12-12',
      note: 'سوبر ماركت, أكل',
    });

    // Transfer & lending MUST NOT affect budget spent!
    await ledger.postTransfer({
      bookId,
      fromAccountId: cashId,
      toAccountId: bankId,
      currencyCode: 'EGP',
      amountMinor: 20_000,
      localDate: '2026-12-13',
    });
    const person = await peopleDebt.createPerson({ bookId, name: 'Sami' });
    await peopleDebt.lendMoney({
      bookId,
      personId: person.id,
      fundingAccountId: cashId,
      currencyCode: 'EGP',
      amountMinor: 10_000,
      localDate: '2026-12-14',
    });

    const beforeRefund = await budgets.getBudgetStatus(bookId, bud.id);
    expect(beforeRefund.spentMinor).toBe(45_000);
    expect(beforeRefund.percentUsed).toBe(90);
    expect(beforeRefund.isAlertTriggered).toBe(true);
    expect(beforeRefund.isOverBudget).toBe(false);

    // Linked refund reduces budget spent!
    await refundHold.postRefund({
      bookId,
      originalTransactionId: exp.transactionId,
      refundToAccountId: cashId,
      amountMinor: 10_000,
      localDate: '2026-12-15',
    });
    const afterRefund = await budgets.getBudgetStatus(bookId, bud.id);
    expect(afterRefund.spentMinor).toBe(35_000);
    expect(afterRefund.isAlertTriggered).toBe(false);

    // F10 bilingual normalized search (Arabic alef normalization: اكل matches أكل)
    const found = await ledger.searchTransactions(bookId, { query: 'اكل' });
    expect(found.length).toBe(1);
    expect(found[0]?.id).toBe(exp.transactionId);

    // T62 CSV & JSON export consistency
    const csv = await exporter.exportTransactionsCsv(bookId);
    expect(csv.csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.csv).toContain('"سوبر ماركت, أكل"');
    expect(csv.rowCount).toBe(5); // opening, expense, transfer, lend, refund

    const json = await exporter.exportBookJson(bookId);
    const liveSummary = await ledger.getBookBalancesSummary(bookId);
    expect(json.balancesSummary).toEqual(liveSummary);
    expect(json.accounts.length).toBeGreaterThanOrEqual(2);
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });
});
