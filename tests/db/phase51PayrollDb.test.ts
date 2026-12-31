import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { getUserVersion, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

describe('Phase 5.1 Schema v8 DB Persistence, Custom OT CRUD, Comp-Off & Guards (P27–P35, B-035)', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let work: WorkCoreService;
  let payroll: PayrollService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p51-payroll-'));
    driver = new BetterSqlite3Driver({ path: join(dir, 'test.db') });
    clock = new FixedClock('2026-12-20T09:00:00.000Z');
    ids = new SequentialIdGenerator();
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    ledger = new LedgerService(driver, clock, ids);
    work = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, work, ledger, clock, ids);
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('P27–P30: persists Schema v8 job OT rules, multiple non-overlapping OT entries, override, reset to default, and overlap rejection', async () => {
    const book = await ledger.bootstrapBook();
    const { job } = await work.createJob({
      bookId: book.id,
      titleEn: 'Factory Tech',
      employerName: 'Delta',
      initialRate: {
        effectiveFrom: '2026-12-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 600_000,
        monthlySalaryMinor: 600_000,
        dailyStandardMin: 720,
        monthlyAbsenceDivisorMode: 'FIXED_30',
        monthlySalaryMode: 'FIXED_MONTHLY',
        monthlyOvertimeEnabled: true,
        otDivisorMode: 'FIXED_30',
        otStandardDayMin: 720,
        otRateMode: 'MULTIPLIER',
        policy: {
          dailyThresholdMin: 720,
          weeklyThresholdMin: 0,
          overtimeRateBps: 15000, // 1.5x default
          overtimeMode: 'TOTAL_MULTIPLIER',
          roundingMinutes: 1,
        },
      },
    });

    const shift = await work.createShift({
      bookId: book.id,
      jobId: job.id,
      localDate: '2026-12-05',
      startLocalMin: 480,
      endLocalMin: 1200, // 12h
    });

    // Entry 1: 1h × 1.0 (override) = 16.67 (1667)
    const e1 = await work.addOvertimeEntry({
      bookId: book.id,
      jobId: job.id,
      shiftId: shift.id,
      localDate: '2026-12-05',
      startMinuteOfDay: 1200,
      endMinuteOfDay: 1260,
      durationMin: 60,
      rateMode: 'MULTIPLIER',
      multiplierBps: 10000,
      isOverride: true,
      note: 'First hour normal',
    });

    // Entry 2: 2h × 3.0 (override) = 100.00 (10000)
    const e2 = await work.addOvertimeEntry({
      bookId: book.id,
      jobId: job.id,
      shiftId: shift.id,
      localDate: '2026-12-05',
      startMinuteOfDay: 1260,
      endMinuteOfDay: 1380,
      durationMin: 120,
      rateMode: 'MULTIPLIER',
      multiplierBps: 30000,
      isOverride: true,
      note: 'Urgent night repair',
    });

    // Overlapping timed entry MUST be rejected!
    await expect(
      work.addOvertimeEntry({
        bookId: book.id,
        jobId: job.id,
        shiftId: shift.id,
        localDate: '2026-12-05',
        startMinuteOfDay: 1230,
        endMinuteOfDay: 1290,
        durationMin: 60,
      }),
    ).rejects.toThrow(DomainError);

    const period = await payroll.createPayPeriod({
      bookId: book.id,
      jobId: job.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    const summary1 = await payroll.calculatePayPeriodSummary(period.id);
    expect(summary1.calculation.earned.overtimePayMinor).toBe(11667); // 1667 + 10000
    expect(summary1.calculation.earned.netMinor).toBe(611_667);

    // Calendar cell carries overtime entries cleanly
    const cal = await work.getMonthlyCalendar({
      bookId: book.id,
      year: 2026,
      month: 12,
      jobId: job.id,
    });
    expect(cal[4]!.overtimeEntries).toHaveLength(2);

    // Reset e2 to job default (1.5x -> 2h = 50.00 = 5000 minor)
    await work.resetOvertimeEntryToJobDefault(e2.id);
    const e2Reset = await work.getOvertimeEntryOrThrow(e2.id);
    expect(e2Reset.isOverride).toBe(false);
    expect(e2Reset.multiplierBps).toBeNull();

    const summary2 = await payroll.calculatePayPeriodSummary(period.id);
    expect(summary2.calculation.earned.overtimePayMinor).toBe(1667 + 5000);
    expect(e1.id).toBeTruthy();
  });

  it('P31–P33: persists holiday comp-off ledger on finalize and keeps finalized snapshot immutable after future rate changes', async () => {
    const book = await ledger.bootstrapBook();
    const { job } = await work.createJob({
      bookId: book.id,
      titleEn: 'Nurse',
      employerName: 'Hospital',
      initialRate: {
        effectiveFrom: '2026-12-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 600_000,
        monthlySalaryMinor: 600_000,
        dailyStandardMin: 480,
        monthlyAbsenceDivisorMode: 'FIXED_30',
        holidayWorkPolicy: 'COMP_OFF_ONLY',
      },
    });

    const sh = await work.createShift({
      bookId: book.id,
      jobId: job.id,
      localDate: '2026-12-10',
      startLocalMin: 480,
      endLocalMin: 960,
      dayClassification: 'HOLIDAY',
    });
    await work.completeShift({
      shiftId: sh.id,
      actualStartUtc: sh.plannedStartUtc,
      actualEndUtc: sh.plannedEndUtc,
    });

    const period = await payroll.createPayPeriod({
      bookId: book.id,
      jobId: job.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    await payroll.finalizePayPeriod({ payPeriodId: period.id });

    // Comp-off balance recorded once
    expect(await work.getCompOffBalanceMinutes(book.id, job.id)).toBe(480);

    // Rate raise from Jan 2027 must NOT affect finalized Dec 2026 snapshot
    await work.createPayRateVersion({
      jobId: job.id,
      bookId: book.id,
      effectiveFrom: '2027-01-01',
      wageMode: 'MONTHLY',
      baseRateMinor: 900_000,
      monthlySalaryMinor: 900_000,
      holidayWorkPolicy: 'EXTRA_2X_DAY',
    });
    const decAfter = await payroll.calculatePayPeriodSummary(period.id);
    expect(decAfter.calculation.payableNetMinor).toBe(600_000);
    expect(decAfter.calculation.earned.compOffEarnedMinutes).toBe(480);
  });

  it('P34–P35 (B-035): rejects cross-book job/period linkage in PayrollService & WorkCoreService and upgrades v7→v8 cleanly', async () => {
    const bookA = await ledger.bootstrapBook({ bookId: 'book_a', name: 'Book A', reportingCurrency: 'EGP' });
    const bookB = await ledger.bootstrapBook({ bookId: 'book_b', name: 'Book B', reportingCurrency: 'EGP' });
    const acctB = await ledger.createAccount({
      bookId: bookB.id,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      nameEn: 'Cash B',
      nameAr: 'كاش ب',
      currencyCode: 'EGP',
    });

    const { job: jobA } = await work.createJob({
      bookId: bookA.id,
      titleEn: 'Job A',
      employerName: 'Corp A',
      initialRate: {
        effectiveFrom: '2026-12-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 500_000,
        monthlySalaryMinor: 500_000,
      },
    });
    const periodA = await payroll.createPayPeriod({
      bookId: bookA.id,
      jobId: jobA.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    // Cross-book createPayPeriod rejected
    await expect(
      payroll.createPayPeriod({
        bookId: bookB.id,
        jobId: jobA.id,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      }),
    ).rejects.toMatchObject({ code: 'CROSS_BOOK_MISMATCH' });

    // Cross-book recordPayReceipt rejected
    await expect(
      payroll.recordPayReceipt({
        bookId: bookB.id,
        jobId: jobA.id,
        depositAccountId: acctB.id,
        receiptKind: 'SALARY',
        amountMinor: 100_000,
        localDate: '2026-12-20',
        idempotencyKey: 'cross-book-test',
        allocations: [{ payPeriodId: periodA.id, allocatedMinor: 100_000 }],
      }),
    ).rejects.toMatchObject({ code: 'CROSS_BOOK_MISMATCH' });

    // Verify clean v7 -> v8 upgrade preserves existing rows and sets safe defaults
    const v7Path = join(dir, 'v7-upgrade.db');
    const v7Driver = new BetterSqlite3Driver({ path: v7Path });
    try {
      await runMigrations(v7Driver, MIGRATIONS.slice(0, 7), () => clock.nowIso());
      expect(await getUserVersion(v7Driver)).toBe(7);
      const l7 = new LedgerService(v7Driver, clock, ids);
      const w7 = new WorkCoreService(v7Driver, clock, ids);
      const b7 = await l7.bootstrapBook();
      const { job: legacyJob } = await w7.createJob({
        bookId: b7.id,
        titleEn: 'Legacy V7 Job',
        employerName: 'Old Co',
        initialRate: {
          effectiveFrom: '2026-01-01',
          wageMode: 'MONTHLY',
          baseRateMinor: 600_000,
          monthlySalaryMinor: 600_000,
        },
      });
      const up = await runMigrations(v7Driver, MIGRATIONS, () => clock.nowIso());
      expect(up.fromVersion).toBe(7);
      expect(up.toVersion).toBe(LATEST_SCHEMA_VERSION);
      expect(up.applied).toEqual([8]);

      const rates = await w7.listPayRateVersions(legacyJob.id);
      expect(rates[0]!.monthlySalaryMode).toBe('FIXED_MONTHLY');
      expect(rates[0]!.monthlyOvertimeEnabled).toBe(false);
      expect(rates[0]!.otDivisorMode).toBe('INHERIT_ABSENCE');
      expect(rates[0]!.holidayWorkPolicy).toBe('INCLUDED_NO_EXTRA');
    } finally {
      await v7Driver.close();
    }
  });
});
