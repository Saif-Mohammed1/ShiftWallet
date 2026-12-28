import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import {
  createDatabaseSnapshot,
  openEncryptedSwbak,
  sealEncryptedSwbak,
} from '../../src/services/backup/backupPackage';
import {
  restoreSnapshotToNewDatabase,
  type RestoreFileGateway,
} from '../../src/services/backup/restoreToNewFile';
import { BudgetService } from '../../src/services/budgetService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { ForecastService } from '../../src/services/phase4/forecastService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import {
  honestDeniedNotificationPort,
  ReminderService,
  type NotificationPermissionPort,
} from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { RefundHoldService } from '../../src/services/refundHoldService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

function nodeFileGateway(): RestoreFileGateway {
  return {
    async removeIfExists(path: string): Promise<void> {
      for (const s of ['', '-wal', '-shm']) {
        const p = `${path}${s}`;
        if (existsSync(p)) rmSync(p, { force: true });
      }
    },
    async swap(activePath: string, newPath: string, previousPath: string): Promise<void> {
      for (const s of ['-wal', '-shm']) {
        if (existsSync(`${activePath}${s}`)) rmSync(`${activePath}${s}`, { force: true });
        if (existsSync(`${newPath}${s}`)) rmSync(`${newPath}${s}`, { force: true });
      }
      if (existsSync(activePath)) {
        copyFileSync(activePath, previousPath);
        rmSync(activePath, { force: true });
      }
      renameSync(newPath, activePath);
    },
    async exists(path: string): Promise<boolean> {
      return existsSync(path);
    },
  };
}

describe('Phase 4 Integrated Product Services (T11, T17, T18, T35-T38, T40, T48 & Full-DB Backup/Restore)', () => {
  let dir: string;
  let dbPath: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let people: PeopleDebtService;
  let refunds: RefundHoldService;
  let budgets: BudgetService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let schedules: ScheduleService;
  let gameya: GameyaService;
  let obligations: ObligationsAndGoalsService;
  let workExpenses: WorkExpenseService;
  let reminders: ReminderService;
  let forecast: ForecastService;
  let reports: IntegratedReportsService;
  let bookId: string;
  let cashId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p4-'));
    dbPath = join(dir, 'phase4.db');
    driver = new BetterSqlite3Driver({ path: dbPath });
    clock = new FixedClock('2026-12-01T09:00:00.000Z');
    ids = new SequentialIdGenerator('p4');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'p4-test');

    ledger = new LedgerService(driver, clock, ids);
    people = new PeopleDebtService(driver, ledger, clock, ids);
    refunds = new RefundHoldService(driver, ledger, clock, ids);
    budgets = new BudgetService(driver, clock, ids);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    schedules = new ScheduleService(driver, ledger, clock, ids);
    gameya = new GameyaService(driver, ledger, clock, ids);
    obligations = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    forecast = new ForecastService(
      driver,
      ledger,
      payroll,
      schedules,
      gameya,
      obligations,
      clock,
      ids,
    );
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
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    cashId = cash.id;
    await ledger.postOpeningBalance({
      bookId,
      accountId: cashId,
      amountMinor: 5_000_000, // 50,000.00 EGP
      localDate: '2026-12-01',
    });
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  it('T11: Egyptian Gameya 50K (10x5K) tracks pre-payout right, zeroes right at payout, books 35K liability, zero fake income/expense', async () => {
    const circle = await gameya.createCircle({
      bookId,
      nameEn: 'Family Gameya',
      installmentMinor: 500_000, // 5,000 EGP
      totalInstallments: 10,
      myTurnIndex: 4,
      startDate: '2026-10-01',
    });

    // Pay 3 installments BEFORE payout (15,000 EGP)
    for (let t = 1; t <= 3; t += 1) {
      await gameya.payInstallment({
        circleId: circle.circle.id,
        turnNumber: t,
        fundingAccountId: cashId,
        localDate: '2026-12-01',
      });
    }
    const beforePayout = await gameya.getCircleStatus(circle.circle.id);
    expect(beforePayout.receivableRightMinor).toBe(1_500_000);
    expect(beforePayout.liabilityObligationMinor).toBe(0);

    const flowBefore = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-01-01', '2026-12-31');
    expect(flowBefore.grossIncomeMinor).toBe(0);
    expect(flowBefore.grossExpenseMinor).toBe(0);

    // Record 50,000 EGP payout -> Receivable drops to 0, Liability becomes 35,000 EGP!
    const afterPayout = await gameya.recordPayout({
      circleId: circle.circle.id,
      depositAccountId: cashId,
      payoutDate: '2026-12-05',
    });
    expect(afterPayout.payoutReceived).toBe(true);
    expect(afterPayout.receivableRightMinor).toBe(0);
    expect(afterPayout.liabilityObligationMinor).toBe(3_500_000);

    const balAfterPayout = await ledger.getBookBalancesSummary(bookId);
    // Cash = 50,000 - 15,000 + 50,000 = 85,000 EGP; Liabilities = 35,000 EGP; Net worth stays 50,000 EGP!
    expect(balAfterPayout.availableLiquidMinor).toBe(8_500_000);
    expect(balAfterPayout.receivablesMinor).toBe(0);
    expect(balAfterPayout.liabilitiesMinor).toBe(3_500_000);
    expect(balAfterPayout.netWorthMinor).toBe(5_000_000);

    // ZERO fake income or expense!
    const flowAfter = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-01-01', '2026-12-31');
    expect(flowAfter.grossIncomeMinor).toBe(0);
    expect(flowAfter.grossExpenseMinor).toBe(0);

    // Pay remaining 7 turns -> Liability clears to 0, circle COMPLETED, Cash back to 50,000 EGP!
    for (let t = 4; t <= 10; t += 1) {
      await gameya.payInstallment({
        circleId: circle.circle.id,
        turnNumber: t,
        fundingAccountId: cashId,
        localDate: '2026-12-10',
      });
    }
    const finalStatus = await gameya.getCircleStatus(circle.circle.id);
    expect(finalStatus.liabilityObligationMinor).toBe(0);
    expect(finalStatus.circle.status).toBe('COMPLETED');
    expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(5_000_000);

    // Append-only trigger blocks mutating circle_payouts (B-010 safe try/catch)
    let triggerErr: unknown;
    try {
      await driver.run('DELETE FROM circle_payouts');
    } catch (e) {
      triggerErr = e;
    }
    expect(String((triggerErr as { message?: string })?.message ?? triggerErr)).toContain('append-only');
  });

  it('T17, T18, T48: Recurring schedules deduplicate across app restarts, skip preserves history, template edits update only PLANNED', async () => {
    const sch = await schedules.createSchedule({
      bookId,
      nameEn: 'Rent',
      kind: 'EXPENSE',
      frequency: 'MONTHLY',
      anchorDate: '2026-10-01',
      amountMinor: 100_000, // 1,000 EGP
      sourceAccountId: cashId,
    });

    const gen1 = await schedules.generateOccurrencesUpTo(bookId, '2026-12-31');
    expect(gen1.createdCount).toBe(3); // Oct, Nov, Dec

    // Post Oct once
    const oct = gen1.occurrences.find((o) => o.occurrenceDate === '2026-10-01')!;
    const p1 = await schedules.postOccurrence({ occurrenceId: oct.id });
    expect(p1.deduplicated).toBe(false);

    // Simulate cold app restart: close and reopen SQLite DB!
    await driver.close();
    driver = new BetterSqlite3Driver({ path: dbPath });
    ledger = new LedgerService(driver, clock, ids);
    schedules = new ScheduleService(driver, ledger, clock, ids);

    // Re-running generation after restart creates ZERO duplicates (T17)
    const genAfterRestart = await schedules.generateOccurrencesUpTo(bookId, '2026-12-31');
    expect(genAfterRestart.createdCount).toBe(0);
    expect(genAfterRestart.occurrences.length).toBe(3);

    // Re-posting Oct after restart is deduplicated (1 journal only — T18)
    const p2 = await schedules.postOccurrence({ occurrenceId: oct.id });
    expect(p2.deduplicated).toBe(true);
    expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(4_900_000);

    // Skip Nov, then edit template amount to 1,200 EGP (T48)
    const nov = genAfterRestart.occurrences.find((o) => o.occurrenceDate === '2026-11-01')!;
    await schedules.skipOccurrence(nov.id, 'Waived');
    await schedules.updateScheduleTemplate({ scheduleId: sch.id, amountMinor: 120_000 });

    const allOccs = await schedules.listOccurrences(bookId);
    expect(allOccs.find((o) => o.occurrenceDate === '2026-10-01')?.amountMinor).toBe(100_000);
    expect(allOccs.find((o) => o.occurrenceDate === '2026-10-01')?.status).toBe('POSTED');
    expect(allOccs.find((o) => o.occurrenceDate === '2026-11-01')?.status).toBe('SKIPPED');
    expect(allOccs.find((o) => o.occurrenceDate === '2026-12-01')?.amountMinor).toBe(120_000);
    expect(allOccs.find((o) => o.occurrenceDate === '2026-12-01')?.status).toBe('PLANNED');
  });

  it('Installments & Savings Goals keep principal/savings out of consumer expenses and separate ALLOCATED_SAVINGS from Available Liquid', async () => {
    const plan = await obligations.createInstallmentPlan({
      bookId,
      nameEn: 'Phone Plan',
      principalMinor: 400_000, // 4,000 EGP
      feeTotalMinor: 40_000, // 400 EGP financing fee
      totalInstallments: 4,
      startDate: '2026-12-01',
    });
    expect(plan.remainingLiabilityMinor).toBe(400_000);

    const afterPay1 = await obligations.payInstallment({
      planId: plan.id,
      installmentNumber: 1,
      fundingAccountId: cashId,
      localDate: '2026-12-02',
    });
    expect(afterPay1.remainingLiabilityMinor).toBe(300_000);
    // Only the 100 EGP fee is booked as EXPENSE — the 1,000 EGP principal is NOT consumer expense!
    const flowAfterInst = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-01-01', '2026-12-31');
    expect(flowAfterInst.grossExpenseMinor).toBe(10_000);

    // Savings Goal contribution moves 5,000 EGP from LIQUID -> ALLOCATED_SAVINGS (zero expense!)
    const goal = await obligations.createSavingsGoal({
      bookId,
      nameEn: 'Emergency Fund',
      targetMinor: 1_000_000,
    });
    const goalAfter = await obligations.contributeToGoal({
      goalId: goal.id,
      fundingAccountId: cashId,
      amountMinor: 500_000,
      localDate: '2026-12-03',
    });
    expect(goalAfter.savedMinor).toBe(500_000);
    expect(goalAfter.percentComplete).toBe(50);

    const bal = await ledger.getBookBalancesSummary(bookId);
    expect(bal.allocatedSavingsMinor).toBe(500_000);
    expect(bal.availableLiquidMinor).toBe(5_000_000 - 110_000 - 500_000);
    const flowAfterGoal = await ledger.getPeriodIncomeExpenseSummary(bookId, '2026-01-01', '2026-12-31');
    expect(flowAfterGoal.grossExpenseMinor).toBe(10_000); // Goal transfer added 0 consumer expense!
  });

  it('T35, T36, T37: Work expense links prevent double-counting, refunds lower work cost once, and net hourly rate matches exact math (or null at 0h)', async () => {
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Hospital Shift',
      employerName: 'Central Hospital',
      initialRate: {
        wageMode: 'HOURLY',
        baseRateMinor: 2_500, // 25.00 EGP/hr
        dailyStandardMin: 900, // 15h standard shift (flat rate for T36)
        policy: { dailyThresholdMin: 900 },
        effectiveFrom: '2026-12-01',
      },
    });
    const { job: zeroHourJob } = await workCore.createJob({
      bookId,
      titleEn: 'Standby Job',
      employerName: 'Standby Corp',
      initialRate: {
        wageMode: 'HOURLY',
        baseRateMinor: 3_000,
        effectiveFrom: '2026-12-01',
      },
    });

    // 15 paid hours (960m gross - 60m break = 900m) -> 375.00 EGP (37500 minor)
    const s1 = await workCore.createShift({
      bookId,
      jobId: job.id,
      localDate: '2026-12-01',
      startLocalMin: 15 * 60,
      endLocalMin: 7 * 60,
      plannedUnpaidBreakMin: 60,
    });
    await workCore.completeShift({
      shiftId: s1.id,
      actualStartUtc: s1.plannedStartUtc,
      actualEndUtc: s1.plannedEndUtc,
      actualUnpaidBreakMin: 60,
    });
    await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      periodKind: 'MONTHLY',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    // Commute 50 EGP + Food 35 EGP = 85 EGP
    const commuteTxn = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 5_000,
      fundingSources: [{ accountId: cashId, amountMinor: 5_000 }],
      localDate: '2026-12-01',
      note: 'Commute',
    });
    const foodTxn = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 3_500,
      fundingSources: [{ accountId: cashId, amountMinor: 3_500 }],
      localDate: '2026-12-01',
      note: 'Shift lunch',
    });

    await workExpenses.linkExpenseToWork({
      bookId,
      transactionId: commuteTxn.transactionId,
      jobId: job.id,
      expenseKind: 'COMMUTE',
    });
    await workExpenses.linkExpenseToWork({
      bookId,
      transactionId: foodTxn.transactionId,
      jobId: job.id,
      expenseKind: 'FOOD',
    });

    // Attempting to double-link the already-allocated commute expense MUST fail!
    let doubleLinkErr: unknown;
    try {
      await workExpenses.linkExpenseToWork({
        bookId,
        transactionId: commuteTxn.transactionId,
        jobId: job.id,
        expenseKind: 'COMMUTE',
      });
    } catch (e) {
      doubleLinkErr = e;
    }
    expect(doubleLinkErr).toBeInstanceOf(DomainError);
    expect((doubleLinkErr as DomainError).code).toBe('WORK_EXPENSE_LINK_EXCEEDS_TOTAL');

    // Refund 20 EGP on food -> Net work cost becomes 65 EGP (6500 minor); gross earnings stay 375 EGP! (T35)
    await refunds.postRefund({
      bookId,
      originalTransactionId: foodTxn.transactionId,
      refundToAccountId: cashId,
      amountMinor: 2_000,
      localDate: '2026-12-02',
      note: 'Partial meal refund',
    });

    const profit = await workExpenses.getJobProfitabilityReport(bookId, job.id, '2026-12-01', '2026-12-31');
    expect(profit.earnedNetMinor).toBe(37_500);
    expect(profit.grossWorkCostMinor).toBe(8_500);
    expect(profit.refundedWorkCostMinor).toBe(2_000);
    expect(profit.netWorkCostMinor).toBe(6_500);
    expect(profit.trueNetWorkProfitMinor).toBe(31_000);
    // (375 - 65) / 15 = 20.6666... -> 2067 minor units (20.67 EGP/hr — exact T36!)
    expect(profit.effectiveNetHourlyRateMinor).toBe(2_067);

    // Zero-hour job returns null (N/A — exact T37!)
    const zeroProfit = await workExpenses.getJobProfitabilityReport(
      bookId,
      zeroHourJob.id,
      '2026-12-01',
      '2026-12-31',
    );
    expect(zeroProfit.effectiveNetHourlyRateMinor).toBeNull();
  });

  it('T38, X08, T40: Non-posting forecast scenarios mutate 0 ledger rows, work-vs-off day spending & savings rate are exact, and denied reminder permission is disclosed honestly', async () => {
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Day Shift',
      employerName: 'Nile Ops',
      initialRate: {
        wageMode: 'MONTHLY',
        baseRateMinor: 600_000, // 6,000 EGP/mo
        monthlySalaryMinor: 600_000,
        effectiveFrom: '2026-12-01',
      },
    });
    const ds = await workCore.createShift({
      bookId,
      jobId: job.id,
      localDate: '2026-12-05',
      startLocalMin: 9 * 60,
      endLocalMin: 17 * 60,
      plannedUnpaidBreakMin: 0,
    });
    await workCore.completeShift({
      shiftId: ds.id,
      actualStartUtc: ds.plannedStartUtc,
      actualEndUtc: ds.plannedEndUtc,
      actualUnpaidBreakMin: 0,
    });
    const period = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      periodKind: 'MONTHLY',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    await payroll.finalizePayPeriod({ payPeriodId: period.id });

    // Unreceived salary MUST NOT appear in Available Liquid!
    expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(5_000_000);

    // Expense on work day (2026-12-05) = 100 EGP; Expense on off day (2026-12-06) = 250 EGP
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 10_000,
      fundingSources: [{ accountId: cashId, amountMinor: 10_000 }],
      localDate: '2026-12-05',
      note: 'Work day coffee',
    });
    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 25_000,
      fundingSources: [{ accountId: cashId, amountMinor: 25_000 }],
      localDate: '2026-12-06',
      note: 'Off day groceries',
    });

    // Before any income, savingsRatePercent MUST be null (never divide by zero!)
    const repBeforeIncome = await reports.getIntegratedReport(bookId, '2026-12-01', '2026-12-31');
    expect(repBeforeIncome.savingsRatePercent).toBeNull();
    expect(repBeforeIncome.workVsOffDays.workDaysCount).toBe(1);
    expect(repBeforeIncome.workVsOffDays.workDayExpenseMinor).toBe(10_000);
    expect(repBeforeIncome.workVsOffDays.offDayExpenseMinor).toBe(25_000);
    // Monthly fixed 6,000 EGP with only 1 shift (8h out of 176h standard) MUST NOT show misleading 750 EGP/hr!
    expect(repBeforeIncome.workTotals.overallHourlyRateBasis).toBe('INCOMPLETE_FIXED_PERIOD');
    expect(repBeforeIncome.workTotals.overallEffectiveNetHourlyMinor).toBeNull();
    // Standard estimate = 6,000 EGP / (22 days * 8h = 176h) = 34.09 EGP/hr (3409 minor)
    expect(repBeforeIncome.workTotals.overallEstimatedStandardHourlyMinor).toBe(3_409);
    expect(repBeforeIncome.jobReports[0]?.hourlyRateBasis).toBe('INCOMPLETE_FIXED_PERIOD');
    expect(repBeforeIncome.jobReports[0]?.effectiveNetHourlyRateMinor).toBeNull();
    expect(repBeforeIncome.jobReports[0]?.estimatedStandardHourlyMinor).toBe(3_409);

    // Receive partial 1,000 EGP salary -> Income = 1,000 EGP, Expense = 350 EGP -> Savings Rate = 65%!
    await payroll.recordPayReceipt({
      bookId,
      jobId: job.id,
      depositAccountId: cashId,
      receiptKind: 'PARTIAL',
      amountMinor: 100_000,
      localDate: '2026-12-10',
      idempotencyKey: 'p4-rec-1',
      allocations: [{ payPeriodId: period.id, allocatedMinor: 100_000 }],
    });
    const repAfterIncome = await reports.getIntegratedReport(bookId, '2026-12-01', '2026-12-31');
    expect(repAfterIncome.savingsRatePercent).toBe(65);

    // Forecast T38: create, edit, add event, project, delete -> ZERO ledger mutations!
    const txnCountBefore = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM financial_transactions'))!.c;
    const jeCountBefore = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_entries'))!.c;

    const sc = await forecast.createScenario({ bookId, nameEn: 'New Phone', horizonDays: 31 });
    await forecast.addScenarioEvent({
      scenarioId: sc.id,
      eventDate: '2026-12-15',
      direction: 'OUTFLOW',
      amountMinor: 200_000,
      label: 'Phone purchase',
      confidence: 'EXPECTED',
    });
    await forecast.addScenarioEvent({
      scenarioId: sc.id,
      eventDate: '2026-12-20',
      direction: 'INFLOW',
      amountMinor: 50_000,
      label: 'Uncertain bonus',
      confidence: 'UNCERTAIN',
    });
    const proj = await forecast.projectCashflow({
      bookId,
      startDate: '2026-12-01',
      horizonDays: 31,
      scenarioId: sc.id,
    });
    // Remaining unpaid salary is 5,000 EGP (NOT 6,000 EGP — zero double-counting of received 1,000 EGP!)
    expect(proj.expectedSalaryInflowMinor).toBe(500_000);
    // Starting liquid = 5,000,000 - 35,000 + 100,000 = 5,065,000; -200,000 phone +500,000 salary = 5,365,000
    expect(proj.startingLiquidMinor).toBe(5_065_000);
    expect(proj.endingProjectedLiquidMinor).toBe(5_365_000);
    expect(proj.minimumProjectedLiquidMinor).toBe(4_865_000);
    expect(proj.minimumProjectedDate).toBe('2026-12-15');

    await forecast.deleteScenario(sc.id);
    expect((await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM financial_transactions'))!.c).toBe(
      txnCountBefore,
    );
    expect((await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_entries'))!.c).toBe(
      jeCountBefore,
    );

    // T40: Honest Reminders — DENIED vs GRANTED
    const deniedRec = await reminders.scheduleReminder({
      bookId,
      targetType: 'SHIFT',
      titleEn: 'Shift tomorrow',
      remindAtUtc: '2026-12-12T06:00:00.000Z',
      localDate: '2026-12-12',
    });
    expect(deniedRec.status).toBe('PERMISSION_DENIED');
    expect(deniedRec.osNotificationId).toBeNull();

    const grantedPort: NotificationPermissionPort = {
      checkPermission: async () => 'GRANTED',
      scheduleLocalNotification: async ({ id }) => `os-notif-${id}`,
    };
    const grantedReminders = new ReminderService(driver, grantedPort, clock, ids);
    const okRec = await grantedReminders.scheduleReminder({
      bookId,
      targetType: 'BILL',
      titleEn: 'Pay rent',
      remindAtUtc: '2026-12-28T09:00:00.000Z',
      localDate: '2026-12-28',
    });
    expect(okRec.status).toBe('SCHEDULED');
    expect(okRec.osNotificationId).toMatch(/^os-notif-/);
  });

  it('Full Integrated DB Backup & Atomic Restore preserves Finance, People, Budgets, Work, Payroll, Schedules, Gameya, Goals, Installments, Work Links, Scenarios & Reminders', async () => {
    // Populate ALL interconnected modules!
    const friend = await people.createPerson({ bookId, name: 'Kareem' });
    await people.lendMoney({
      bookId,
      personId: friend.id,
      fundingAccountId: cashId,
      amountMinor: 50_000,
      currencyCode: 'EGP',
      localDate: '2026-12-01',
    });
    await budgets.createBudget({
      bookId,
      nameEn: 'Transport',
      nameAr: 'مواصلات',
      periodKind: 'MONTHLY',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      limitMinor: 100_000,
      currencyCode: 'EGP',
    });
    const exp = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 8_000,
      fundingSources: [{ accountId: cashId, amountMinor: 8_000 }],
      localDate: '2026-12-02',
      note: 'Uber to shift',
    });
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'ER Shift',
      employerName: 'Med Center',
      initialRate: {
        wageMode: 'HOURLY',
        baseRateMinor: 4_000,
        effectiveFrom: '2026-12-01',
      },
    });
    const plannedEr = await workCore.createShift({
      bookId,
      jobId: job.id,
      localDate: '2026-12-02',
      startLocalMin: 18 * 60,
      endLocalMin: 4 * 60,
      plannedUnpaidBreakMin: 0,
    });
    const shift = await workCore.completeShift({
      shiftId: plannedEr.id,
      actualStartUtc: plannedEr.plannedStartUtc,
      actualEndUtc: plannedEr.plannedEndUtc,
      actualUnpaidBreakMin: 0,
    });
    await workExpenses.linkExpenseToWork({
      bookId,
      transactionId: exp.transactionId,
      jobId: job.id,
      shiftId: shift.id,
      expenseKind: 'COMMUTE',
    });
    const period = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      periodKind: 'MONTHLY',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    await payroll.finalizePayPeriod({ payPeriodId: period.id });
    await payroll.recordPayReceipt({
      bookId,
      jobId: job.id,
      depositAccountId: cashId,
      receiptKind: 'PARTIAL',
      amountMinor: 20_000,
      localDate: '2026-12-04',
      idempotencyKey: 'full-bak-rec-1',
      allocations: [{ payPeriodId: period.id, allocatedMinor: 20_000 }],
    });
    await schedules.createSchedule({
      bookId,
      nameEn: 'Electricity',
      kind: 'EXPENSE',
      frequency: 'MONTHLY',
      anchorDate: '2026-12-10',
      amountMinor: 15_000,
      sourceAccountId: cashId,
    });
    const occs = await schedules.generateOccurrencesUpTo(bookId, '2026-12-31');
    await schedules.postOccurrence({ occurrenceId: occs.occurrences[0]!.id });

    const circle = await gameya.createCircle({
      bookId,
      nameEn: 'Work Gameya',
      installmentMinor: 100_000,
      totalInstallments: 4,
      myTurnIndex: 2,
      startDate: '2026-11-01',
    });
    await gameya.payInstallment({
      circleId: circle.circle.id,
      turnNumber: 1,
      fundingAccountId: cashId,
      localDate: '2026-12-01',
    });
    await gameya.recordPayout({
      circleId: circle.circle.id,
      depositAccountId: cashId,
      payoutDate: '2026-12-05',
    });

    const plan = await obligations.createInstallmentPlan({
      bookId,
      nameEn: 'Monitor',
      principalMinor: 200_000,
      totalInstallments: 2,
      startDate: '2026-12-01',
    });
    await obligations.payInstallment({
      planId: plan.id,
      installmentNumber: 1,
      fundingAccountId: cashId,
      localDate: '2026-12-06',
    });
    const goal = await obligations.createSavingsGoal({
      bookId,
      nameEn: 'Travel',
      targetMinor: 300_000,
    });
    await obligations.contributeToGoal({
      goalId: goal.id,
      fundingAccountId: cashId,
      amountMinor: 75_000,
      localDate: '2026-12-07',
    });
    const sc = await forecast.createScenario({ bookId, nameEn: 'Holiday' });
    await forecast.addScenarioEvent({
      scenarioId: sc.id,
      eventDate: '2026-12-25',
      direction: 'OUTFLOW',
      amountMinor: 40_000,
      label: 'Gifts',
    });
    await reminders.scheduleReminder({
      bookId,
      targetType: 'GAMEYA',
      targetId: circle.circle.id,
      titleEn: 'Next Gameya Turn',
      remindAtUtc: '2026-12-29T09:00:00.000Z',
      localDate: '2026-12-29',
    });

    const reportBefore = await reports.getIntegratedReport(bookId, '2026-12-01', '2026-12-31');

    // Seal encrypted .swbak and atomically restore into a fresh target DB file!
    const snap = await createDatabaseSnapshot(driver, clock.nowIso());
    const sealed = await sealEncryptedSwbak(
      snap,
      'Phase4StrongPass!',
      { getRandomBytes: async (n) => new Uint8Array(nodeRandomBytes(n)) },
      { kdfIterations: 2_000 },
    );
    const opened = openEncryptedSwbak(sealed.bytes, 'Phase4StrongPass!');

    const restoredPath = join(dir, 'restored_full.db');
    const initTarget = new BetterSqlite3Driver({ path: restoredPath });
    await runMigrations(initTarget, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(initTarget, 'REAL', () => clock.nowIso(), 'fresh-target');
    await initTarget.close();

    const restoreRes = await restoreSnapshotToNewDatabase(
      opened.snapshot,
      restoredPath,
      `${restoredPath}.new`,
      `${restoredPath}.prev`,
      {
        files: nodeFileGateway(),
        expectedVersion: LATEST_SCHEMA_VERSION,
        now: () => clock.nowIso(),
        readTargetKind: async () => 'REAL',
        openDatabaseAt: async (p) => new BetterSqlite3Driver({ path: p }),
      },
    );
    expect(restoreRes.rowCount).toBeGreaterThan(25);

    // Open restored DB and verify EVERY integrated metric matches 100%!
    const restoredDriver = new BetterSqlite3Driver({ path: restoredPath });
    try {
      const rLedger = new LedgerService(restoredDriver, clock, ids);
      const rWork = new WorkCoreService(restoredDriver, clock, ids);
      const rPayroll = new PayrollService(restoredDriver, rWork, rLedger, clock, ids);
      const rSched = new ScheduleService(restoredDriver, rLedger, clock, ids);
      const rGameya = new GameyaService(restoredDriver, rLedger, clock, ids);
      const rObl = new ObligationsAndGoalsService(restoredDriver, rLedger, clock, ids);
      const rWorkExp = new WorkExpenseService(restoredDriver, rWork, rPayroll, clock, ids);
      const rRem = new ReminderService(restoredDriver, honestDeniedNotificationPort, clock, ids);
      const rReports = new IntegratedReportsService(
        restoredDriver,
        rLedger,
        rWork,
        rPayroll,
        rWorkExp,
        rSched,
        rGameya,
        rObl,
        rRem,
      );

      const reportAfter = await rReports.getIntegratedReport(bookId, '2026-12-01', '2026-12-31');
      expect(reportAfter).toEqual(reportBefore);
      expect((await rLedger.verifyAllJournalsBalanced()).ok).toBe(true);
      expect(await restoredDriver.all('PRAGMA foreign_key_check')).toEqual([]);
    } finally {
      await restoredDriver.close();
    }
  });
});
