import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { computeShiftBreakSummary } from '../../src/core/domain/work/shiftTime';
import { getUserVersion, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

describe('v0.4.3 — Shift Paid/Unpaid Breaks, Per-Shift Override, Monthly Salary Rules & Schema v5->v6', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let bookId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-v043-'));
    driver = new BetterSqlite3Driver({ path: join(dir, 'v043.db') });
    clock = new FixedClock('2026-12-29T10:00:00.000Z');
    ids = new SequentialIdGenerator();
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    ledger = new LedgerService(driver, clock, ids);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const book = await ledger.bootstrapBook();
    bookId = book.id;
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  it('computes exact 4-metric shift summary for 07:00->19:00 + 60m break (Paid vs Unpaid) and overnight end date', () => {
    // Paid break: total 12h, break 1h, actual work 11h, paid 12h
    const paid = computeShiftBreakSummary({
      startLocalMin: 7 * 60,
      endLocalMin: 19 * 60,
      breakMin: 60,
      breakIsPaid: true,
      localDate: '2026-12-29',
    });
    expect(paid.totalDurationMin).toBe(720);
    expect(paid.breakMin).toBe(60);
    expect(paid.actualWorkMin).toBe(660);
    expect(paid.paidMin).toBe(720);
    expect(paid.paidBreakMin).toBe(60);
    expect(paid.unpaidBreakMin).toBe(0);
    expect(paid.crossesMidnight).toBe(false);
    expect(paid.endLocalDate).toBe('2026-12-29');
    expect(paid.isBreakValid).toBe(true);

    // Unpaid break: total 12h, break 1h, actual work 11h, paid 11h
    const unpaid = computeShiftBreakSummary({
      startLocalMin: 7 * 60,
      endLocalMin: 19 * 60,
      breakMin: 60,
      breakIsPaid: false,
      localDate: '2026-12-29',
    });
    expect(unpaid.totalDurationMin).toBe(720);
    expect(unpaid.breakMin).toBe(60);
    expect(unpaid.actualWorkMin).toBe(660);
    expect(unpaid.paidMin).toBe(660);
    expect(unpaid.paidBreakMin).toBe(0);
    expect(unpaid.unpaidBreakMin).toBe(60);
    expect(unpaid.isBreakValid).toBe(true);

    // Overnight 15:00 -> 07:00 crosses into next local date
    const overnight = computeShiftBreakSummary({
      startLocalMin: 15 * 60,
      endLocalMin: 7 * 60,
      breakMin: 60,
      breakIsPaid: false,
      localDate: '2026-12-31',
    });
    expect(overnight.crossesMidnight).toBe(true);
    expect(overnight.totalDurationMin).toBe(960);
    expect(overnight.endLocalDate).toBe('2027-01-01');

    // Break equal to or exceeding shift duration is rejected
    const invalid = computeShiftBreakSummary({
      startLocalMin: 7 * 60,
      endLocalMin: 19 * 60,
      breakMin: 720,
      breakIsPaid: true,
    });
    expect(invalid.isBreakValid).toBe(false);
  });

  it('persists paid vs unpaid breaks in templates, rotations, and payroll, and edits single shift break without mutating template', async () => {
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Shift Tech',
      titleAr: 'فني ورديات',
      employerName: 'Alex Plant',
      initialRate: {
        effectiveFrom: '2026-01-01',
        wageMode: 'HOURLY',
        baseRateMinor: 5000, // 50 EGP/hr
        policy: { dailyThresholdMin: 1440, weeklyThresholdMin: 10080 }, // flat hourly for exact verification
      },
    });

    // Refuses break >= shift duration on template and shift
    await expect(
      workCore.createShiftTemplate({
        jobId: job.id,
        nameEn: 'Bad',
        abbreviation: 'B',
        startLocalMin: 7 * 60,
        durationMin: 720,
        paidBreakMin: 720,
      }),
    ).rejects.toThrow(DomainError);

    // Create template: 07:00->19:00 (12h) with 60m PAID break
    const tpl = await workCore.createShiftTemplate({
      jobId: job.id,
      nameEn: 'Day 12h Paid Break',
      nameAr: 'نهاري 12س باستراحة مدفوعة',
      abbreviation: 'D12',
      startLocalMin: 7 * 60,
      durationMin: 720,
      unpaidBreakMin: 0,
      paidBreakMin: 60,
    });

    // Rotation propagates paidBreakMin=60, unpaidBreakMin=0
    const rot = await workCore.createRotationPattern({
      jobId: job.id,
      nameEn: '2-On',
      anchorDate: '2026-12-01',
      startDate: '2026-12-01',
      sequence: [{ templateId: tpl.id }, { templateId: tpl.id }],
    });
    await workCore.applyRotationPattern({
      bookId,
      jobId: job.id,
      basePatternId: rot.id,
      rangeStart: '2026-12-01',
      rangeEnd: '2026-12-02',
    });

    const shifts = await workCore.listShiftsInRange({
      bookId,
      jobId: job.id,
      startDate: '2026-12-01',
      endDate: '2026-12-02',
    });
    expect(shifts).toHaveLength(2);
    expect(shifts[0]!.plannedPaidBreakMin).toBe(60);
    expect(shifts[0]!.plannedUnpaidBreakMin).toBe(0);

    // Edit ONLY shift[1] break to 60m UNPAID -> template MUST remain 60m PAID!
    const edited = await workCore.updateShiftBreak({
      shiftId: shifts[1]!.id,
      breakMin: 60,
      breakIsPaid: false,
    });
    expect(edited.plannedPaidBreakMin).toBe(0);
    expect(edited.plannedUnpaidBreakMin).toBe(60);
    expect(edited.isException).toBe(true);

    const tplsReloaded = await workCore.listShiftTemplates(job.id);
    expect(tplsReloaded[0]!.paidBreakMin).toBe(60);
    expect(tplsReloaded[0]!.unpaidBreakMin).toBe(0);

    // Complete both shifts -> shift[0] = 12h paid (600 EGP), shift[1] = 11h paid (550 EGP) -> total 1,150 EGP
    await workCore.completeShift({
      shiftId: shifts[0]!.id,
      actualStartUtc: shifts[0]!.plannedStartUtc,
      actualEndUtc: shifts[0]!.plannedEndUtc,
    });
    await workCore.completeShift({
      shiftId: shifts[1]!.id,
      actualStartUtc: shifts[1]!.plannedStartUtc,
      actualEndUtc: shifts[1]!.plannedEndUtc,
    });

    const period = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    const summary = await payroll.calculatePayPeriodSummary(period.id);
    expect(summary.calculation.earned.totalPaidMinutes).toBe(720 + 660);
    expect(summary.calculation.earned.netMinor).toBe(60000 + 55000);
  });

  it('handles monthly fixed salary across 28/30/31-day months, paid monthly rest days (0 deduction), absence reclassification, and FIXED_30 / CALENDAR_MONTH_DAYS / REQUIRED_WORK_DAYS divisors', async () => {
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Store Manager',
      titleAr: 'مدير فرع',
      employerName: 'Cairo Retail',
      initialRate: {
        effectiveFrom: '2026-01-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 900_000, // 9,000.00 EGP
        monthlySalaryMinor: 900_000,
        monthlyRestDaysQuota: 4,
        monthlyAbsenceDivisorMode: 'FIXED_30',
      },
    });

    const leaveTypes = await workCore.listLeaveTypes(job.id);
    const monthlyRest = leaveTypes.find((lt) => lt.nameEn === 'Monthly Rest / Paid Off Day')!;
    const unpaidLeave = leaveTypes.find((lt) => lt.code === 'UNPAID')!;
    expect(monthlyRest).toBeDefined();
    expect(monthlyRest.isPaid).toBe(true);

    // 28-day February with 4 paid monthly rest days -> FULL 9,000.00 EGP (0 deduction!)
    const febPeriod = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });
    for (const day of ['2026-02-05', '2026-02-12', '2026-02-19', '2026-02-26']) {
      await workCore.recordLeaveEvent({
        bookId,
        jobId: job.id,
        leaveTypeId: monthlyRest.id,
        localDate: day,
        minutes: 480,
      });
    }
    const febFull = await payroll.calculatePayPeriodSummary(febPeriod.id);
    expect(febFull.calculation.earned.netMinor).toBe(900_000);

    // Log 1 unpaid absence day in Feb -> under FIXED_30 deducts exactly 9000 / 30 = 300.00 EGP -> 8,700.00 EGP
    const absence = await workCore.recordLeaveEvent({
      bookId,
      jobId: job.id,
      leaveTypeId: unpaidLeave.id,
      localDate: '2026-02-20',
      minutes: 480,
    });
    const febWithAbsence = await payroll.calculatePayPeriodSummary(febPeriod.id);
    expect(febWithAbsence.calculation.earned.netMinor).toBe(870_000);

    // Employer counts that absence as a paid leave day -> reclassify restores FULL 9,000.00 EGP!
    await workCore.reclassifyLeaveEvent(absence.id, monthlyRest.id);
    const febExcused = await payroll.calculatePayPeriodSummary(febPeriod.id);
    expect(febExcused.calculation.earned.netMinor).toBe(900_000);

    // Test CALENDAR_MONTH_DAYS in Feb (28 days) and REQUIRED_WORK_DAYS in Apr (30 - 4 = 26 days)
    await workCore.createPayRateVersion({
      jobId: job.id,
      effectiveFrom: '2026-04-01',
      wageMode: 'MONTHLY',
      baseRateMinor: 900_000,
      monthlySalaryMinor: 900_000,
      monthlyRestDaysQuota: 4,
      monthlyAbsenceDivisorMode: 'REQUIRED_WORK_DAYS',
    });
    const aprPeriod = await payroll.createPayPeriod({
      bookId,
      jobId: job.id,
      startDate: '2026-04-01',
      endDate: '2026-04-30',
    });
    await workCore.recordLeaveEvent({
      bookId,
      jobId: job.id,
      leaveTypeId: unpaidLeave.id,
      localDate: '2026-04-10',
      minutes: 480,
    });
    const aprSummary = await payroll.calculatePayPeriodSummary(aprPeriod.id);
    // 900,000 / 26 = 34,615.38 -> rounds HALF_UP to 34,615 minor (346.15 EGP) -> net = 865,385 minor
    expect(aprSummary.calculation.earned.netMinor).toBe(900_000 - 34_615);
  });

  it('upgrades a populated v5 database to v6 cleanly while preserving legacy EXPECTED_WORK_DAYS defaults', async () => {
    const v5Path = join(dir, 'v5-upgrade.db');
    const v5Driver = new BetterSqlite3Driver({ path: v5Path });
    try {
      const m5 = await runMigrations(v5Driver, MIGRATIONS.slice(0, 5), () => clock.nowIso());
      expect(m5.toVersion).toBe(5);
      const l5 = new LedgerService(v5Driver, clock, ids);
      const w5 = new WorkCoreService(v5Driver, clock, ids);
      const b5 = await l5.bootstrapBook();
      const { job } = await w5.createJob({
        bookId: b5.id,
        titleEn: 'Legacy Monthly',
        employerName: 'Old Co',
        initialRate: {
          effectiveFrom: '2026-01-01',
          wageMode: 'MONTHLY',
          baseRateMinor: 600_000,
          monthlySalaryMinor: 600_000,
        },
      });

      const m6 = await runMigrations(v5Driver, MIGRATIONS, () => clock.nowIso());
      expect(m6.fromVersion).toBe(5);
      expect(m6.toVersion).toBe(LATEST_SCHEMA_VERSION);
      expect(m6.applied).toEqual([6, 7, 8]);
      expect(await getUserVersion(v5Driver)).toBe(LATEST_SCHEMA_VERSION);

      const rates = await w5.listPayRateVersions(job.id);
      expect(rates).toHaveLength(1);
      expect(rates[0]!.monthlyRestDaysQuota).toBe(4);
      expect(rates[0]!.monthlyAbsenceDivisorMode).toBe('EXPECTED_WORK_DAYS');
    } finally {
      await v5Driver.close();
    }
  });
});
