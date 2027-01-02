import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import {
  calculatePayrollPeriod,
  DEFAULT_OVERTIME_POLICY,
  evaluateOvertimeEntry,
  type PayRateVersionSpec,
  type PayrollLeaveInput,
  type PayrollShiftInput,
} from '../../src/core/domain/work/payrollEngine';
import { runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

/**
 * Phase 5.1 payroll P0 regressions (audit C01–C05 / SW-002..SW-006).
 * All amounts in minor units (600_000 = 6,000.00 EGP).
 */
function monthlyRate(overrides: Partial<PayRateVersionSpec> = {}): PayRateVersionSpec {
  return {
    id: 'prv_m1',
    versionNumber: 1,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    wageMode: 'MONTHLY',
    currencyCode: 'EGP',
    baseRateMinor: 600_000,
    monthlySalaryMinor: 600_000,
    dailyStandardMin: 480, // 8h standard day
    weeklyStandardMin: 2400,
    expectedWorkDaysPerPeriod: 26,
    prorateFixedSalary: false,
    monthlyRestDaysQuota: 4,
    monthlyAbsenceDivisorMode: 'FIXED_30',
    monthlySalaryMode: 'FIXED_MONTHLY',
    monthlyOvertimeEnabled: false,
    otDivisorMode: 'FIXED_30',
    otStandardDayMin: 480,
    otRateMode: 'MULTIPLIER',
    otRoundingMode: 'NEAREST',
    holidayWorkPolicy: 'INCLUDED_NO_EXTRA',
    restDayWorkPolicy: 'INCLUDED_NO_EXTRA',
    holidayOtStacking: 'STACK',
    autoShiftOtEnabled: true,
    policy: {
      ...DEFAULT_OVERTIME_POLICY,
      dailyThresholdMin: 480,
      weeklyThresholdMin: 0,
      overtimeRateBps: 15000,
      overtimeMode: 'TOTAL_MULTIPLIER',
      roundingMinutes: 1,
    },
    allowances: [],
    deductions: [],
    ...overrides,
  };
}

function completedShift(id: string, localDate: string, minutes = 480): PayrollShiftInput {
  return {
    id,
    localDate,
    status: 'COMPLETED',
    plannedPaidMin: minutes,
    actualPaidMin: minutes,
    nightMin: 0,
    isHoliday: false,
  };
}

function leave(overrides: Partial<PayrollLeaveInput> = {}): PayrollLeaveInput {
  return {
    id: 'lv1',
    localDate: '2026-12-10',
    minutes: 480,
    status: 'TAKEN',
    isPaid: true,
    payFactorBps: 5000,
    ...overrides,
  };
}

function calc(params: {
  rateVersions: readonly PayRateVersionSpec[];
  periodStartDate?: string;
  shifts?: readonly PayrollShiftInput[];
  leaves?: readonly PayrollLeaveInput[];
}) {
  return calculatePayrollPeriod({
    rateVersions: params.rateVersions,
    periodStartDate: params.periodStartDate ?? '2026-12-01',
    shifts: params.shifts ?? [],
    leaves: params.leaves ?? [],
    adjustments: [],
    finalizedNetMinor: null,
    receivedMinor: 0,
  });
}

describe('Phase 5.1 payroll P0 (C02–C05, engine)', () => {
  it('C02: FIXED_MONTHLY deducts the unpaid fraction of partially-paid leave (6000, 1 day @50%, /30 -> 5900)', () => {
    const res = calc({ rateVersions: [monthlyRate()], leaves: [leave()] });
    expect(res.earned.unpaidAbsenceDeductionMinor).toBe(10_000); // 600000/30 * 50%
    expect(res.earned.basePayMinor).toBe(590_000);
    expect(res.earned.netMinor).toBe(590_000);
  });

  it('C02: fully-paid leave deducts 0, unpaid day deducts a full day, half-day @50% deducts a quarter day', () => {
    const paid = calc({
      rateVersions: [monthlyRate()],
      leaves: [leave({ payFactorBps: 10000 })],
    });
    expect(paid.earned.basePayMinor).toBe(600_000);
    expect(paid.earned.unpaidAbsenceDeductionMinor).toBe(0);

    const unpaid = calc({
      rateVersions: [monthlyRate()],
      leaves: [leave({ isPaid: false, payFactorBps: 0 })],
    });
    expect(unpaid.earned.unpaidAbsenceDeductionMinor).toBe(20_000); // 600000/30
    expect(unpaid.earned.basePayMinor).toBe(580_000);

    const halfDayHalfPaid = calc({
      rateVersions: [monthlyRate()],
      leaves: [leave({ minutes: 240, payFactorBps: 5000 })],
    });
    expect(halfDayHalfPaid.earned.unpaidAbsenceDeductionMinor).toBe(5_000);
    expect(halfDayHalfPaid.earned.basePayMinor).toBe(595_000);
  });

  it('C03: ATTENDANCE_MONTHLY counts unique days and weights leave by duration/factor', () => {
    const att = monthlyRate({ monthlySalaryMode: 'ATTENDANCE_MONTHLY' });
    // Two shifts on ONE day + a 1h fully-paid leave on another day:
    // weight = 1 + 60/480 = 1.125 days -> 600000 * 1.125 / 30 = 22,500 (was 3 days = 60,000).
    const res = calc({
      rateVersions: [att],
      shifts: [completedShift('s1', '2026-12-02'), completedShift('s2', '2026-12-02')],
      leaves: [leave({ localDate: '2026-12-03', minutes: 60, payFactorBps: 10000 })],
    });
    expect(res.earned.basePayMinor).toBe(22_500);

    // Same-day leave cannot push a worked day past 1 day.
    const sameDay = calc({
      rateVersions: [att],
      shifts: [completedShift('s1', '2026-12-02'), completedShift('s2', '2026-12-02')],
      leaves: [leave({ localDate: '2026-12-02', minutes: 60, payFactorBps: 10000 })],
    });
    expect(sameDay.earned.basePayMinor).toBe(20_000); // exactly 1 day

    // A full day of 50%-paid leave alone = 0.5 day.
    const halfPaid = calc({ rateVersions: [att], leaves: [leave()] });
    expect(halfPaid.earned.basePayMinor).toBe(10_000);

    // Unpaid leave earns no attendance day.
    const unpaid = calc({
      rateVersions: [att],
      leaves: [leave({ isPaid: false, payFactorBps: 0 })],
    });
    expect(unpaid.earned.basePayMinor).toBe(0);

    // Cap: 31 unique worked days on a /30 divisor never exceed the full salary.
    const many = calc({
      rateVersions: [att],
      shifts: Array.from({ length: 31 }, (_, i) =>
        completedShift(`d${i}`, `2026-12-${String(i + 1).padStart(2, '0')}`),
      ),
    });
    expect(many.earned.basePayMinor).toBe(600_000);
  });

  it('C04: mid-period raise prorates by segment days (6000 -> 6600 at day 16 of /30 = 6300)', () => {
    const v1 = monthlyRate({
      id: 'v1',
      versionNumber: 1,
      effectiveFrom: '2026-12-01',
      effectiveTo: '2026-12-15',
      allowances: [{ label: 'Transport', amountMinor: 30_000, kind: 'FIXED_PER_PERIOD' }],
      deductions: [{ label: 'Insurance', amountMinor: 15_000, kind: 'FIXED_PER_PERIOD' }],
    });
    const v2 = monthlyRate({
      id: 'v2',
      versionNumber: 2,
      effectiveFrom: '2026-12-16',
      effectiveTo: null,
      baseRateMinor: 660_000,
      monthlySalaryMinor: 660_000,
      allowances: [{ label: 'Transport', amountMinor: 36_000, kind: 'FIXED_PER_PERIOD' }],
      deductions: [{ label: 'Insurance', amountMinor: 18_000, kind: 'FIXED_PER_PERIOD' }],
    });
    const res = calc({ rateVersions: [v1, v2] });
    expect(res.earned.basePayMinor).toBe(630_000); // (600000*15 + 660000*15) / 30
    expect(res.earned.ruleAllowancesMinor).toBe(33_000); // (30000*15 + 36000*15) / 30
    expect(res.earned.ruleDeductionsMinor).toBe(16_500); // (15000*15 + 18000*15) / 30
    expect(res.earned.netMinor).toBe(630_000 + 33_000 - 16_500);
  });

  it('C04: raise effective before the period pays the new salary in full; no raise is unchanged', () => {
    const v1 = monthlyRate({
      id: 'v1',
      versionNumber: 1,
      effectiveFrom: '2026-11-01',
      effectiveTo: '2026-11-14',
    });
    const v2 = monthlyRate({
      id: 'v2',
      versionNumber: 2,
      effectiveFrom: '2026-11-15',
      effectiveTo: null,
      baseRateMinor: 660_000,
      monthlySalaryMinor: 660_000,
    });
    expect(calc({ rateVersions: [v1, v2] }).earned.basePayMinor).toBe(660_000);
    expect(calc({ rateVersions: [monthlyRate()] }).earned.basePayMinor).toBe(600_000);
  });

  it('C04+C02: partially-paid leave after a raise deducts at the new salary', () => {
    const v1 = monthlyRate({
      id: 'v1',
      versionNumber: 1,
      effectiveFrom: '2026-12-01',
      effectiveTo: '2026-12-15',
    });
    const v2 = monthlyRate({
      id: 'v2',
      versionNumber: 2,
      effectiveFrom: '2026-12-16',
      effectiveTo: null,
      baseRateMinor: 660_000,
      monthlySalaryMinor: 660_000,
    });
    // Leave on 12-20 @50%: deduction = 660000/30 * 50% = 11,000; base 630,000 - 11,000.
    const res = calc({
      rateVersions: [v1, v2],
      leaves: [leave({ localDate: '2026-12-20' })],
    });
    expect(res.earned.unpaidAbsenceDeductionMinor).toBe(11_000);
    expect(res.earned.basePayMinor).toBe(619_000);
  });

  it('C05: MIXED/MONTHLY without monthlySalaryMinor throw a clear error instead of using baseRateMinor', () => {
    const mixedNoMonthly = monthlyRate({
      wageMode: 'MIXED',
      baseRateMinor: 5_000, // 50.00/h hourly rate — must NOT become a 50.00/month salary
      monthlySalaryMinor: null,
    });
    expect(() => calc({ rateVersions: [mixedNoMonthly] })).toThrow(/monthlySalaryMinor is required/);
    expect(() => calc({ rateVersions: [mixedNoMonthly] })).toThrow(DomainError);

    const monthlyNoMonthly = monthlyRate({ monthlySalaryMinor: null });
    expect(() => calc({ rateVersions: [monthlyNoMonthly] })).toThrow(/monthlySalaryMinor is required/);

    // OT evaluation on a MONTHLY rate without monthlySalaryMinor also fails clearly.
    expect(() =>
      evaluateOvertimeEntry({
        entry: {
          id: 'ote1',
          shiftId: null,
          localDate: '2026-12-05',
          durationMin: 60,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'MULTIPLIER',
          multiplierBps: 15000,
        },
        rate: monthlyNoMonthly,
        periodStartDate: '2026-12-01',
      }),
    ).toThrow(/monthlySalaryMinor is required/);
  });

  it('C05: MIXED with explicit monthlySalaryMinor pays it as the monthly base', () => {
    const mixed = monthlyRate({
      wageMode: 'MIXED',
      baseRateMinor: 5_000,
      monthlySalaryMinor: 600_000,
    });
    const res = calc({ rateVersions: [mixed] });
    expect(res.earned.basePayMinor).toBe(600_000);
  });
});

describe('Phase 5.1 payroll P0 (C01 + C05, DB)', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let work: WorkCoreService;
  let payroll: PayrollService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p51-p0-'));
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

  async function createMonthlyJob(bookId: string, titleEn: string) {
    const { job } = await work.createJob({
      bookId,
      titleEn,
      employerName: 'Delta',
      initialRate: {
        effectiveFrom: '2026-12-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 600_000,
        monthlySalaryMinor: 600_000,
        dailyStandardMin: 480,
        monthlyAbsenceDivisorMode: 'FIXED_30',
        monthlySalaryMode: 'FIXED_MONTHLY',
      },
    });
    return job;
  }

  it('C01: overlapping pay periods for the same job are rejected; adjacent and other-job periods pass', async () => {
    const book = await ledger.bootstrapBook();
    const job = await createMonthlyJob(book.id, 'Factory Tech');
    const otherJob = await createMonthlyJob(book.id, 'Night Guard');

    const dec = await payroll.createPayPeriod({
      bookId: book.id,
      jobId: job.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    expect(dec.status).toBe('OPEN');

    // Identical, contained, and partially-overlapping ranges all reject.
    for (const [startDate, endDate] of [
      ['2026-12-01', '2026-12-31'],
      ['2026-12-10', '2026-12-20'],
      ['2026-12-15', '2027-01-15'],
      ['2026-11-15', '2026-12-01'],
    ] as const) {
      await expect(
        payroll.createPayPeriod({ bookId: book.id, jobId: job.id, startDate, endDate }),
      ).rejects.toMatchObject({ code: 'INVALID_DATE_RANGE' });
    }
    expect(await payroll.listPayPeriods(book.id, job.id)).toHaveLength(1);

    // Adjacent period (starts the day after) is allowed.
    const jan = await payroll.createPayPeriod({
      bookId: book.id,
      jobId: job.id,
      startDate: '2027-01-01',
      endDate: '2027-01-31',
    });
    expect(jan.startDate).toBe('2027-01-01');

    // Same dates for a DIFFERENT job are allowed.
    const other = await payroll.createPayPeriod({
      bookId: book.id,
      jobId: otherJob.id,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    expect(other.jobId).toBe(otherJob.id);

    // A FINALIZED period still blocks overlap (no CANCELLED status exists).
    await payroll.finalizePayPeriod({ payPeriodId: jan.id });
    await expect(
      payroll.createPayPeriod({
        bookId: book.id,
        jobId: job.id,
        startDate: '2027-01-15',
        endDate: '2027-02-15',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_DATE_RANGE' });
    expect(await payroll.listPayPeriods(book.id, job.id)).toHaveLength(2);
  });

  it('C05: MIXED without monthlySalaryMinor fails clearly at creation (never hourly-as-salary)', async () => {
    const book = await ledger.bootstrapBook();
    await expect(
      work.createJob({
        bookId: book.id,
        titleEn: 'Mixed Tech',
        employerName: 'Delta',
        initialRate: {
          effectiveFrom: '2026-12-01',
          wageMode: 'MIXED',
          baseRateMinor: 5_000, // hourly only; monthlySalaryMinor intentionally omitted
          dailyStandardMin: 480,
          monthlyAbsenceDivisorMode: 'FIXED_30',
          monthlySalaryMode: 'FIXED_MONTHLY',
        },
      }),
    ).rejects.toThrow(/monthlySalaryMinor is required/);
  });
});
