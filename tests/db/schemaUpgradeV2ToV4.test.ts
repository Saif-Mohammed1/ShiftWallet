import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, getUserVersion, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { BudgetService } from '../../src/services/budgetService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { ForecastService } from '../../src/services/phase4/forecastService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import { honestDeniedNotificationPort, ReminderService } from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

describe('Real step-by-step schema upgrade v2 -> v3 -> v4 with interconnected data', () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-upg-'));
    dbPath = join(dir, 'upgrade.db');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('upgrades a populated v2 DB to v3 and then v4 preserving all rows, FKs, and ledger balance', async () => {
    const clock = new FixedClock('2026-12-01T10:00:00.000Z');
    const ids = new SequentialIdGenerator('upg');

    // === STAGE 1: Real schema v2 with interconnected Finance data ===
    let driver = new BetterSqlite3Driver({ path: dbPath });
    let bookId: string;
    let cashId: string;
    let commuteExpenseTxnId: string;
    try {
      const m2 = await runMigrations(driver, MIGRATIONS.slice(0, 2), () => clock.nowIso());
      expect(m2.toVersion).toBe(2);
      await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'v2-start');

      const ledger = new LedgerService(driver, clock, ids);
      const people = new PeopleDebtService(driver, ledger, clock, ids);
      const budgets = new BudgetService(driver, clock, ids);

      const book = await ledger.bootstrapBook();
      bookId = book.id;
      const cash = await ledger.createAccount({
        bookId,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash Wallet',
        nameAr: 'نقدي',
      });
      cashId = cash.id;
      await ledger.postOpeningBalance({
        bookId,
        accountId: cashId,
        amountMinor: 2_000_000, // 20,000.00 EGP
        localDate: '2026-12-01',
      });
      const exp = await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 5_000, // 50.00 EGP commute
        fundingSources: [{ accountId: cashId, amountMinor: 5_000 }],
        localDate: '2026-12-01',
        note: 'Metro commute',
      });
      commuteExpenseTxnId = exp.transactionId;

      const friend = await people.createPerson({ bookId, name: 'Omar' });
      await people.lendMoney({
        bookId,
        personId: friend.id,
        fundingAccountId: cashId,
        amountMinor: 100_000, // 1,000 EGP
        currencyCode: 'EGP',
        localDate: '2026-12-01',
      });
      await budgets.createBudget({
        bookId,
        nameEn: 'Monthly Food',
        nameAr: 'طعام الشهر',
        periodKind: 'MONTHLY',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        limitMinor: 300_000,
        currencyCode: 'EGP',
      });
    } finally {
      await driver.close();
    }

    // === STAGE 2: Re-open and upgrade v2 -> v3, add interconnected Work & Payroll data ===
    driver = new BetterSqlite3Driver({ path: dbPath });
    let jobId: string;
    let shiftId: string;
    try {
      const m3 = await runMigrations(driver, MIGRATIONS.slice(0, 3), () => clock.nowIso());
      expect(m3.fromVersion).toBe(2);
      expect(m3.toVersion).toBe(3);
      expect(m3.applied).toEqual([3]);

      const ic3 = await driver.get<{ integrity_check: string }>('PRAGMA integrity_check');
      expect(ic3?.integrity_check).toBe('ok');
      expect(await driver.all('PRAGMA foreign_key_check')).toEqual([]);

      const ledger = new LedgerService(driver, clock, ids);
      const workCore = new WorkCoreService(driver, clock, ids);
      const payroll = new PayrollService(driver, workCore, ledger, clock, ids);

      // Verify v2 liquid balance survived: 20,000 - 50 - 1,000 = 18,950.00 EGP
      expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(1_895_000);

      const { job } = await workCore.createJob({
        bookId,
        titleEn: 'Night Clinic',
        titleAr: 'العيادة الليلية',
        employerName: 'Cairo Care',
        initialRate: {
          wageMode: 'HOURLY',
          baseRateMinor: 2_500, // 25.00 EGP/hr
          dailyStandardMin: 900,
          policy: { dailyThresholdMin: 900 },
          effectiveFrom: '2026-12-01',
        },
      });
      jobId = job.id;

      const plannedShift = await workCore.createShift({
        bookId,
        jobId,
        localDate: '2026-12-01',
        startLocalMin: 15 * 60,
        endLocalMin: 7 * 60,
        plannedUnpaidBreakMin: 60,
      });
      const shift = await workCore.completeShift({
        shiftId: plannedShift.id,
        actualStartUtc: plannedShift.plannedStartUtc,
        actualEndUtc: plannedShift.plannedEndUtc,
        actualUnpaidBreakMin: 60,
      });
      shiftId = shift.id;

      const period = await payroll.createPayPeriod({
        bookId,
        jobId,
        periodKind: 'MONTHLY',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      });
      await payroll.finalizePayPeriod({ payPeriodId: period.id });
      await payroll.recordPayReceipt({
        bookId,
        jobId,
        depositAccountId: cashId,
        receiptKind: 'PARTIAL',
        amountMinor: 20_000, // 200 EGP received out of 375 EGP earned
        localDate: '2026-12-10',
        idempotencyKey: 'upg-receipt-1',
        allocations: [{ payPeriodId: period.id, allocatedMinor: 20_000 }],
      });
    } finally {
      await driver.close();
    }

    // === STAGE 3: Re-open and upgrade v3 -> v4, add interconnected Phase 4 data ===
    driver = new BetterSqlite3Driver({ path: dbPath });
    try {
      const m4 = await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
      expect(m4.fromVersion).toBe(3);
      expect(m4.toVersion).toBe(LATEST_SCHEMA_VERSION);
      expect(m4.applied).toEqual([4, 5, 6, 7, 8]);
      expect(await getUserVersion(driver)).toBe(LATEST_SCHEMA_VERSION);

      const ledger = new LedgerService(driver, clock, ids);
      const workCore = new WorkCoreService(driver, clock, ids);
      const payroll = new PayrollService(driver, workCore, ledger, clock, ids);
      const schedules = new ScheduleService(driver, ledger, clock, ids);
      const gameya = new GameyaService(driver, ledger, clock, ids);
      const obligations = new ObligationsAndGoalsService(driver, ledger, clock, ids);
      const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
      const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
      const forecast = new ForecastService(
        driver,
        ledger,
        payroll,
        schedules,
        gameya,
        obligations,
        clock,
        ids,
      );
      const reports = new IntegratedReportsService(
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

      // Link v2 expense directly to v3 job & shift!
      await workExpenses.linkExpenseToWork({
        bookId,
        transactionId: commuteExpenseTxnId,
        jobId,
        shiftId,
        expenseKind: 'COMMUTE',
      });

      // Add Phase 4 schedule, Gameya, goal, scenario, reminder referencing v2 cash account
      await schedules.createSchedule({
        bookId,
        nameEn: 'Internet',
        kind: 'EXPENSE',
        frequency: 'MONTHLY',
        anchorDate: '2026-12-15',
        amountMinor: 30_000,
        sourceAccountId: cashId,
      });
      await schedules.generateOccurrencesUpTo(bookId, '2026-12-31');

      const circle = await gameya.createCircle({
        bookId,
        nameEn: 'Friends Circle',
        installmentMinor: 100_000,
        totalInstallments: 5,
        myTurnIndex: 2,
        startDate: '2026-12-01',
      });
      await gameya.payInstallment({
        circleId: circle.circle.id,
        turnNumber: 1,
        fundingAccountId: cashId,
        localDate: '2026-12-02',
      });

      const goal = await obligations.createSavingsGoal({
        bookId,
        nameEn: 'Laptop',
        targetMinor: 500_000,
      });
      await obligations.contributeToGoal({
        goalId: goal.id,
        fundingAccountId: cashId,
        amountMinor: 100_000,
        localDate: '2026-12-03',
      });

      await reminders.scheduleReminder({
        bookId,
        targetType: 'SHIFT',
        targetId: shiftId,
        titleEn: 'Shift start',
        remindAtUtc: '2026-12-20T12:00:00.000Z',
        localDate: '2026-12-20',
      });

      const rep = await reports.getIntegratedReport(bookId, '2026-12-01', '2026-12-31');
      // Earned = 15h * 25 EGP = 375.00 EGP (37500); Commute = 50.00 EGP (5000); True net = 325.00 EGP (32500)
      expect(rep.workTotals.earnedNetMinor).toBe(37_500);
      expect(rep.workTotals.netWorkCostMinor).toBe(5_000);
      expect(rep.workTotals.trueNetWorkProfitMinor).toBe(32_500);
      // Liquid = 1,895,000 + 20,000 (receipt) - 100,000 (gameya) - 100,000 (goal) = 1,715,000
      expect(rep.balances.availableLiquidMinor).toBe(1_715_000);
      expect(rep.balances.allocatedSavingsMinor).toBe(100_000);
      // Receivables = 100,000 (Omar loan) + 100,000 (Gameya right) = 200,000
      expect(rep.balances.receivablesMinor).toBe(200_000);

      // Forecast includes unpaid 175 EGP payroll + 300 EGP internet bill, without posting!
      const proj = await forecast.projectCashflow({
        bookId,
        startDate: '2026-12-01',
        horizonDays: 31,
      });
      expect(proj.startingLiquidMinor).toBe(1_715_000);
      expect(proj.expectedSalaryInflowMinor).toBe(17_500);
      expect(proj.scheduledBillsOutflowMinor).toBe(30_000);

      // Final whole-DB integrity, FK, and ledger balance checks
      const ic4 = await driver.get<{ integrity_check: string }>('PRAGMA integrity_check');
      expect(ic4?.integrity_check).toBe('ok');
      expect(await driver.all('PRAGMA foreign_key_check')).toEqual([]);
      expect((await ledger.verifyAllJournalsBalanced()).ok).toBe(true);
    } finally {
      await driver.close();
    }
  });
});
