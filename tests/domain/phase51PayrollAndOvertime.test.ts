import {
  calculatePayrollPeriod,
  DEFAULT_OVERTIME_POLICY,
  detectOvertimeEntryOverlaps,
  evaluateOvertimeEntry,
  resolveDailyRateMinorForHoliday,
  resolveDisplayOtHourlyRateMinor,
  resolveMonthlyAbsenceDivisorDays,
  resolveOtDivisorDays,
  roundMinutesWithMode,
  type PayRateVersionSpec,
} from '../../src/core/domain/work/payrollEngine';

function monthlyRate(overrides: Partial<PayRateVersionSpec> = {}): PayRateVersionSpec {
  return {
    id: 'prv_m1',
    versionNumber: 1,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    wageMode: 'MONTHLY',
    currencyCode: 'EGP',
    baseRateMinor: 600_000, // 6,000.00 EGP
    monthlySalaryMinor: 600_000,
    dailyStandardMin: 720, // 12h shift
    weeklyStandardMin: 3600,
    expectedWorkDaysPerPeriod: 26,
    prorateFixedSalary: false,
    monthlyRestDaysQuota: 4,
    monthlyAbsenceDivisorMode: 'FIXED_30',
    monthlySalaryMode: 'FIXED_MONTHLY',
    monthlyOvertimeEnabled: true,
    otDivisorMode: 'FIXED_30',
    otStandardDayMin: 720, // 12h
    otRateMode: 'MULTIPLIER',
    otRoundingMode: 'NEAREST',
    holidayWorkPolicy: 'INCLUDED_NO_EXTRA',
    restDayWorkPolicy: 'INCLUDED_NO_EXTRA',
    holidayOtStacking: 'STACK',
    autoShiftOtEnabled: true,
    policy: {
      ...DEFAULT_OVERTIME_POLICY,
      dailyThresholdMin: 720, // 12h
      weeklyThresholdMin: 0,
      overtimeRateBps: 15000, // 1.5x default
      overtimeMode: 'TOTAL_MULTIPLIER',
      roundingMinutes: 1,
    },
    allowances: [],
    deductions: [],
    ...overrides,
  };
}

describe('Phase 5.1 Advanced Payroll & Custom Overtime Engine (P01–P35)', () => {
  it('P01–P06: exact rational BigInt OT math for 6,000 / 30 / 12h (16.6666... EGP/h) with zero early rounding drift', () => {
    const rate = monthlyRate();
    expect(resolveDisplayOtHourlyRateMinor(rate, '2026-12-01')).toBe(1667); // display only: 16.67

    const runOt = (overrides: Record<string, unknown>, durationMin = 120) =>
      evaluateOvertimeEntry({
        entry: {
          id: 'ote_1',
          shiftId: 'sh_1',
          localDate: '2026-12-05',
          durationMin,
          status: 'ACTUAL',
          isOverride: true,
          ...overrides,
        },
        rate,
        periodStartDate: '2026-12-01',
      });

    // P01: 2h × 1.0 = 33.33 (3333 minor)
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 10000 }).amountMinor).toBe(3333);
    // P02: 2h × 1.25 = 41.67
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 12500 }).amountMinor).toBe(4167);
    // P03: 2h × 1.5 = 50.00
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 15000 }).amountMinor).toBe(5000);
    // P04: 2h × 1.75 = 58.33 (would be 58.35 if rounded early to 16.67!)
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 17500 }).amountMinor).toBe(5833);
    // P05: 2h × 2.0 = 66.67 (would be 66.68 if rounded early!)
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 20000 }).amountMinor).toBe(6667);
    // P06: 2h × 2.5 = 83.33, 2h × 3.0 = 100.00 (would be 100.02 if rounded early!), 2h × 3.5 = 116.67, 2h × 4.0 = 133.33
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 25000 }).amountMinor).toBe(8333);
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 30000 }).amountMinor).toBe(10000);
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 35000 }).amountMinor).toBe(11667);
    expect(runOt({ rateMode: 'MULTIPLIER', multiplierBps: 40000 }).amountMinor).toBe(13333);
  });

  it('P07–P09: fixed hourly OT rate, fixed task bonus, and multiple entries with per-entry override (1h×1 + 2h×3 = 116.67)', () => {
    const rate = monthlyRate();
    const res = calculatePayrollPeriod({
      rateVersions: [rate],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-02',
          status: 'COMPLETED',
          plannedPaidMin: 720,
          actualPaidMin: 720,
          nightMin: 0,
          isHoliday: false,
        },
      ],
      overtimeEntries: [
        // 1h × 1.0 = 16.67 (1667)
        {
          id: 'o1',
          shiftId: 's1',
          localDate: '2026-12-02',
          startMinuteOfDay: 1200,
          endMinuteOfDay: 1260,
          durationMin: 60,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'MULTIPLIER',
          multiplierBps: 10000,
        },
        // 2h × 3.0 = 100.00 (10000)
        {
          id: 'o2',
          shiftId: 's1',
          localDate: '2026-12-02',
          startMinuteOfDay: 1260,
          endMinuteOfDay: 1380,
          durationMin: 120,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'MULTIPLIER',
          multiplierBps: 30000,
        },
        // Fixed hourly: 35.00/h × 2h = 70.00 (7000)
        {
          id: 'o3',
          shiftId: null,
          localDate: '2026-12-03',
          durationMin: 120,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'FIXED_HOURLY',
          fixedHourlyRateMinor: 3500,
        },
        // Fixed task bonus: 150.00 (15000)
        {
          id: 'o4',
          shiftId: null,
          localDate: '2026-12-04',
          durationMin: 0,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'FIXED_TASK',
          fixedAmountMinor: 15000,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });

    // 1h×1 + 2h×3 = 1667 + 10000 = 11667 (116.67)
    expect(res.earned.overtimeEntries[0]!.amountMinor + res.earned.overtimeEntries[1]!.amountMinor).toBe(11667);
    expect(res.earned.overtimeEntries[2]!.amountMinor).toBe(7000);
    expect(res.earned.overtimeEntries[3]!.amountMinor).toBe(15000);
    expect(res.earned.manualOvertimePayMinor).toBe(11667 + 7000 + 15000);
    expect(res.earned.overtimePayMinor).toBe(33667);
    expect(res.earned.netMinor).toBe(600_000 + 33667);
  });

  it('P10–P13: reset to job default, planned vs actual OT separation, and automatic monthly shift OT (B-036 fix)', () => {
    const rate = monthlyRate({
      policy: {
        ...DEFAULT_OVERTIME_POLICY,
        dailyThresholdMin: 720,
        weeklyThresholdMin: 0,
        overtimeRateBps: 20000, // 2x job default
        overtimeMode: 'TOTAL_MULTIPLIER',
        roundingMinutes: 1,
      },
    });

    // Explicit entry without override inherits job default 2x -> 2h = 66.67 (6667)
    const inherited = calculatePayrollPeriod({
      rateVersions: [rate],
      periodStartDate: '2026-12-01',
      shifts: [],
      overtimeEntries: [
        {
          id: 'o_plan',
          shiftId: null,
          localDate: '2026-12-02',
          durationMin: 120,
          status: 'PLANNED', // Expected ONLY, NOT Earned!
          isOverride: false,
        },
        {
          id: 'o_act',
          shiftId: null,
          localDate: '2026-12-03',
          durationMin: 120,
          status: 'ACTUAL',
          isOverride: false,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(inherited.earned.overtimePayMinor).toBe(6667);
    expect(inherited.expected.overtimePayMinor).toBe(13334);

    // Automatic shift excess OT on MONTHLY job when monthlyOvertimeEnabled=true (14h shift => 2h OT @ 2x)
    const autoMonthly = calculatePayrollPeriod({
      rateVersions: [rate],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-01',
          status: 'COMPLETED',
          plannedPaidMin: 720,
          actualPaidMin: 840, // 14h => 2h OT
          nightMin: 0,
          isHoliday: false,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(autoMonthly.earned.overtimeMinutes).toBe(120);
    expect(autoMonthly.earned.overtimePayMinor).toBe(6667);
    expect(autoMonthly.earned.netMinor).toBe(606_667);

    // When a shift has explicit OT entry, auto shift OT is suppressed to prevent double-counting!
    const noDouble = calculatePayrollPeriod({
      rateVersions: [rate],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-01',
          status: 'COMPLETED',
          plannedPaidMin: 720,
          actualPaidMin: 840,
          nightMin: 0,
          isHoliday: false,
        },
      ],
      overtimeEntries: [
        {
          id: 'o1',
          shiftId: 's1',
          localDate: '2026-12-01',
          durationMin: 120,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'MULTIPLIER',
          multiplierBps: 30000,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(noDouble.earned.overtimeMinutes).toBe(120);
    expect(noDouble.earned.overtimePayMinor).toBe(10000); // NOT 16667!
  });

  it('P14–P17: independent OT divisor vs absence divisor, custom days, and independent OT standard day hours', () => {
    const rate = monthlyRate({
      monthlyAbsenceDivisorMode: 'FIXED_30',
      otDivisorMode: 'CUSTOM_DAYS',
      otDivisorCustomDays: 25,
      otStandardDayMin: 480, // 8h OT divisor day even though regular shifts are 12h
    });

    expect(resolveMonthlyAbsenceDivisorDays(rate, '2026-12-01')).toBe(30);
    expect(resolveOtDivisorDays(rate, '2026-12-01')).toBe(25);
    // 6,000 / 25 / 8h = 30.00 EGP/h exact!
    expect(resolveDisplayOtHourlyRateMinor(rate, '2026-12-01')).toBe(3000);
    // 2h × 1.5 = 90.00 (9000 minor)
    const ev = evaluateOvertimeEntry({
      entry: {
        id: 'o1',
        shiftId: null,
        localDate: '2026-12-01',
        durationMin: 120,
        status: 'ACTUAL',
        isOverride: false,
      },
      rate,
      periodStartDate: '2026-12-01',
    });
    expect(ev.amountMinor).toBe(9000);

    // Unpaid absence still uses FIXED_30 (6,000 / 30 = 200.00/day)!
    const withAbs = calculatePayrollPeriod({
      rateVersions: [rate],
      periodStartDate: '2026-12-01',
      shifts: [],
      leaves: [
        {
          id: 'l1',
          localDate: '2026-12-05',
          minutes: 720, // 1 full 12h day unpaid absence
          status: 'TAKEN',
          isPaid: false,
          payFactorBps: 0,
        },
      ],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(withAbs.earned.unpaidAbsenceDeductionMinor).toBe(20_000); // 200.00 EGP
    expect(withAbs.earned.netMinor).toBe(580_000);
  });

  it('P18–P22: holiday & rest-day work policies (6,000 / 6,200 / 6,400 / comp-off / fixed bonus) and holiday OT stacking', () => {
    const base = monthlyRate({ dailyStandardMin: 480, monthlyAbsenceDivisorMode: 'FIXED_30' });
    expect(resolveDailyRateMinorForHoliday(base, '2026-12-01')).toBe(20_000); // 200.00 EGP/day

    const holidayShift = {
      id: 'sh_h',
      localDate: '2026-12-25',
      status: 'COMPLETED' as const,
      plannedPaidMin: 480,
      actualPaidMin: 480,
      nightMin: 0,
      isHoliday: true,
      dayClassification: 'HOLIDAY' as const,
    };

    const run = (overrides: Partial<PayRateVersionSpec>, otEntries = [] as const) =>
      calculatePayrollPeriod({
        rateVersions: [{ ...base, ...overrides }],
        periodStartDate: '2026-12-01',
        shifts: [holidayShift],
        overtimeEntries: [...otEntries],
        leaves: [],
        adjustments: [],
        finalizedNetMinor: null,
        receivedMinor: 0,
      });

    // INCLUDED_NO_EXTRA -> 6,000
    expect(run({ holidayWorkPolicy: 'INCLUDED_NO_EXTRA' }).earned.netMinor).toBe(600_000);
    // COMP_OFF_ONLY -> 6,000 + 480 min comp-off
    const compOff = run({ holidayWorkPolicy: 'COMP_OFF_ONLY' });
    expect(compOff.earned.netMinor).toBe(600_000);
    expect(compOff.earned.compOffEarnedMinutes).toBe(480);
    // EXTRA_1X_DAY -> 6,200
    expect(run({ holidayWorkPolicy: 'EXTRA_1X_DAY' }).earned.netMinor).toBe(620_000);
    // EXTRA_2X_DAY -> 6,400
    expect(run({ holidayWorkPolicy: 'EXTRA_2X_DAY' }).earned.netMinor).toBe(640_000);
    // MULTIPLIER_DAY (1.5x) -> 6,300
    expect(run({ holidayWorkPolicy: 'MULTIPLIER_DAY', holidayWorkMultiplierBps: 15000 }).earned.netMinor).toBe(630_000);
    // FIXED_HOLIDAY_BONUS (250) -> 6,250
    expect(run({ holidayWorkPolicy: 'FIXED_HOLIDAY_BONUS', holidayFixedBonusMinor: 25_000 }).earned.netMinor).toBe(625_000);

    // Stacking vs NO_STACK_USE_HIGHER on holiday with 100.00 OT entry + 200.00 holiday extra
    const stacked = calculatePayrollPeriod({
      rateVersions: [{ ...base, holidayWorkPolicy: 'EXTRA_1X_DAY', holidayOtStacking: 'STACK' }],
      periodStartDate: '2026-12-01',
      shifts: [holidayShift],
      overtimeEntries: [
        {
          id: 'ot_h',
          shiftId: 'sh_h',
          localDate: '2026-12-25',
          durationMin: 0,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'FIXED_TASK',
          fixedAmountMinor: 10_000, // 100.00
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(stacked.earned.netMinor).toBe(630_000); // 6,000 + 200 + 100

    const noStack = calculatePayrollPeriod({
      rateVersions: [{ ...base, holidayWorkPolicy: 'EXTRA_1X_DAY', holidayOtStacking: 'NO_STACK_USE_HIGHER' }],
      periodStartDate: '2026-12-01',
      shifts: [holidayShift],
      overtimeEntries: [
        {
          id: 'ot_h',
          shiftId: 'sh_h',
          localDate: '2026-12-25',
          durationMin: 0,
          status: 'ACTUAL',
          isOverride: true,
          rateMode: 'FIXED_TASK',
          fixedAmountMinor: 10_000, // 100.00 < 200.00 holiday extra
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(noStack.earned.netMinor).toBe(620_000); // max(200, 100) = 200!
  });

  it('P23–P25: rounding granularities (1/15/30 min) with NEAREST/DOWN/UP, ATTENDANCE_MONTHLY, and OT overlap detection', () => {
    expect(roundMinutesWithMode(67, 1, 'NEAREST')).toBe(67);
    expect(roundMinutesWithMode(67, 15, 'NEAREST')).toBe(60);
    expect(roundMinutesWithMode(68, 15, 'NEAREST')).toBe(75);
    expect(roundMinutesWithMode(74, 15, 'DOWN')).toBe(60);
    expect(roundMinutesWithMode(61, 15, 'UP')).toBe(75);
    expect(roundMinutesWithMode(74, 30, 'NEAREST')).toBe(60);
    expect(roundMinutesWithMode(75, 30, 'NEAREST')).toBe(90);
    expect(roundMinutesWithMode(75, 30, 'DOWN')).toBe(60);
    expect(roundMinutesWithMode(61, 30, 'UP')).toBe(90);

    // ATTENDANCE_MONTHLY: 10 completed shifts out of 30 divisor = 2,000.00 EGP
    const attRate = monthlyRate({
      monthlySalaryMode: 'ATTENDANCE_MONTHLY',
      monthlyAbsenceDivisorMode: 'FIXED_30',
    });
    const attRes = calculatePayrollPeriod({
      rateVersions: [attRate],
      periodStartDate: '2026-12-01',
      shifts: Array.from({ length: 10 }, (_, i) => ({
        id: `s${i}`,
        localDate: `2026-12-${String(i + 1).padStart(2, '0')}`,
        status: 'COMPLETED' as const,
        plannedPaidMin: 720,
        actualPaidMin: 720,
        nightMin: 0,
        isHoliday: false,
      })),
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(attRes.earned.basePayMinor).toBe(200_000);

    // Overlap detection: [1200,1320) and [1300,1360) conflict; [1320,1380) is adjacent (OK)
    expect(
      detectOvertimeEntryOverlaps([
        { id: 'a', localDate: '2026-12-01', startMinuteOfDay: 1200, endMinuteOfDay: 1320, status: 'ACTUAL' },
        { id: 'b', localDate: '2026-12-01', startMinuteOfDay: 1320, endMinuteOfDay: 1380, status: 'ACTUAL' },
      ]),
    ).toHaveLength(0);
    expect(
      detectOvertimeEntryOverlaps([
        { id: 'a', localDate: '2026-12-01', startMinuteOfDay: 1200, endMinuteOfDay: 1320, status: 'ACTUAL' },
        { id: 'b', localDate: '2026-12-01', startMinuteOfDay: 1300, endMinuteOfDay: 1360, status: 'ACTUAL' },
      ]),
    ).toHaveLength(1);
  });

  it('P26: effective-dated rate changes mid-month apply each rate strictly to its own dates', () => {
    const v1 = monthlyRate({
      id: 'v1',
      versionNumber: 1,
      effectiveFrom: '2026-12-01',
      effectiveTo: '2026-12-15',
      otFixedHourlyRateMinor: 3000,
      otRateMode: 'FIXED_HOURLY',
    });
    const v2 = monthlyRate({
      id: 'v2',
      versionNumber: 2,
      effectiveFrom: '2026-12-16',
      effectiveTo: null,
      otFixedHourlyRateMinor: 5000,
      otRateMode: 'FIXED_HOURLY',
    });
    const res = calculatePayrollPeriod({
      rateVersions: [v1, v2],
      periodStartDate: '2026-12-01',
      shifts: [],
      overtimeEntries: [
        { id: 'o1', shiftId: null, localDate: '2026-12-10', durationMin: 60, status: 'ACTUAL' },
        { id: 'o2', shiftId: null, localDate: '2026-12-20', durationMin: 60, status: 'ACTUAL' },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(res.earned.overtimeEntries[0]!.amountMinor).toBe(3000);
    expect(res.earned.overtimeEntries[1]!.amountMinor).toBe(5000);
    expect(res.earned.overtimePayMinor).toBe(8000);
  });
});
