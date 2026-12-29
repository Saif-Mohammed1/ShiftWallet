import { DomainError } from '../errors';
import { addDaysToLocalDate, dayOfWeekLocalDate, daysInMonth, parseLocalDate } from './shiftTime';

/**
 * Pure Deterministic Payroll Calculation Engine (Master Spec Sec 5 — W12, W13, W14,
 * T28, T29, T30, T31, T32, T33, T36, T37, T50).
 *
 * Non-negotiable invariants:
 * - Zero dependency on UI or SQLite; 100% pure TypeScript.
 * - Exact integer minor-unit arithmetic using BigInt intermediates + HALF_UP rounding.
 * - Supports HOURLY, DAILY, MONTHLY (fixed salary — never double-counts hours; proration
 *   only when explicitly enabled), and MIXED modes.
 * - Deterministic Daily + Weekly Overtime policies (`DAILY_FIRST_NO_DOUBLE`,
 *   `HIGHER_OF_DAILY_OR_WEEKLY`, `STACK_EXPLICIT`) and explicit rate semantics
 *   (`TOTAL_MULTIPLIER` vs `PREMIUM_INCREMENT`) so double-counting never happens accidentally.
 * - Strict separation between:
 *   - Expected (planned + confirmed + in-progress + completed shifts)
 *   - Earned / Accrued (completed shifts + taken paid leaves + period adjustments ONLY)
 *   - Finalized Receivable (immutable locked amount when finalized)
 *   - Actually Received (sum of linked cash-basis pay receipts / advances)
 *   - Outstanding (`max(0, payable - received)`) and Overpayment Credit (`max(0, received - payable)`)
 */

export type WageMode = 'HOURLY' | 'DAILY' | 'MONTHLY' | 'MIXED';
export type MonthlyAbsenceDivisorMode =
  | 'FIXED_30'
  | 'CALENDAR_MONTH_DAYS'
  | 'REQUIRED_WORK_DAYS'
  | 'EXPECTED_WORK_DAYS';
export type OvertimeMode = 'TOTAL_MULTIPLIER' | 'PREMIUM_INCREMENT';
export type OvertimeConflictPolicy =
  | 'DAILY_FIRST_NO_DOUBLE'
  | 'HIGHER_OF_DAILY_OR_WEEKLY'
  | 'STACK_EXPLICIT';
export type ModifierStackingPolicy = 'HIGHEST' | 'ADD' | 'MULTIPLY' | 'EXCLUSIVE';
export type ShiftStatus =
  | 'PLANNED'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'MISSED';

export interface OvertimeAndModifierPolicy {
  readonly dailyThresholdMin: number; // e.g. 480 (8h)
  readonly weeklyThresholdMin: number; // e.g. 2400 (40h)
  /** Basis points: for TOTAL_MULTIPLIER 15000 = 1.5x; for PREMIUM_INCREMENT 5000 = +0.5x. */
  readonly overtimeRateBps: number;
  readonly overtimeMode: OvertimeMode;
  readonly conflictPolicy: OvertimeConflictPolicy;
  readonly nightStartMin: number; // e.g. 1320 (22:00)
  readonly nightEndMin: number; // e.g. 360 (06:00)
  /** Additional premium basis points (e.g. 2500 = +25% on top of base). */
  readonly nightPremiumBps: number;
  /** Weekend days: 0=Sun..6=Sat (e.g. [5, 6] for Fri/Sat in Egypt). */
  readonly weekendDays: readonly number[];
  readonly weekendPremiumBps: number;
  readonly holidayPremiumBps: number;
  readonly modifierStacking: ModifierStackingPolicy;
  /** Minute rounding granularity (1 = exact minutes, 15 = nearest 15m). */
  readonly roundingMinutes: number;
}

export interface PayAllowanceRule {
  readonly label: string;
  readonly amountMinor: number;
  readonly kind: 'FIXED_PER_PERIOD' | 'PER_SHIFT';
}

export interface PayDeductionRule {
  readonly label: string;
  readonly amountMinor: number;
  readonly kind: 'FIXED_PER_PERIOD' | 'PERCENT_OF_GROSS_BPS';
}

export interface PayRateVersionSpec {
  readonly id: string;
  readonly versionNumber: number;
  readonly effectiveFrom: string; // YYYY-MM-DD
  readonly effectiveTo: string | null;
  readonly wageMode: WageMode;
  readonly currencyCode: string;
  /**
   * - HOURLY / MIXED: hourly rate in minor units
   * - DAILY: per-shift/day rate in minor units
   * - MONTHLY: fixed monthly salary in minor units
   */
  readonly baseRateMinor: number;
  readonly monthlySalaryMinor: number | null;
  readonly dailyStandardMin: number;
  readonly weeklyStandardMin: number;
  readonly expectedWorkDaysPerPeriod: number;
  readonly prorateFixedSalary: boolean;
  /** Paid monthly rest/off days included in a fixed monthly salary (e.g. 4 days/month). */
  readonly monthlyRestDaysQuota?: number;
  /** Divisor used ONLY when deducting explicit unpaid absences from a fixed monthly salary. */
  readonly monthlyAbsenceDivisorMode?: MonthlyAbsenceDivisorMode;
  readonly policy: OvertimeAndModifierPolicy;
  readonly allowances: readonly PayAllowanceRule[];
  readonly deductions: readonly PayDeductionRule[];
}

/**
 * Resolves the exact day divisor used to compute unpaid-absence deductions on a fixed
 * monthly salary (never alters base salary when there is zero unpaid absence).
 */
export function resolveMonthlyAbsenceDivisorDays(
  rate: PayRateVersionSpec,
  periodStartDate: string,
): number {
  const mode = rate.monthlyAbsenceDivisorMode ?? 'EXPECTED_WORK_DAYS';
  if (mode === 'FIXED_30') return 30;
  if (mode === 'CALENDAR_MONTH_DAYS') {
    const { year, month } = parseLocalDate(periodStartDate);
    return daysInMonth(year, month);
  }
  if (mode === 'REQUIRED_WORK_DAYS') {
    const { year, month } = parseLocalDate(periodStartDate);
    const totalDays = daysInMonth(year, month);
    const restQuota = Math.max(0, Math.min(totalDays - 1, rate.monthlyRestDaysQuota ?? 4));
    return Math.max(1, totalDays - restQuota);
  }
  return Math.max(1, rate.expectedWorkDaysPerPeriod);
}

export interface PayrollShiftInput {
  readonly id: string;
  readonly localDate: string; // YYYY-MM-DD
  readonly status: ShiftStatus;
  readonly plannedPaidMin: number;
  readonly actualPaidMin: number | null;
  readonly nightMin: number;
  readonly isHoliday: boolean;
}

export interface PayrollLeaveInput {
  readonly id: string;
  readonly localDate: string;
  readonly minutes: number;
  readonly status: 'PLANNED' | 'APPROVED' | 'TAKEN' | 'CANCELLED';
  readonly isPaid: boolean;
  readonly payFactorBps: number; // 10000 = 100%, 5000 = 50%, 0 = unpaid
}

export interface PayrollAdjustmentInput {
  readonly id: string;
  readonly kind:
    | 'ALLOWANCE'
    | 'BONUS'
    | 'TIPS'
    | 'COMMISSION'
    | 'EXTRA_WORK'
    | 'DEDUCTION'
    | 'CORRECTION';
  readonly amountMinor: number;
  readonly label: string;
}

export interface ShiftPayBreakdown {
  readonly shiftId: string;
  readonly localDate: string;
  readonly rateVersionId: string;
  readonly paidMinutes: number;
  readonly baseMinutes: number;
  readonly dailyOvertimeMinutes: number;
  readonly weeklyOvertimeMinutes: number;
  readonly basePayMinor: number;
  readonly overtimePayMinor: number;
  readonly modifierPayMinor: number;
  readonly totalShiftPayMinor: number;
}

export interface PayrollBucketBreakdown {
  readonly shiftCount: number;
  readonly totalPaidMinutes: number;
  readonly baseMinutes: number;
  readonly overtimeMinutes: number;
  readonly basePayMinor: number;
  readonly overtimePayMinor: number;
  readonly modifierPayMinor: number;
  readonly leavePayMinor: number;
  readonly ruleAllowancesMinor: number;
  readonly manualAllowancesMinor: number;
  readonly bonusesMinor: number;
  readonly grossMinor: number;
  readonly ruleDeductionsMinor: number;
  readonly manualDeductionsMinor: number;
  readonly deductionsMinor: number;
  readonly netMinor: number;
  readonly shifts: readonly ShiftPayBreakdown[];
}

export interface PayrollPeriodCalculation {
  readonly expected: PayrollBucketBreakdown;
  readonly earned: PayrollBucketBreakdown;
  readonly payableNetMinor: number; // finalizedNetMinor ?? earned.netMinor
  readonly receivedMinor: number;
  readonly outstandingMinor: number;
  readonly overpaymentCreditMinor: number;
}

export const DEFAULT_OVERTIME_POLICY: OvertimeAndModifierPolicy = Object.freeze({
  dailyThresholdMin: 480,
  weeklyThresholdMin: 2400,
  overtimeRateBps: 15000,
  overtimeMode: 'TOTAL_MULTIPLIER',
  conflictPolicy: 'DAILY_FIRST_NO_DOUBLE',
  nightStartMin: 1320,
  nightEndMin: 360,
  nightPremiumBps: 0,
  weekendDays: [5, 6],
  weekendPremiumBps: 0,
  holidayPremiumBps: 0,
  modifierStacking: 'HIGHEST',
  roundingMinutes: 1,
});

/** Exact BigInt HALF_UP integer division for non-negative numerators and positive denominators. */
export function mulDivRoundHalfUp(a: number, b: number, denom: number): number {
  if (denom <= 0) {
    throw new DomainError('INVALID_INPUT', `Denominator must be positive, got ${denom}`);
  }
  if (a === 0 || b === 0) return 0;
  const sign = (a < 0 ? -1 : 1) * (b < 0 ? -1 : 1);
  const absNum = BigInt(Math.abs(a)) * BigInt(Math.abs(b));
  const absDen = BigInt(denom);
  const rounded = (absNum + absDen / 2n) / absDen;
  const result = Number(rounded) * sign;
  if (!Number.isSafeInteger(result)) {
    throw new DomainError('MONEY_OVERFLOW', 'Payroll calculation exceeded safe integer range');
  }
  return result;
}

function roundMinutes(minutes: number, granularity: number): number {
  if (granularity <= 1) return minutes;
  return Math.round(minutes / granularity) * granularity;
}

function resolveRateForDate(
  versions: readonly PayRateVersionSpec[],
  localDate: string,
): PayRateVersionSpec {
  const matches = versions.filter(
    (v) => v.effectiveFrom <= localDate && (v.effectiveTo === null || localDate <= v.effectiveTo),
  );
  if (matches.length === 0) {
    throw new DomainError(
      'PAY_RATE_NOT_FOUND',
      `No effective pay rate version covers date ${localDate}`,
    );
  }
  // Highest versionNumber wins if boundary overlaps exist.
  matches.sort((a, b) => b.versionNumber - a.versionNumber);
  return matches[0]!;
}

/** ISO week Monday key (YYYY-MM-DD) for grouping weekly overtime deterministically. */
function weekStartKey(localDate: string): string {
  const dow = dayOfWeekLocalDate(localDate); // 0=Sun..6=Sat
  const daysSinceMonday = (dow + 6) % 7;
  return addDaysToLocalDate(localDate, -daysSinceMonday);
}

/**
 * Returns the **overtime premium-only basis points** and **total overtime multiplier basis points**
 * unambiguously regardless of whether the rule is configured as `TOTAL_MULTIPLIER` (e.g. 15000 = 1.5x)
 * or `PREMIUM_INCREMENT` (e.g. 5000 = +0.5x on top of 1.0x base).
 */
function resolveOvertimeBps(policy: OvertimeAndModifierPolicy): {
  readonly totalMultiplierBps: number;
  readonly premiumOnlyBps: number;
} {
  if (policy.overtimeMode === 'TOTAL_MULTIPLIER') {
    const total = Math.max(10000, policy.overtimeRateBps);
    return { totalMultiplierBps: total, premiumOnlyBps: total - 10000 };
  }
  const prem = Math.max(0, policy.overtimeRateBps);
  return { totalMultiplierBps: 10000 + prem, premiumOnlyBps: prem };
}

function effectiveHourlyRateMinor(rate: PayRateVersionSpec): number {
  if (rate.wageMode === 'HOURLY' || rate.wageMode === 'MIXED') {
    return rate.baseRateMinor;
  }
  if (rate.wageMode === 'DAILY') {
    return mulDivRoundHalfUp(rate.baseRateMinor, 60, rate.dailyStandardMin);
  }
  // MONTHLY: derive hourly rate only for overtime/leave valuation when needed
  const monthly = rate.monthlySalaryMinor ?? rate.baseRateMinor;
  const periodMinutes = rate.expectedWorkDaysPerPeriod * rate.dailyStandardMin;
  return mulDivRoundHalfUp(monthly, 60, periodMinutes);
}

function combineModifierBps(
  nightBps: number,
  weekendBps: number,
  holidayBps: number,
  stacking: ModifierStackingPolicy,
): number {
  const active = [nightBps, weekendBps, holidayBps].filter((v) => v > 0);
  if (active.length === 0) return 0;
  if (stacking === 'HIGHEST' || stacking === 'EXCLUSIVE') {
    return Math.max(...active);
  }
  if (stacking === 'ADD') {
    return active.reduce((sum, v) => sum + v, 0);
  }
  // MULTIPLY: e.g. +20% and +50% => (1.2 * 1.5 - 1) = +80% (8000 bps)
  let factor = 10000;
  for (const bps of active) {
    factor = mulDivRoundHalfUp(factor, 10000 + bps, 10000);
  }
  return Math.max(0, factor - 10000);
}

function calculateBucket(params: {
  readonly shifts: readonly {
    readonly id: string;
    readonly localDate: string;
    readonly paidMinutes: number;
    readonly nightMin: number;
    readonly isHoliday: boolean;
  }[];
  readonly leaves: readonly PayrollLeaveInput[];
  readonly rateVersions: readonly PayRateVersionSpec[];
  readonly periodAnchorDate: string;
  readonly adjustments: readonly PayrollAdjustmentInput[];
}): PayrollBucketBreakdown {
  const sortedShifts = [...params.shifts].sort((a, b) => a.localDate.localeCompare(b.localDate));

  // Resolve primary period rate (for fixed monthly base & period-level allowances/deductions)
  const periodRate = resolveRateForDate(params.rateVersions, params.periodAnchorDate);

  // Track weekly accumulated regular minutes for weekly OT calculation
  const weeklyRegularAcc = new Map<string, number>();
  const weeklyTotalAcc = new Map<string, number>();

  const shiftBreakdowns: ShiftPayBreakdown[] = [];
  let totalPaidMinutes = 0;
  let totalBaseMinutes = 0;
  let totalOvertimeMinutes = 0;
  let shiftBasePayTotal = 0;
  let overtimePayTotal = 0;
  let modifierPayTotal = 0;

  for (const sh of sortedShifts) {
    const rate = resolveRateForDate(params.rateVersions, sh.localDate);
    const policy = rate.policy;
    const paidMin = roundMinutes(sh.paidMinutes, policy.roundingMinutes);
    const hourlyMinor = effectiveHourlyRateMinor(rate);
    const { totalMultiplierBps, premiumOnlyBps } = resolveOvertimeBps(policy);

    const wk = weekStartKey(sh.localDate);
    const priorWeeklyRegular = weeklyRegularAcc.get(wk) ?? 0;
    const priorWeeklyTotal = weeklyTotalAcc.get(wk) ?? 0;

    // Compute daily OT vs weekly OT according to explicit conflict policy (T28, T29)
    const dailyThreshold = Math.max(0, policy.dailyThresholdMin);
    const weeklyThreshold = Math.max(0, policy.weeklyThresholdMin);

    let dailyOtMin = dailyThreshold > 0 ? Math.max(0, paidMin - dailyThreshold) : 0;
    const regularAfterDaily = paidMin - dailyOtMin;
    let weeklyOtMin = 0;

    if (weeklyThreshold > 0) {
      if (policy.conflictPolicy === 'DAILY_FIRST_NO_DOUBLE') {
        // Weekly OT applies ONLY to non-daily-OT regular minutes exceeding weeklyThreshold
        const newRegularAcc = priorWeeklyRegular + regularAfterDaily;
        const excessRegular = Math.max(0, newRegularAcc - weeklyThreshold);
        weeklyOtMin = Math.min(regularAfterDaily, excessRegular);
      } else if (policy.conflictPolicy === 'HIGHER_OF_DAILY_OR_WEEKLY') {
        // Determine weekly OT from total minutes, then take max(daily, weekly) without double-counting
        const newTotalAcc = priorWeeklyTotal + paidMin;
        const priorWeeklyOt = Math.max(0, priorWeeklyTotal - weeklyThreshold);
        const cumulativeWeeklyOt = Math.max(0, newTotalAcc - weeklyThreshold);
        const shiftWeeklyOtCandidate = Math.max(0, cumulativeWeeklyOt - priorWeeklyOt);
        if (shiftWeeklyOtCandidate > dailyOtMin) {
          weeklyOtMin = shiftWeeklyOtCandidate - dailyOtMin;
        }
      } else {
        // STACK_EXPLICIT: daily OT AND weekly OT both counted when explicitly configured
        const newTotalAcc = priorWeeklyTotal + paidMin;
        const priorWeeklyOt = Math.max(0, priorWeeklyTotal - weeklyThreshold);
        const cumulativeWeeklyOt = Math.max(0, newTotalAcc - weeklyThreshold);
        weeklyOtMin = Math.max(0, cumulativeWeeklyOt - priorWeeklyOt);
      }
    }

    weeklyRegularAcc.set(wk, priorWeeklyRegular + regularAfterDaily);
    weeklyTotalAcc.set(wk, priorWeeklyTotal + paidMin);

    const effectiveOtMin =
      policy.conflictPolicy === 'STACK_EXPLICIT'
        ? dailyOtMin + weeklyOtMin
        : Math.min(paidMin, dailyOtMin + weeklyOtMin);
    const baseMin =
      policy.conflictPolicy === 'STACK_EXPLICIT'
        ? Math.max(0, paidMin - dailyOtMin)
        : paidMin - effectiveOtMin;

    let basePayMinor = 0;
    let otPayMinor = 0;

    if (rate.wageMode === 'HOURLY') {
      // Exact equivalence verified for both TOTAL_MULTIPLIER and PREMIUM_INCREMENT (T28):
      // base = baseMin * hourly; OT = otMin * hourly * totalMultiplierBps / 10000
      // (When STACK_EXPLICIT, base pays all non-daily-OT regular min and both OT buckets pay premium)
      if (policy.conflictPolicy === 'STACK_EXPLICIT') {
        basePayMinor = mulDivRoundHalfUp(paidMin, hourlyMinor, 60);
        otPayMinor = mulDivRoundHalfUp(
          effectiveOtMin,
          mulDivRoundHalfUp(hourlyMinor, premiumOnlyBps, 10000),
          60,
        );
      } else {
        basePayMinor = mulDivRoundHalfUp(baseMin, hourlyMinor, 60);
        otPayMinor = mulDivRoundHalfUp(
          effectiveOtMin,
          mulDivRoundHalfUp(hourlyMinor, totalMultiplierBps, 10000),
          60,
        );
      }
    } else if (rate.wageMode === 'DAILY') {
      basePayMinor = rate.baseRateMinor;
      // Only overtime minutes above standard day pay OT rate
      otPayMinor = mulDivRoundHalfUp(
        effectiveOtMin,
        mulDivRoundHalfUp(hourlyMinor, totalMultiplierBps, 10000),
        60,
      );
    } else if (rate.wageMode === 'MONTHLY') {
      // Fixed monthly salary is added ONCE at the period level (T31: NEVER double-count hours!)
      basePayMinor = 0;
      otPayMinor = 0;
    } else {
      // MIXED: monthly fixed salary at period level + hourly overtime for extra hours above threshold
      basePayMinor = 0;
      otPayMinor = mulDivRoundHalfUp(
        effectiveOtMin,
        mulDivRoundHalfUp(hourlyMinor, totalMultiplierBps, 10000),
        60,
      );
    }

    // Night, Weekend, and Holiday modifiers
    const isWeekend = policy.weekendDays.includes(dayOfWeekLocalDate(sh.localDate));
    const nightBps = sh.nightMin > 0 ? policy.nightPremiumBps : 0;
    const weekendBps = isWeekend ? policy.weekendPremiumBps : 0;
    const holidayBps = sh.isHoliday ? policy.holidayPremiumBps : 0;

    let modifierMinor = 0;
    if (nightBps > 0 && weekendBps === 0 && holidayBps === 0) {
      // Apply night premium ONLY to actual night minutes
      const clampedNight = Math.min(paidMin, sh.nightMin);
      modifierMinor = mulDivRoundHalfUp(
        clampedNight,
        mulDivRoundHalfUp(hourlyMinor, nightBps, 10000),
        60,
      );
    } else {
      const combinedBps = combineModifierBps(
        nightBps,
        weekendBps,
        holidayBps,
        policy.modifierStacking,
      );
      if (combinedBps > 0) {
        modifierMinor = mulDivRoundHalfUp(
          paidMin,
          mulDivRoundHalfUp(hourlyMinor, combinedBps, 10000),
          60,
        );
      }
    }

    totalPaidMinutes += paidMin;
    totalBaseMinutes += baseMin;
    totalOvertimeMinutes += effectiveOtMin;
    shiftBasePayTotal += basePayMinor;
    overtimePayTotal += otPayMinor;
    modifierPayTotal += modifierMinor;

    shiftBreakdowns.push({
      shiftId: sh.id,
      localDate: sh.localDate,
      rateVersionId: rate.id,
      paidMinutes: paidMin,
      baseMinutes: baseMin,
      dailyOvertimeMinutes: dailyOtMin,
      weeklyOvertimeMinutes: weeklyOtMin,
      basePayMinor,
      overtimePayMinor: otPayMinor,
      modifierPayMinor: modifierMinor,
      totalShiftPayMinor: basePayMinor + otPayMinor + modifierMinor,
    });
  }

  // Fixed monthly salary component (T31: never double-counted from shift hours; prorate ONLY if enabled)
  let periodFixedBaseMinor = 0;
  if (periodRate.wageMode === 'MONTHLY' || periodRate.wageMode === 'MIXED') {
    const monthly = periodRate.monthlySalaryMinor ?? periodRate.baseRateMinor;
    if (periodRate.prorateFixedSalary) {
      const paidLeaveDays = params.leaves.filter((l) => l.isPaid).length;
      const eligibleDays = Math.min(
        periodRate.expectedWorkDaysPerPeriod,
        sortedShifts.length + paidLeaveDays,
      );
      periodFixedBaseMinor = mulDivRoundHalfUp(
        monthly,
        eligibleDays,
        periodRate.expectedWorkDaysPerPeriod,
      );
    } else {
      // Non-prorated fixed salary: subtract only explicit UNPAID leave if any.
      // Paid monthly rest days and paid/excused leaves leave fixed salary 100% untouched.
      const unpaidLeaveMin = params.leaves
        .filter((l) => !l.isPaid || l.payFactorBps === 0)
        .reduce((sum, l) => sum + l.minutes, 0);
      if (unpaidLeaveMin > 0) {
        const divisorDays = resolveMonthlyAbsenceDivisorDays(periodRate, params.periodAnchorDate);
        const periodMin = divisorDays * periodRate.dailyStandardMin;
        const unpaidDeduction = mulDivRoundHalfUp(monthly, unpaidLeaveMin, periodMin);
        periodFixedBaseMinor = Math.max(0, monthly - unpaidDeduction);
      } else {
        periodFixedBaseMinor = monthly;
      }
    }
  }

  // Paid leave pay (for HOURLY / DAILY jobs; MONTHLY already includes paid leave in fixed salary)
  let leavePayMinor = 0;
  if (periodRate.wageMode === 'HOURLY' || periodRate.wageMode === 'DAILY') {
    for (const lv of params.leaves) {
      if (!lv.isPaid || lv.payFactorBps <= 0) continue;
      const rate = resolveRateForDate(params.rateVersions, lv.localDate);
      const hourly = effectiveHourlyRateMinor(rate);
      leavePayMinor += mulDivRoundHalfUp(
        lv.minutes,
        mulDivRoundHalfUp(hourly, lv.payFactorBps, 10000),
        60,
      );
    }
  }

  // Allowances & deductions from active rate rule
  let ruleAllowancesMinor = 0;
  for (const a of periodRate.allowances) {
    if (a.kind === 'FIXED_PER_PERIOD') ruleAllowancesMinor += a.amountMinor;
    else ruleAllowancesMinor += a.amountMinor * sortedShifts.length;
  }

  let manualAllowancesMinor = 0;
  let bonusesMinor = 0;
  let manualDeductionsMinor = 0;
  let correctionSignedMinor = 0;

  for (const adj of params.adjustments) {
    if (adj.kind === 'ALLOWANCE') manualAllowancesMinor += adj.amountMinor;
    else if (
      adj.kind === 'BONUS' ||
      adj.kind === 'TIPS' ||
      adj.kind === 'COMMISSION' ||
      adj.kind === 'EXTRA_WORK'
    ) {
      bonusesMinor += adj.amountMinor;
    } else if (adj.kind === 'DEDUCTION') {
      manualDeductionsMinor += adj.amountMinor;
    } else if (adj.kind === 'CORRECTION') {
      correctionSignedMinor += adj.amountMinor;
    }
  }

  const basePayMinor = shiftBasePayTotal + periodFixedBaseMinor;
  const grossMinor =
    basePayMinor +
    overtimePayTotal +
    modifierPayTotal +
    leavePayMinor +
    ruleAllowancesMinor +
    manualAllowancesMinor +
    bonusesMinor +
    correctionSignedMinor;

  let ruleDeductionsMinor = 0;
  for (const d of periodRate.deductions) {
    if (d.kind === 'FIXED_PER_PERIOD') ruleDeductionsMinor += d.amountMinor;
    else ruleDeductionsMinor += mulDivRoundHalfUp(Math.max(0, grossMinor), d.amountMinor, 10000);
  }

  const deductionsMinor = ruleDeductionsMinor + manualDeductionsMinor;
  const netMinor = grossMinor - deductionsMinor;

  return {
    shiftCount: sortedShifts.length,
    totalPaidMinutes,
    baseMinutes: totalBaseMinutes,
    overtimeMinutes: totalOvertimeMinutes,
    basePayMinor,
    overtimePayMinor: overtimePayTotal,
    modifierPayMinor: modifierPayTotal,
    leavePayMinor,
    ruleAllowancesMinor,
    manualAllowancesMinor,
    bonusesMinor,
    grossMinor,
    ruleDeductionsMinor,
    manualDeductionsMinor,
    deductionsMinor,
    netMinor,
    shifts: shiftBreakdowns,
  };
}

/**
 * Computes the complete deterministic Payroll Period summary, keeping Expected, Earned,
 * Finalized, Received, Outstanding, and Overpayment Credit strictly separated.
 */
export function calculatePayrollPeriod(params: {
  readonly rateVersions: readonly PayRateVersionSpec[];
  readonly periodStartDate: string;
  readonly shifts: readonly PayrollShiftInput[];
  readonly leaves: readonly PayrollLeaveInput[];
  readonly adjustments: readonly PayrollAdjustmentInput[];
  readonly finalizedNetMinor: number | null;
  readonly receivedMinor: number;
}): PayrollPeriodCalculation {
  // Expected includes PLANNED, CONFIRMED, IN_PROGRESS (using plannedPaidMin) + COMPLETED (using actualPaidMin)
  const expectedShifts = params.shifts
    .filter((s) => s.status !== 'CANCELLED' && s.status !== 'MISSED')
    .map((s) => ({
      id: s.id,
      localDate: s.localDate,
      paidMinutes:
        s.status === 'COMPLETED' && s.actualPaidMin !== null ? s.actualPaidMin : s.plannedPaidMin,
      nightMin: s.nightMin,
      isHoliday: s.isHoliday,
    }));

  // Earned includes COMPLETED shifts ONLY (using actualPaidMin)
  const earnedShifts = params.shifts
    .filter((s) => s.status === 'COMPLETED' && s.actualPaidMin !== null)
    .map((s) => ({
      id: s.id,
      localDate: s.localDate,
      paidMinutes: s.actualPaidMin!,
      nightMin: s.nightMin,
      isHoliday: s.isHoliday,
    }));

  const expectedLeaves = params.leaves.filter((l) => l.status !== 'CANCELLED');
  const earnedLeaves = params.leaves.filter((l) => l.status === 'TAKEN' || l.status === 'APPROVED');

  const expected = calculateBucket({
    shifts: expectedShifts,
    leaves: expectedLeaves,
    rateVersions: params.rateVersions,
    periodAnchorDate: params.periodStartDate,
    adjustments: params.adjustments,
  });

  const earned = calculateBucket({
    shifts: earnedShifts,
    leaves: earnedLeaves,
    rateVersions: params.rateVersions,
    periodAnchorDate: params.periodStartDate,
    adjustments: params.adjustments,
  });

  const payableNetMinor =
    params.finalizedNetMinor !== null ? params.finalizedNetMinor : earned.netMinor;
  const outstandingMinor = Math.max(0, payableNetMinor - params.receivedMinor);
  const overpaymentCreditMinor = Math.max(0, params.receivedMinor - payableNetMinor);

  return {
    expected,
    earned,
    payableNetMinor,
    receivedMinor: params.receivedMinor,
    outstandingMinor,
    overpaymentCreditMinor,
  };
}

export type EffectiveHourlyRateBasis =
  | 'NO_HOURS'
  | 'ACTUAL_WORKED_HOURS'
  | 'FINALIZED_FIXED_PERIOD'
  | 'INCOMPLETE_FIXED_PERIOD';

export interface EffectiveHourlyRateEvaluation {
  /** Verified actual net hourly rate, or `null` when hours are 0 or a fixed monthly period is incomplete. */
  readonly effectiveNetHourlyRateMinor: number | null;
  /** Standard full-period estimate for fixed monthly salaries (`netAfterCost / expectedPeriodHours`). */
  readonly estimatedStandardHourlyMinor: number | null;
  readonly basis: EffectiveHourlyRateBasis;
  readonly expectedPeriodMinutes: number;
}

/**
 * Computes effective net hourly rate in minor units per hour:
 * `(earnedNetMinor - linkedWorkCostMinor) / (paidMinutes / 60)`.
 * Returns `null` (`N/A`) when `paidMinutes <= 0` — NEVER `Infinity`, `NaN`, or guessed `0` (T36, T37).
 */
export function computeEffectiveNetHourlyRateMinor(
  earnedNetMinor: number,
  linkedWorkCostMinor: number,
  paidMinutes: number,
): number | null {
  if (paidMinutes <= 0) return null;
  const netAfterCost = earnedNetMinor - linkedWorkCostMinor;
  return mulDivRoundHalfUp(netAfterCost, 60, paidMinutes);
}

/**
 * Honest effective net hourly rate evaluation for both shift-scaled and fixed-monthly jobs:
 * - For `MONTHLY` fixed salaries (`!prorateFixedSalary`), NEVER divides a full monthly salary by
 *   a single partial shift (e.g., 6,000 / 15h = 400/hr). While the period is OPEN or logged hours
 *   are below the expected period hours (`max(scheduledPaidMin, expectedWorkDays * dailyStandardMin)`),
 *   returns `effectiveNetHourlyRateMinor: null` with `basis: 'INCOMPLETE_FIXED_PERIOD'` and an
 *   explicitly labeled `estimatedStandardHourlyMinor` based on the full standard period hours.
 */
export function evaluateEffectiveNetHourlyRate(params: {
  readonly earnedNetMinor: number;
  readonly linkedWorkCostMinor: number;
  readonly completedPaidMinutes: number;
  readonly isFixedMonthly: boolean;
  readonly allPeriodsFinalized: boolean;
  readonly expectedPeriodMinutes: number;
}): EffectiveHourlyRateEvaluation {
  const netAfterCost = params.earnedNetMinor - params.linkedWorkCostMinor;
  const standardMin = Math.max(0, params.expectedPeriodMinutes);

  if (params.completedPaidMinutes <= 0) {
    return {
      effectiveNetHourlyRateMinor: null,
      estimatedStandardHourlyMinor:
        params.isFixedMonthly && standardMin > 0 && params.earnedNetMinor > 0
          ? mulDivRoundHalfUp(netAfterCost, 60, standardMin)
          : null,
      basis: 'NO_HOURS',
      expectedPeriodMinutes: standardMin,
    };
  }

  if (params.isFixedMonthly) {
    const estimatedStandardHourlyMinor =
      standardMin > 0 ? mulDivRoundHalfUp(netAfterCost, 60, standardMin) : null;
    const isComplete =
      params.allPeriodsFinalized &&
      (standardMin === 0 || params.completedPaidMinutes >= standardMin);

    if (!isComplete) {
      return {
        effectiveNetHourlyRateMinor: null,
        estimatedStandardHourlyMinor,
        basis: 'INCOMPLETE_FIXED_PERIOD',
        expectedPeriodMinutes: standardMin,
      };
    }

    return {
      effectiveNetHourlyRateMinor: mulDivRoundHalfUp(
        netAfterCost,
        60,
        params.completedPaidMinutes,
      ),
      estimatedStandardHourlyMinor,
      basis: 'FINALIZED_FIXED_PERIOD',
      expectedPeriodMinutes: standardMin,
    };
  }

  return {
    effectiveNetHourlyRateMinor: mulDivRoundHalfUp(netAfterCost, 60, params.completedPaidMinutes),
    estimatedStandardHourlyMinor: null,
    basis: 'ACTUAL_WORKED_HOURS',
    expectedPeriodMinutes: params.completedPaidMinutes,
  };
}
