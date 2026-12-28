import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { BudgetService } from '../../src/services/budgetService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import {
  honestDeniedNotificationPort,
  ReminderService,
} from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { RefundHoldService } from '../../src/services/refundHoldService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

describe('Phase 4.1 §11 Synthetic Fixture — Monthly Register, Categories, Spending Analytics & Parent Budgets', () => {
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let budgets: BudgetService;
  let refundHold: RefundHoldService;
  let peopleDebt: PeopleDebtService;
  let reports: IntegratedReportsService;
  let bookId: string;

  beforeEach(async () => {
    const clock = new FixedClock('2026-12-28T10:00:00.000Z');
    const ids = new SequentialIdGenerator();
    driver = new BetterSqlite3Driver({ path: ':memory:' });
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());

    ledger = new LedgerService(driver, clock, ids);
    budgets = new BudgetService(driver, clock, ids);
    refundHold = new RefundHoldService(driver, ledger, clock, ids);
    peopleDebt = new PeopleDebtService(driver, ledger, clock, ids);
    const workCore = new WorkCoreService(driver, clock, ids);
    const payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const schedules = new ScheduleService(driver, ledger, clock, ids);
    const gameya = new GameyaService(driver, ledger, clock, ids);
    const obligations = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    reports = new IntegratedReportsService(
      driver,
      ledger,
      workCore,
      payroll,
      workExpenses,
      schedules,
      gameya,
      obligations,
      reminders,
    );

    const book = await ledger.bootstrapBook();
    bookId = book.id;
  });

  afterEach(async () => {
    await driver.close();
  });

  it('auto-seeds official MoneyManager categories & tags idempotently with ZERO accounts and ZERO transactions (UX-13)', async () => {
    const first = await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', {
      includeStarterAccounts: false,
    });
    expect(first.accountsAdded).toBe(0);
    expect(first.categoriesAdded).toBeGreaterThanOrEqual(24);
    expect(first.tagsAdded).toBeGreaterThanOrEqual(4);

    // Second run must be strictly idempotent
    const second = await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', {
      includeStarterAccounts: false,
    });
    expect(second.accountsAdded).toBe(0);
    expect(second.categoriesAdded).toBe(0);
    expect(second.tagsAdded).toBe(0);

    expect((await ledger.listActiveAccounts(bookId)).length).toBe(0);
    expect((await ledger.queryLedgerRegister(bookId)).totalCount).toBe(0);

    const expCats = await ledger.listCategories(bookId, 'EXPENSE');
    const incCats = await ledger.listCategories(bookId, 'INCOME');
    expect(expCats.filter((c) => c.parentId === null).length).toBe(16);
    expect(incCats.filter((c) => c.parentId === null).length).toBe(8);
  });

  it('verifies exact §11 Dec 2026 + Jan 2027 fixture balances, monthly register, spending shares, drill-down, and yearly isolation', async () => {
    await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', { includeStarterAccounts: false });
    const cats = await ledger.listCategories(bookId);
    const tags = await ledger.listTags(bookId);

    const findCatById = (id: string) => {
      const found = cats.find((c) => c.id === id);
      if (!found) throw new Error(`Missing seeded category id: ${id}`);
      return found;
    };

    const foodParent = findCatById('seed_cat_expense_food');
    const breakfastSub = findCatById('seed_cat_expense_food_breakfast');
    const dinnerSub = findCatById('seed_cat_expense_food_dinner');
    const transportParent = findCatById('seed_cat_expense_transport');
    const taxiSub = findCatById('seed_cat_expense_transport_taxi_ride');
    const salaryCat = cats.find((c) => c.kind === 'INCOME' && c.parentId === null)!;
    const workTag = tags[0]!;

    // 1. Opening balances: Cash = 1000 EGP, Bank = 0 EGP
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

    await ledger.postOpeningBalance({
      bookId,
      accountId: cash.id,
      amountMinor: 100_000, // 1,000.00 EGP
      localDate: '2026-12-01',
    });

    // 2. Dec 2026 Transactions (Exact §11 fixture)
    await ledger.postIncome({
      bookId,
      destinationAccountId: cash.id,
      currencyCode: 'EGP',
      amountMinor: 50_000, // 500 EGP
      localDate: '2026-12-05',
      categoryId: salaryCat.id,
      note: 'December Salary',
    });

    const expBreakfast = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 12_000, // 120 EGP
      fundingSources: [{ accountId: cash.id, amountMinor: 12_000 }],
      localDate: '2026-12-10',
      categoryId: breakfastSub.id,
      tagIds: [workTag.id],
      note: 'Morning Breakfast',
    });

    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 8_000, // 80 EGP
      fundingSources: [{ accountId: cash.id, amountMinor: 8_000 }],
      localDate: '2026-12-12',
      categoryId: taxiSub.id,
      note: 'Shift Taxi',
    });

    await ledger.postTransfer({
      bookId,
      fromAccountId: cash.id,
      toAccountId: bank.id,
      currencyCode: 'EGP',
      amountMinor: 20_000, // 200 EGP
      localDate: '2026-12-15',
      note: 'Cash to Bank Transfer',
    });

    // Assert Dec 2026 exact balances & analytics BEFORE Jan 2027
    const decBalances = await ledger.getBookBalancesSummary(bookId);
    expect(decBalances.availableLiquidMinor).toBe(130_000); // 1,300.00 EGP
    const acctsWithBal = await ledger.listAccountsWithBalances(bookId);
    expect(acctsWithBal.find((a) => a.id === cash.id)?.nativeBalanceMinor).toBe(110_000); // 1,100
    expect(acctsWithBal.find((a) => a.id === bank.id)?.nativeBalanceMinor).toBe(20_000); // 200

    const decAnalytics = await reports.getMonthlySpendingAnalytics(bookId, '2026-12-01', '2026-12-31');
    expect(decAnalytics.grossIncomeMinor).toBe(50_000); // 500 EGP (opening & transfer excluded!)
    expect(decAnalytics.grossExpenseMinor).toBe(20_000); // 200 EGP (transfer excluded!)
    expect(decAnalytics.netFlowMinor).toBe(30_000); // 300 EGP
    expect(decAnalytics.savingsRatePercent).toBe(60); // 300/500 = 60%

    // Food = 120 (60%), Transportation = 80 (40%)
    expect(decAnalytics.expenseByParentCategory.length).toBe(2);
    const foodRow = decAnalytics.expenseByParentCategory.find((r) => r.categoryId === foodParent.id)!;
    const transRow = decAnalytics.expenseByParentCategory.find((r) => r.categoryId === transportParent.id)!;
    expect(foodRow.amountMinor).toBe(12_000);
    expect(foodRow.sharePercent).toBe(60);
    expect(foodRow.children[0]?.categoryId).toBe(breakfastSub.id);
    expect(transRow.amountMinor).toBe(8_000);
    expect(transRow.sharePercent).toBe(40);
    expect(transRow.children[0]?.categoryId).toBe(taxiSub.id);

    // Parent-category budget rolls up subcategory spending EXACTLY ONCE
    const foodBudget = await budgets.createBudget({
      bookId,
      nameEn: 'Food Monthly',
      nameAr: 'ميزانية الطعام',
      periodKind: 'MONTHLY',
      currencyCode: 'EGP',
      categoryId: foodParent.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      limitMinor: 30_000, // 300 EGP
    });
    const budgetStatuses = await budgets.listBudgetStatuses(bookId);
    const foodStatus = budgetStatuses.find((b) => b.budget.id === foodBudget.id)!;
    expect(foodStatus.spentMinor).toBe(12_000);
    expect(foodStatus.percentUsed).toBe(40);

    // Dec 2026 Monthly Register returns 1 row per transaction (5 rows: Opening + Salary + Breakfast + Taxi + Transfer)
    const decReg = await ledger.queryLedgerRegister(bookId, {
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
    });
    expect(decReg.totalCount).toBe(5);
    expect(decReg.items.length).toBe(5);
    // Drill-down by Food parent includes Breakfast subcategory!
    const foodDrill = await ledger.queryLedgerRegister(bookId, {
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      categoryId: foodParent.id,
    });
    expect(foodDrill.items.length).toBe(1);
    expect(foodDrill.items[0]?.id).toBe(expBreakfast.transactionId);
    expect(foodDrill.items[0]?.tags.map((t) => t.id)).toEqual([workTag.id]);

    // 3. Add Jan 2027 Food/Dinner 30 EGP & verify month + year scope isolation (U21)
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 3_000, // 30 EGP
      fundingSources: [{ accountId: cash.id, amountMinor: 3_000 }],
      localDate: '2027-01-03',
      categoryId: dinnerSub.id,
      note: 'January Dinner',
    });

    const finalBalances = await ledger.getBookBalancesSummary(bookId);
    expect(finalBalances.availableLiquidMinor).toBe(127_000); // 1,270.00 EGP

    const janAnalytics = await reports.getMonthlySpendingAnalytics(bookId, '2027-01-01', '2027-01-31');
    expect(janAnalytics.grossIncomeMinor).toBe(0);
    expect(janAnalytics.grossExpenseMinor).toBe(3_000); // Strictly excludes Dec 2026!
    expect(janAnalytics.previousPeriodExpenseMinor).toBe(20_000); // Dec 2026 comparison!
    expect(janAnalytics.savingsRatePercent).toBeNull();

    const year2026 = await reports.getMonthlySpendingAnalytics(bookId, '2026-01-01', '2026-12-31');
    expect(year2026.grossExpenseMinor).toBe(20_000); // Strictly excludes Jan 2027!

    // 4. Debt lend/borrow NEVER inflates expense or income, and Refund reduces Food expense cleanly
    const person = await peopleDebt.createPerson({ bookId, name: 'Omar' });
    await peopleDebt.lendMoney({
      bookId,
      personId: person.id,
      fundingAccountId: cash.id,
      currencyCode: 'EGP',
      amountMinor: 10_000,
      localDate: '2026-12-20',
    });
    const decAfterDebt = await reports.getMonthlySpendingAnalytics(bookId, '2026-12-01', '2026-12-31');
    expect(decAfterDebt.grossExpenseMinor).toBe(20_000);

    await refundHold.postRefund({
      bookId,
      originalTransactionId: expBreakfast.transactionId,
      refundToAccountId: cash.id,
      amountMinor: 2_000, // 20 EGP partial refund
      localDate: '2026-12-21',
      note: 'Breakfast refund',
    });
    const decAfterRefund = await reports.getMonthlySpendingAnalytics(bookId, '2026-12-01', '2026-12-31');
    expect(decAfterRefund.grossExpenseMinor).toBe(18_000); // 200 - 20 = 180 EGP!

    // 5. Category rename preserves stable ID & historical totals (T16)
    await ledger.renameCategory(bookId, foodParent.id, 'Dining & Food', 'طعام ومأكولات');
    const afterRename = await reports.getMonthlySpendingAnalytics(bookId, '2026-12-01', '2026-12-31');
    const renamedFood = afterRename.expenseByParentCategory.find((r) => r.categoryId === foodParent.id)!;
    expect(renamedFood.nameAr).toBe('طعام ومأكولات');
    expect(renamedFood.amountMinor).toBe(10_000); // 120 - 20 refund = 100 EGP

    // 6. All journals balanced
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('maintains single-source-of-truth parity on Shared Bills (T08), Transfer Fees (T03), Cross-Currency FX (T12), and topExpenses (B-018 / B-020)', async () => {
    await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', { includeStarterAccounts: false });
    const cats = await ledger.listCategories(bookId, 'EXPENSE');
    const foodSub = cats.find((c) => c.id === 'seed_cat_expense_food_dinner')!;

    const cashEgp = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash EGP',
      nameAr: 'نقدي مصري',
    });
    const bankEgp = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'BANK',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Bank EGP',
      nameAr: 'بنك مصري',
    });
    const usdWallet = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'EWALLET',
      liquidityClass: 'LIQUID',
      currencyCode: 'USD',
      nameEn: 'USD Wallet',
      nameAr: 'محفظة دولار',
    });

    await ledger.postOpeningBalance({ bookId, accountId: cashEgp.id, amountMinor: 100_000, localDate: '2026-12-01' });
    await ledger.postOpeningBalance({
      bookId,
      accountId: usdWallet.id,
      amountMinor: 20_000, // 200 USD
      localDate: '2026-12-01',
    });

    // T08 Shared bill: 200 EGP paid (120 personal expense + 80 receivable)
    const friend = await peopleDebt.createPerson({ bookId, name: 'Youssef' });
    await peopleDebt.postSharedBill({
      bookId,
      fundingAccountId: cashEgp.id,
      personId: friend.id,
      currencyCode: 'EGP',
      totalPaidMinor: 20_000,
      personalExpenseMinor: 12_000,
      owedByPersonMinor: 8_000,
      categoryId: foodSub.id,
      localDate: '2026-12-04',
      note: 'Shared Dinner',
    });

    // T03 Transfer 100 EGP + 5 EGP fee -> 5 EGP expense strictly!
    await ledger.postTransfer({
      bookId,
      fromAccountId: cashEgp.id,
      toAccountId: bankEgp.id,
      currencyCode: 'EGP',
      amountMinor: 10_000,
      feeMinor: 500,
      localDate: '2026-12-05',
      note: 'ATM Transfer',
    });

    // T12 Cross-currency FX: 100 USD -> 5,000 EGP with 2 USD fee (= 100 EGP fee expense, zero fake income!)
    await ledger.postFxExchange({
      bookId,
      fromAccountId: usdWallet.id,
      fromCurrency: 'USD',
      fromAmountMinor: 10_000,
      fromToBookFxRate: '50',
      toAccountId: bankEgp.id,
      toCurrency: 'EGP',
      toAmountMinor: 500_000,
      toToBookFxRate: '1',
      feeInFromCurrencyMinor: 200, // 2 USD = 100 EGP
      localDate: '2026-12-06',
      note: 'USD to EGP Exchange',
    });

    // Total genuine expense MUST be strictly 120 + 5 + 100 = 225.00 EGP (22,500 minor) in BOTH Finance & Reports!
    const periodSummary = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-12-01', '2026-12-31');
    const analytics = await reports.getMonthlySpendingAnalytics(bookId, '2026-12-01', '2026-12-31');

    expect(periodSummary.grossIncomeMinor).toBe(0);
    expect(periodSummary.grossExpenseMinor).toBe(22_500);
    expect(analytics.grossIncomeMinor).toBe(0);
    expect(analytics.grossExpenseMinor).toBe(22_500);

    // Top expense MUST report Shared Dinner at 120.00 EGP (12,000), NEVER 200.00 EGP (20,000)!
    expect(analytics.topExpenses[0]?.amountMinor).toBe(12_000);
    expect(analytics.topExpenses[0]?.note).toBe('Shared Dinner');
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });

  it('computes exact calendar-month & leap-year previous periods, refund-heavy negative months, and reversal exclusion (B-020)', async () => {
    await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', { includeStarterAccounts: false });
    const foodSub = (await ledger.listCategories(bookId, 'EXPENSE')).find(
      (c) => c.id === 'seed_cat_expense_food_breakfast',
    )!;
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 100_000, localDate: '2024-01-01' });

    // Jan 30 2024 expense (MUST NOT leak into March 2024's previous-month comparison!)
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 9_000,
      fundingSources: [{ accountId: cash.id, amountMinor: 9_000 }],
      localDate: '2024-01-30',
      categoryId: foodSub.id,
      note: 'Jan 30 expense',
    });

    // Leap day Feb 29 2024 expense (MUST be included in March 2024's previous-month comparison!)
    const febExp = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 15_000,
      fundingSources: [{ accountId: cash.id, amountMinor: 15_000 }],
      localDate: '2024-02-29',
      categoryId: foodSub.id,
      note: 'Leap day expense',
    });

    // March 2024: 50 EGP expense + 150 EGP refund of Feb expense -> net -100 EGP in March!
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 5_000,
      fundingSources: [{ accountId: cash.id, amountMinor: 5_000 }],
      localDate: '2024-03-05',
      categoryId: foodSub.id,
      note: 'March small expense',
    });
    await refundHold.postRefund({
      bookId,
      originalTransactionId: febExp.transactionId,
      refundToAccountId: cash.id,
      amountMinor: 15_000,
      localDate: '2024-03-10',
      note: 'Full refund of Feb purchase',
    });

    // Post + reverse a 400 EGP mistake in March -> MUST cancel to 0 and be excluded from default register
    const mistake = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 40_000,
      fundingSources: [{ accountId: cash.id, amountMinor: 40_000 }],
      localDate: '2024-03-12',
      categoryId: foodSub.id,
      note: 'Accidental duplicate',
    });
    await ledger.reverseTransaction(bookId, mistake.transactionId, 'Undo mistake');

    const marchAnalytics = await reports.getMonthlySpendingAnalytics(bookId, '2024-03-01', '2024-03-31');
    const marchPeriod = await ledger.getPeriodIncomeExpenseSummary(bookId, '2024-03-01', '2024-03-31');

    // Exact previous calendar month = Feb 1..Feb 29 (15,000 ONLY — Jan 30's 9,000 excluded!)
    expect(marchAnalytics.previousPeriodExpenseMinor).toBe(15_000);
    // March net expense = 5,000 - 15,000 = -10,000 (consistent across Finance & Reports, no artificial clamp!)
    expect(marchAnalytics.grossExpenseMinor).toBe(-10_000);
    expect(marchPeriod.grossExpenseMinor).toBe(-10_000);
    // Negative category sharePercent is null (never a bogus negative percentage!)
    expect(marchAnalytics.expenseByParentCategory[0]?.sharePercent).toBeNull();

    // Default register excludes the REVERSED original row (keeps March expense + Refund + Reversal entry)
    const marchReg = await ledger.queryLedgerRegister(bookId, {
      fromDate: '2024-03-01',
      toDate: '2024-03-31',
    });
    expect(marchReg.items.some((i) => i.id === mistake.transactionId)).toBe(false);
    expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
  });
});
