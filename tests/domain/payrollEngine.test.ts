import {
  calculatePayrollPeriod,
  computeEffectiveNetHourlyRateMinor,
  DEFAULT_OVERTIME_POLICY,
  evaluateEffectiveNetHourlyRate,
  type PayRateVersionSpec,
} from '../../src/core/domain/work/payrollEngine';

function hourlyRate(overrides: Partial<PayRateVersionSpec> = {}): PayRateVersionSpec {
  return {
    id: 'prv_1',
    versionNumber: 1,
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    wageMode: 'HOURLY',
    currencyCode: 'EGP',
    baseRateMinor: 2500, // 25.00 EGP/hour
    monthlySalaryMinor: null,
    dailyStandardMin: 480,
    weeklyStandardMin: 2400,
    expectedWorkDaysPerPeriod: 22,
    prorateFixedSalary: false,
    policy: { ...DEFAULT_OVERTIME_POLICY },
    allowances: [],
    deductions: [],
    ...overrides,
  };
}

describe('Pure Payroll Engine (T28, T29, T30, T31, T33, T36, T37, T50)', () => {
  it('T28: 10h shift with 8h base + 2h OT at 25x1.5 = 275.00 in both TOTAL_MULTIPLIER and PREMIUM_INCREMENT modes', () => {
    const totalMult = calculatePayrollPeriod({
      rateVersions: [
        hourlyRate({
          policy: {
            ...DEFAULT_OVERTIME_POLICY,
            dailyThresholdMin: 480,
            overtimeRateBps: 15000,
            overtimeMode: 'TOTAL_MULTIPLIER',
          },
        }),
      ],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-01',
          status: 'COMPLETED',
          plannedPaidMin: 600,
          actualPaidMin: 600,
          nightMin: 0,
          isHoliday: false,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(totalMult.earned.basePayMinor).toBe(20000); // 8h * 25.00 = 200.00
    expect(totalMult.earned.overtimePayMinor).toBe(7500); // 2h * 37.50 = 75.00
    expect(totalMult.earned.netMinor).toBe(27500); // 275.00 exact

    const premInc = calculatePayrollPeriod({
      rateVersions: [
        hourlyRate({
          policy: {
            ...DEFAULT_OVERTIME_POLICY,
            dailyThresholdMin: 480,
            overtimeRateBps: 5000, // +0.5x premium increment
            overtimeMode: 'PREMIUM_INCREMENT',
          },
        }),
      ],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-01',
          status: 'COMPLETED',
          plannedPaidMin: 600,
          actualPaidMin: 600,
          nightMin: 0,
          isHoliday: false,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(premInc.earned.netMinor).toBe(27500);
  });

  it('T29: daily+weekly overtime conflict is deterministic and prevents accidental double-pay', () => {
    // 5 shifts of 10h = 50h total in one week (Mon-Fri Dec 7..11, 2026)
    // Daily threshold 8h -> 2h daily OT/day = 10h daily OT, 40h regular -> 0h extra weekly OT!
    const shifts = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map(
      (d, idx) => ({
        id: `s${idx}`,
        localDate: d,
        status: 'COMPLETED' as const,
        plannedPaidMin: 600,
        actualPaidMin: 600,
        nightMin: 0,
        isHoliday: false,
      }),
    );

    const noDouble = calculatePayrollPeriod({
      rateVersions: [
        hourlyRate({
          policy: {
            ...DEFAULT_OVERTIME_POLICY,
            dailyThresholdMin: 480,
            weeklyThresholdMin: 2400,
            conflictPolicy: 'DAILY_FIRST_NO_DOUBLE',
          },
        }),
      ],
      periodStartDate: '2026-12-01',
      shifts,
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    // 40h * 25 + 10h * 37.5 = 1000 + 375 = 1375.00 (NO accidental double OT!)
    expect(noDouble.earned.overtimeMinutes).toBe(600);
    expect(noDouble.earned.netMinor).toBe(137500);

    // Explicit STACK_EXPLICIT pays both daily & weekly OT premiums only when explicitly configured
    const stacked = calculatePayrollPeriod({
      rateVersions: [
        hourlyRate({
          policy: {
            ...DEFAULT_OVERTIME_POLICY,
            dailyThresholdMin: 480,
            weeklyThresholdMin: 2400,
            conflictPolicy: 'STACK_EXPLICIT',
          },
        }),
      ],
      periodStartDate: '2026-12-01',
      shifts,
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(stacked.earned.netMinor).toBe(150000); // 50h*25 + 20h*12.5
  });

  it('T31: fixed monthly salary does not double-count shift hours and prorates only when enabled', () => {
    const monthlyFixed: PayRateVersionSpec = {
      ...hourlyRate(),
      wageMode: 'MONTHLY',
      baseRateMinor: 600000, // 6,000.00 EGP/month
      monthlySalaryMinor: 600000,
      expectedWorkDaysPerPeriod: 20,
      prorateFixedSalary: false,
    };

    const nonProrated = calculatePayrollPeriod({
      rateVersions: [monthlyFixed],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-01',
          status: 'COMPLETED',
          plannedPaidMin: 480,
          actualPaidMin: 600,
          nightMin: 0,
          isHoliday: false,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    expect(nonProrated.earned.basePayMinor).toBe(600000);
    expect(nonProrated.earned.overtimePayMinor).toBe(0);

    const prorated = calculatePayrollPeriod({
      rateVersions: [{ ...monthlyFixed, prorateFixedSalary: true }],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-01',
          status: 'COMPLETED',
          plannedPaidMin: 480,
          actualPaidMin: 480,
          nightMin: 0,
          isHoliday: false,
        },
      ],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });
    // 1 of 20 work days = 6000 / 20 = 300.00
    expect(prorated.earned.basePayMinor).toBe(30000);
  });

  it('supports DAILY wage mode, paid/unpaid leave, night/holiday modifiers, allowances, and deductions', () => {
    const dailyRate: PayRateVersionSpec = {
      ...hourlyRate(),
      wageMode: 'DAILY',
      baseRateMinor: 40000, // 400/day
      policy: {
        ...DEFAULT_OVERTIME_POLICY,
        nightPremiumBps: 2500, // +25%
        holidayPremiumBps: 5000, // +50%
        modifierStacking: 'HIGHEST',
      },
      allowances: [{ label: 'Transport', amountMinor: 5000, kind: 'PER_SHIFT' }],
      deductions: [{ label: 'Insurance', amountMinor: 2000, kind: 'FIXED_PER_PERIOD' }],
    };

    const res = calculatePayrollPeriod({
      rateVersions: [dailyRate],
      periodStartDate: '2026-12-01',
      shifts: [
        {
          id: 's1',
          localDate: '2026-12-01',
          status: 'COMPLETED',
          plannedPaidMin: 480,
          actualPaidMin: 480,
          nightMin: 240,
          isHoliday: true, // HIGHEST stacking picks +50% holiday over +25% night
        },
        {
          id: 's2',
          localDate: '2026-12-02',
          status: 'PLANNED', // Expected ONLY, NOT Earned!
          plannedPaidMin: 480,
          actualPaidMin: null,
          nightMin: 0,
          isHoliday: false,
        },
      ],
      leaves: [
        { id: 'l1', localDate: '2026-12-03', minutes: 480, status: 'TAKEN', isPaid: true, payFactorBps: 10000 },
        { id: 'l2', localDate: '2026-12-04', minutes: 480, status: 'TAKEN', isPaid: false, payFactorBps: 0 },
      ],
      adjustments: [
        { id: 'a1', kind: 'BONUS', amountMinor: 10000, label: 'Performance' },
        { id: 'a2', kind: 'DEDUCTION', amountMinor: 3000, label: 'Late penalty' },
      ],
      finalizedNetMinor: null,
      receivedMinor: 0,
    });

    // Earned: 1 completed shift (400 + 200 holiday mod) + 400 paid leave + 50 allowance + 100 bonus - (20 + 30) ded = 1100.00
    expect(res.earned.basePayMinor).toBe(40000);
    expect(res.earned.modifierPayMinor).toBe(20000);
    expect(res.earned.leavePayMinor).toBe(40000);
    expect(res.earned.ruleAllowancesMinor).toBe(5000);
    expect(res.earned.bonusesMinor).toBe(10000);
    expect(res.earned.deductionsMinor).toBe(5000);
    expect(res.earned.netMinor).toBe(110000);
    // Expected includes the planned shift s2 (+400 base + 50 per-shift allowance = +450)
    expect(res.expected.netMinor).toBe(155000);
  });

  it('T36, T37 & T50: effective net hourly rate (375-65)/15h = 20.67, zero-hour returns null (N/A), overpayment credit disclosed', () => {
    expect(computeEffectiveNetHourlyRateMinor(37500, 6500, 15 * 60)).toBe(2067);
    expect(computeEffectiveNetHourlyRateMinor(37500, 6500, 0)).toBeNull();

    const overpaid = calculatePayrollPeriod({
      rateVersions: [hourlyRate()],
      periodStartDate: '2026-12-01',
      shifts: [],
      leaves: [],
      adjustments: [],
      finalizedNetMinor: 600000,
      receivedMinor: 650000,
    });
    expect(overpaid.outstandingMinor).toBe(0);
    expect(overpaid.overpaymentCreditMinor).toBe(50000);
    expect(overpaid.receivedMinor).toBe(650000);
  });

  it('refuses misleading hourly rate for fixed monthly salary with incomplete hours and computes exact standard estimate', () => {
    // 6,000 EGP fixed monthly salary with only 1 shift (15h) out of 176h standard (22 x 8h)
    const incomplete = evaluateEffectiveNetHourlyRate({
      earnedNetMinor: 600_000,
      linkedWorkCostMinor: 0,
      completedPaidMinutes: 15 * 60,
      isFixedMonthly: true,
      allPeriodsFinalized: true,
      expectedPeriodMinutes: 22 * 480,
    });
    expect(incomplete.basis).toBe('INCOMPLETE_FIXED_PERIOD');
    expect(incomplete.effectiveNetHourlyRateMinor).toBeNull(); // Never 400.00 EGP/hr!
    expect(incomplete.estimatedStandardHourlyMinor).toBe(3_409); // 6,000 / 176h = 34.09 EGP/hr

    // Open fixed monthly period even with full hours is still INCOMPLETE_FIXED_PERIOD
    const openMonth = evaluateEffectiveNetHourlyRate({
      earnedNetMinor: 600_000,
      linkedWorkCostMinor: 0,
      completedPaidMinutes: 22 * 480,
      isFixedMonthly: true,
      allPeriodsFinalized: false,
      expectedPeriodMinutes: 22 * 480,
    });
    expect(openMonth.basis).toBe('INCOMPLETE_FIXED_PERIOD');
    expect(openMonth.effectiveNetHourlyRateMinor).toBeNull();

    // Finalized fixed monthly period with full 176h logged reports verified rate
    const finalizedFull = evaluateEffectiveNetHourlyRate({
      earnedNetMinor: 600_000,
      linkedWorkCostMinor: 0,
      completedPaidMinutes: 22 * 480,
      isFixedMonthly: true,
      allPeriodsFinalized: true,
      expectedPeriodMinutes: 22 * 480,
    });
    expect(finalizedFull.basis).toBe('FINALIZED_FIXED_PERIOD');
    expect(finalizedFull.effectiveNetHourlyRateMinor).toBe(3_409);

    // Hourly job scales directly with actual worked hours (T36)
    const hourly = evaluateEffectiveNetHourlyRate({
      earnedNetMinor: 37_500,
      linkedWorkCostMinor: 6_500,
      completedPaidMinutes: 15 * 60,
      isFixedMonthly: false,
      allPeriodsFinalized: false,
      expectedPeriodMinutes: 15 * 60,
    });
    expect(hourly.basis).toBe('ACTUAL_WORKED_HOURS');
    expect(hourly.effectiveNetHourlyRateMinor).toBe(2_067);
  });
});
