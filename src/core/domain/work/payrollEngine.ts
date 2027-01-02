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
export type MonthlySalaryMode = 'FIXED_MONTHLY' | 'ATTENDANCE_MONTHLY';
export type MonthlyAbsenceDivisorMode =
  | 'FIXED_30'
  | 'CALENDAR_MONTH_DAYS'
  | 'REQUIRED_WORK_DAYS'
  | 'EXPECTED_WORK_DAYS';
export type OtDivisorMode = 'INHERIT_ABSENCE' | MonthlyAbsenceDivisorMode | 'CUSTOM_DAYS';
export type OtRateMode = 'MULTIPLIER' | 'FIXED_HOURLY' | 'FIXED_TASK';
export type OtRoundingMode = 'NEAREST' | 'DOWN' | 'UP';
export type HolidayWorkPolicy =
  | 'INCLUDED_NO_EXTRA'
  | 'COMP_OFF_ONLY'
  | 'EXTRA_1X_DAY'
  | 'EXTRA_2X_DAY'
  | 'MULTIPLIER_DAY'
  | 'FIXED_HOLIDAY_BONUS';
export type HolidayOtStacking = 'STACK' | 'NO_STACK_USE_HIGHER';
export type ShiftDayClassification = 'REGULAR' | 'REST_DAY' | 'HOLIDAY' | 'WEEKEND';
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
  /** Minute rounding granularity (1 = exact minutes, 15 = nearest 15m, 30 = nearest 30m). */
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
  /** Phase 5.1: explicit monthly salary mode (FIXED_MONTHLY vs ATTENDANCE_MONTHLY). */
  readonly monthlySalaryMode?: MonthlySalaryMode;
  /** Phase 5.1: enable automatic shift-excess OT on MONTHLY jobs (explicit OT entries always pay). */
  readonly monthlyOvertimeEnabled?: boolean;
  /** Phase 5.1: independent OT day divisor (defaults to INHERIT_ABSENCE). */
  readonly otDivisorMode?: OtDivisorMode;
  readonly otDivisorCustomDays?: number | null;
  /** Phase 5.1: independent OT standard day minutes (defaults to dailyStandardMin). */
  readonly otStandardDayMin?: number | null;
  /** Phase 5.1: default OT calculation mode for this job/rate version. */
  readonly otRateMode?: OtRateMode;
  readonly otFixedHourlyRateMinor?: number | null;
  readonly otFixedTaskMinor?: number | null;
  readonly otRoundingMode?: OtRoundingMode;
  /** Phase 5.1: holiday & rest-day work policies and OT stacking rule. */
  readonly holidayWorkPolicy?: HolidayWorkPolicy;
  readonly holidayWorkMultiplierBps?: number;
  readonly holidayFixedBonusMinor?: number;
  readonly restDayWorkPolicy?: HolidayWorkPolicy;
  readonly restDayWorkMultiplierBps?: number;
  readonly restDayFixedBonusMinor?: number;
  readonly holidayOtStacking?: HolidayOtStacking;
  /** Phase 5.1: enable/disable automatic daily/weekly OT from shift duration exceeding thresholds. */
  readonly autoShiftOtEnabled?: boolean;
  readonly policy: OvertimeAndModifierPolicy;
  readonly allowances: readonly PayAllowanceRule[];
  readonly deductions: readonly PayDeductionRule[];
}

/**
 * C05 (Phase 5.1 P0): MONTHLY/MIXED rates MUST carry an explicit `monthlySalaryMinor`.
 * `baseRateMinor` is an hourly rate for MIXED (and must never be silently treated as a
 * monthly salary, which turned e.g. 50.00/h into a 50.00/month salary). Throws a clear
 * typed error instead of falling back. Rate-version creation should call this too.
 */
export function requireMonthlySalaryMinor(rate: PayRateVersionSpec): number {
  if (rate.wageMode !== 'MONTHLY' && rate.wageMode !== 'MIXED') {
    throw new DomainError(
      'INVALID_INPUT',
      `requireMonthlySalaryMinor called for wageMode ${rate.wageMode}; only MONTHLY/MIXED have a monthly salary`,
    );
  }
  if (rate.monthlySalaryMinor === null || rate.monthlySalaryMinor === undefined) {
    throw new DomainError(
      'INVALID_INPUT',
      `monthlySalaryMinor is required for ${rate.wageMode} pay rate version "${rate.id}"; ` +
        'baseRateMinor is not a monthly salary and will not be used as one',
    );
  }
  if (rate.monthlySalaryMinor < 0) {
    throw new DomainError(
      'INVALID_INPUT',
      `monthlySalaryMinor cannot be negative for pay rate version "${rate.id}"`,
    );
  }
  return rate.monthlySalaryMinor;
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

/**
 * Resolves the independent OT day divisor (used to derive exact rational hourly rate for OT).
 */
export function resolveOtDivisorDays(rate: PayRateVersionSpec, periodStartDate: string): number {
  const mode = rate.otDivisorMode ?? 'INHERIT_ABSENCE';
  if (mode === 'INHERIT_ABSENCE') {
    return resolveMonthlyAbsenceDivisorDays(rate, periodStartDate);
  }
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
  if (mode === 'CUSTOM_DAYS') {
    return Math.max(1, Math.floor(rate.otDivisorCustomDays ?? 30));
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
  readonly dayClassification?: ShiftDayClassification;
}

export interface PayrollOvertimeEntryInput {
  readonly id: string;
  readonly shiftId: string | null;
  readonly localDate: string; // YYYY-MM-DD
  readonly startMinuteOfDay?: number | null;
  readonly endMinuteOfDay?: number | null;
  readonly durationMin: number;
  readonly status: 'PLANNED' | 'ACTUAL' | 'CANCELLED';
  readonly rateMode?: OtRateMode | null;
  /** Basis points (e.g. 10000 = 1x, 12500 = 1.25x, 17500 = 1.75x, 20000 = 2x, 30000 = 3x, 40000 = 4x). */
  readonly multiplierBps?: number | null;
  readonly fixedHourlyRateMinor?: number | null;
  readonly fixedAmountMinor?: number | null;
  readonly isOverride?: boolean;
  readonly appliesOnHoliday?: boolean;
  readonly note?: string | null;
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

export interface OvertimeEntryPayBreakdown {
  readonly entryId: string;
  readonly shiftId: string | null;
  readonly localDate: string;
  readonly rateVersionId: string;
  readonly rawMinutes: number;
  readonly roundedMinutes: number;
  readonly effectiveRateMode: OtRateMode;
  readonly effectiveMultiplierBps: number | null;
  readonly effectiveFixedHourlyRateMinor: number | null;
  readonly isOverride: boolean;
  readonly amountMinor: number;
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
  readonly holidayExtraPayMinor: number;
  readonly restDayExtraPayMinor: number;
  readonly compOffEarnedMinutes: number;
  readonly appliedDayClassification: ShiftDayClassification;
  readonly totalShiftPayMinor: number;
}

export interface PayrollBucketBreakdown {
  readonly shiftCount: number;
  readonly totalPaidMinutes: number;
  readonly baseMinutes: number;
  readonly overtimeMinutes: number;
  readonly manualOvertimeMinutes: number;
  readonly basePayMinor: number;
  readonly overtimePayMinor: number;
  readonly manualOvertimePayMinor: number;
  readonly modifierPayMinor: number;
  readonly holidayExtraPayMinor: number;
  readonly restDayExtraPayMinor: number;
  readonly compOffEarnedMinutes: number;
  readonly leavePayMinor: number;
  readonly unpaidAbsenceDeductionMinor: number;
  readonly ruleAllowancesMinor: number;
  readonly manualAllowancesMinor: number;
  readonly bonusesMinor: number;
  readonly grossMinor: number;
  readonly ruleDeductionsMinor: number;
  readonly manualDeductionsMinor: number;
  readonly deductionsMinor: number;
  readonly netMinor: number;
  readonly shifts: readonly ShiftPayBreakdown[];
  readonly overtimeEntries: readonly OvertimeEntryPayBreakdown[];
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

/** Exact BigInt HALF_UP integer division for arbitrary signed numerators and positive denominators. */
export function divRoundHalfUpBigInt(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) {
    throw new DomainError('INVALID_INPUT', `Denominator must be positive, got ${denominator.toString()}`);
  }
  if (numerator === 0n) return 0;
  const negative = numerator < 0n;
  const absNum = negative ? -numerator : numerator;
  const rounded = (absNum + denominator / 2n) / denominator;
  const result = Number(negative ? -rounded : rounded);
  if (!Number.isSafeInteger(result)) {
    throw new DomainError('MONEY_OVERFLOW', 'Payroll calculation exceeded safe integer range');
  }
  return result;
}

/** Exact BigInt HALF_UP integer division for non-negative numerators and positive denominators. */
export function mulDivRoundHalfUp(a: number, b: number, denom: number): number {
  if (denom <= 0) {
    throw new DomainError('INVALID_INPUT', `Denominator must be positive, got ${denom}`);
  }
  if (a === 0 || b === 0) return 0;
  const sign = (a < 0 ? -1n : 1n) * (b < 0 ? -1n : 1n);
  return divRoundHalfUpBigInt(sign * BigInt(Math.abs(a)) * BigInt(Math.abs(b)), BigInt(denom));
}

export function roundMinutesWithMode(
  minutes: number,
  granularity: number,
  mode: OtRoundingMode = 'NEAREST',
): number {
  if (minutes <= 0) return 0;
  const g = Math.floor(granularity);
  if (g <= 1) return minutes;
  if (mode === 'DOWN') {
    return Math.floor(minutes / g) * g;
  }
  if (mode === 'UP') {
    return Math.ceil(minutes / g) * g;
  }
  // Deterministic HALF_UP rounding to nearest granularity
  return Math.floor((minutes + g / 2) / g) * g;
}

function roundMinutes(minutes: number, granularity: number, mode: OtRoundingMode = 'NEAREST'): number {
  return roundMinutesWithMode(minutes, granularity, mode);
}

/** Detects overlapping timed overtime entries on the same localDate. */
export function detectOvertimeEntryOverlaps(
  entries: readonly Pick<
    PayrollOvertimeEntryInput,
    'id' | 'localDate' | 'startMinuteOfDay' | 'endMinuteOfDay' | 'status'
  >[],
): readonly { readonly firstId: string; readonly secondId: string; readonly localDate: string }[] {
  const conflicts: { firstId: string; secondId: string; localDate: string }[] = [];
  const byDate = new Map<
    string,
    { id: string; start: number; end: number }[]
  >();
  for (const e of entries) {
    if (e.status === 'CANCELLED') continue;
    if (
      e.startMinuteOfDay === undefined ||
      e.startMinuteOfDay === null ||
      e.endMinuteOfDay === undefined ||
      e.endMinuteOfDay === null
    ) {
      continue;
    }
    const list = byDate.get(e.localDate) ?? [];
    list.push({ id: e.id, start: e.startMinuteOfDay, end: e.endMinuteOfDay });
    byDate.set(e.localDate, list);
  }
  for (const [localDate, list] of byDate) {
    list.sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (list[j]!.start < list[i]!.end) {
          conflicts.push({ firstId: list[i]!.id, secondId: list[j]!.id, localDate });
        } else {
          break;
        }
      }
    }
  }
  return conflicts;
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

/**
 * Exact rational minor-units-per-minute base rate for OT/leave calculation.
 * Never rounds hourly rate early (e.g. 6,000 / 30 / 12h stays 600000 / 21600 minor/min),
 * preventing cumulative rounding drift across 1.75x / 2x / 3x / multi-entry OT.
 */
export function resolveOtBaseRateRational(
  rate: PayRateVersionSpec,
  periodStartDate: string,
): { readonly num: bigint; readonly den: bigint } {
  if (rate.wageMode === 'HOURLY' || rate.wageMode === 'MIXED') {
    return { num: BigInt(rate.baseRateMinor), den: 60n };
  }
  const otDayMin = Math.max(1, rate.otStandardDayMin ?? rate.dailyStandardMin);
  if (rate.wageMode === 'DAILY') {
    return { num: BigInt(rate.baseRateMinor), den: BigInt(otDayMin) };
  }
  const monthly = requireMonthlySalaryMinor(rate);
  const divisorDays = resolveOtDivisorDays(rate, periodStartDate);
  return { num: BigInt(monthly), den: BigInt(divisorDays) * BigInt(otDayMin) };
}

/**
 * Resolves the exact hourly rate rounded to minor units ONLY for display/modifiers.
 */
export function resolveDisplayOtHourlyRateMinor(
  rate: PayRateVersionSpec,
  periodStartDate: string,
): number {
  const { num, den } = resolveOtBaseRateRational(rate, periodStartDate);
  return divRoundHalfUpBigInt(num * 60n, den);
}

function effectiveHourlyRateMinor(rate: PayRateVersionSpec): number {
  if (rate.wageMode === 'HOURLY' || rate.wageMode === 'MIXED') {
    return rate.baseRateMinor;
  }
  if (rate.wageMode === 'DAILY') {
    return mulDivRoundHalfUp(rate.baseRateMinor, 60, rate.dailyStandardMin);
  }
  const monthly = requireMonthlySalaryMinor(rate);
  const periodMinutes = rate.expectedWorkDaysPerPeriod * rate.dailyStandardMin;
  return mulDivRoundHalfUp(monthly, 60, periodMinutes);
}

/** Exact daily base rate in minor units for holiday/rest-day extra pay computation. */
export function resolveDailyRateMinorForHoliday(
  rate: PayRateVersionSpec,
  periodStartDate: string,
): number {
  if (rate.wageMode === 'DAILY') {
    return rate.baseRateMinor;
  }
  if (rate.wageMode === 'HOURLY' || rate.wageMode === 'MIXED') {
    return mulDivRoundHalfUp(rate.baseRateMinor, rate.dailyStandardMin, 60);
  }
  const monthly = requireMonthlySalaryMinor(rate);
  const divisorDays = resolveMonthlyAbsenceDivisorDays(rate, periodStartDate);
  return mulDivRoundHalfUp(monthly, 1, divisorDays);
}

export function resolveEffectiveMonthlySalaryMode(rate: PayRateVersionSpec): MonthlySalaryMode {
  if (rate.monthlySalaryMode) return rate.monthlySalaryMode;
  return rate.prorateFixedSalary ? 'ATTENDANCE_MONTHLY' : 'FIXED_MONTHLY';
}

/**
 * Evaluates a single overtime entry deterministically using exact BigInt rational arithmetic.
 * Respects per-entry override (`isOverride`) and falls back cleanly to job default when reset.
 */
export function evaluateOvertimeEntry(params: {
  readonly entry: PayrollOvertimeEntryInput;
  readonly rate: PayRateVersionSpec;
  readonly periodStartDate: string;
}): OvertimeEntryPayBreakdown {
  const { entry, rate, periodStartDate } = params;
  if (entry.durationMin < 0 || entry.durationMin > 1440) {
    throw new DomainError('INVALID_INPUT', `Overtime durationMin must be 0..1440, got ${entry.durationMin}`);
  }
  const isOverride = Boolean(entry.isOverride);
  const effectiveRateMode: OtRateMode =
    isOverride && entry.rateMode ? entry.rateMode : (rate.otRateMode ?? 'MULTIPLIER');
  const roundingMode: OtRoundingMode = rate.otRoundingMode ?? 'NEAREST';
  const roundedMinutes =
    effectiveRateMode === 'FIXED_TASK'
      ? entry.durationMin
      : roundMinutes(entry.durationMin, rate.policy.roundingMinutes, roundingMode);

  let amountMinor = 0;
  let effectiveMultiplierBps: number | null = null;
  let effectiveFixedHourlyRateMinor: number | null = null;

  if (effectiveRateMode === 'FIXED_TASK') {
    const fixedAmt =
      isOverride && entry.fixedAmountMinor !== undefined && entry.fixedAmountMinor !== null
        ? entry.fixedAmountMinor
        : (entry.fixedAmountMinor ?? rate.otFixedTaskMinor ?? 0);
    if (fixedAmt < 0) {
      throw new DomainError('INVALID_INPUT', 'Fixed OT task amount cannot be negative');
    }
    amountMinor = fixedAmt;
  } else if (effectiveRateMode === 'FIXED_HOURLY') {
    const hourlyMinor =
      isOverride &&
      entry.fixedHourlyRateMinor !== undefined &&
      entry.fixedHourlyRateMinor !== null
        ? entry.fixedHourlyRateMinor
        : (rate.otFixedHourlyRateMinor ?? entry.fixedHourlyRateMinor ?? 0);
    if (hourlyMinor < 0) {
      throw new DomainError('INVALID_INPUT', 'Fixed OT hourly rate cannot be negative');
    }
    effectiveFixedHourlyRateMinor = hourlyMinor;
    amountMinor = divRoundHalfUpBigInt(BigInt(hourlyMinor) * BigInt(roundedMinutes), 60n);
  } else {
    const { totalMultiplierBps } = resolveOvertimeBps(rate.policy);
    const multBps =
      isOverride && entry.multiplierBps !== undefined && entry.multiplierBps !== null
        ? entry.multiplierBps
        : totalMultiplierBps;
    if (multBps < 0) {
      throw new DomainError('INVALID_INPUT', 'Overtime multiplier cannot be negative');
    }
    effectiveMultiplierBps = multBps;
    const rat = resolveOtBaseRateRational(rate, periodStartDate);
    amountMinor = divRoundHalfUpBigInt(
      rat.num * BigInt(roundedMinutes) * BigInt(multBps),
      rat.den * 10000n,
    );
  }

  return {
    entryId: entry.id,
    shiftId: entry.shiftId,
    localDate: entry.localDate,
    rateVersionId: rate.id,
    rawMinutes: entry.durationMin,
    roundedMinutes,
    effectiveRateMode,
    effectiveMultiplierBps,
    effectiveFixedHourlyRateMinor,
    isOverride,
    amountMinor,
  };
}

function evaluateDayPolicyExtra(params: {
  readonly policyKind: HolidayWorkPolicy;
  readonly multiplierBps: number;
  readonly fixedBonusMinor: number;
  readonly dailyBaseMinor: number;
  readonly paidMinutes: number;
  readonly standardDayMin: number;
}): { readonly extraPayMinor: number; readonly compOffMin: number } {
  switch (params.policyKind) {
    case 'COMP_OFF_ONLY':
      return {
        extraPayMinor: 0,
        compOffMin: params.paidMinutes > 0 ? params.paidMinutes : params.standardDayMin,
      };
    case 'EXTRA_1X_DAY':
      return { extraPayMinor: params.dailyBaseMinor, compOffMin: 0 };
    case 'EXTRA_2X_DAY':
      return { extraPayMinor: params.dailyBaseMinor * 2, compOffMin: 0 };
    case 'MULTIPLIER_DAY':
      return {
        extraPayMinor: mulDivRoundHalfUp(params.dailyBaseMinor, Math.max(0, params.multiplierBps), 10000),
        compOffMin: 0,
      };
    case 'FIXED_HOLIDAY_BONUS':
      return { extraPayMinor: Math.max(0, params.fixedBonusMinor), compOffMin: 0 };
    case 'INCLUDED_NO_EXTRA':
    default:
      return { extraPayMinor: 0, compOffMin: 0 };
  }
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

/** Exact rational accumulator (BigInt) so segment/day-weight proration rounds ONCE at the end. */
interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function addRational(acc: Rational, num: bigint, den: bigint): Rational {
  if (num === 0n) return acc;
  const n = acc.num * den + num * acc.den;
  const d = acc.den * den;
  const g = gcdBigInt(n, d);
  return { num: n / g, den: d / g };
}

function roundRational(r: Rational): number {
  return divRoundHalfUpBigInt(r.num, r.den);
}

function minRational(a: Rational, b: Rational): Rational {
  return a.num * b.den <= b.num * a.den ? a : b;
}

/**
 * One rate-version segment of the accounting window (C04). The window is
 * `resolveMonthlyAbsenceDivisorDays(periodRate)` calendar days starting at the period
 * anchor (e.g. 30 for FIXED_30), so a raise effective mid-window prorates by segment
 * days: 6,000 for 15/30 + 6,600 for 15/30 = 6,300. Days not covered by any version
 * (version ended with no successor) stay on the last covering version, preserving the
 * historical full-salary behavior instead of throwing or silently dropping salary.
 */
interface MonthlySegment {
  readonly rate: PayRateVersionSpec;
  readonly days: number;
}

function buildMonthlySegments(params: {
  readonly rateVersions: readonly PayRateVersionSpec[];
  readonly periodAnchorDate: string;
  readonly windowDays: number;
  readonly periodRate: PayRateVersionSpec;
}): readonly MonthlySegment[] {
  const segments: { rate: PayRateVersionSpec; days: number }[] = [];
  let lastRate = params.periodRate;
  for (let offset = 0; offset < params.windowDays; offset += 1) {
    const date = addDaysToLocalDate(params.periodAnchorDate, offset);
    try {
      lastRate = resolveRateForDate(params.rateVersions, date);
    } catch (err) {
      if (!(err instanceof DomainError) || err.code !== 'PAY_RATE_NOT_FOUND') throw err;
      // Uncovered day: keep last covering version (see docstring).
    }
    const tail = segments[segments.length - 1];
    if (tail && tail.rate.id === lastRate.id) tail.days += 1;
    else segments.push({ rate: lastRate, days: 1 });
  }
  return segments;
}

/** Rate effective on a leave date, falling back to the period rate for uncovered dates. */
function resolveRateForLeaveDate(
  versions: readonly PayRateVersionSpec[],
  localDate: string,
  fallback: PayRateVersionSpec,
): PayRateVersionSpec {
  try {
    return resolveRateForDate(versions, localDate);
  } catch (err) {
    if (err instanceof DomainError && err.code === 'PAY_RATE_NOT_FOUND') return fallback;
    throw err;
  }
}

function calculateBucket(params: {
  readonly shifts: readonly {
    readonly id: string;
    readonly localDate: string;
    readonly paidMinutes: number;
    readonly nightMin: number;
    readonly isHoliday: boolean;
    readonly dayClassification: ShiftDayClassification;
  }[];
  readonly overtimeEntries: readonly PayrollOvertimeEntryInput[];
  readonly leaves: readonly PayrollLeaveInput[];
  readonly rateVersions: readonly PayRateVersionSpec[];
  readonly periodAnchorDate: string;
  readonly adjustments: readonly PayrollAdjustmentInput[];
}): PayrollBucketBreakdown {
  const sortedShifts = [...params.shifts].sort((a, b) => a.localDate.localeCompare(b.localDate));

  // Resolve primary period rate (for fixed monthly base & period-level allowances/deductions)
  const periodRate = resolveRateForDate(params.rateVersions, params.periodAnchorDate);

  // Index explicit overtime entries by shiftId & localDate to prevent accidental double-counting
  const shiftIdsWithManualOt = new Set<string>();
  const manualOtByDate = new Map<string, OvertimeEntryPayBreakdown[]>();
  const overtimeEntryBreakdowns: OvertimeEntryPayBreakdown[] = [];
  let manualOvertimeMinutes = 0;
  let manualOvertimePayMinor = 0;

  const sortedOtEntries = [...params.overtimeEntries].sort((a, b) =>
    a.localDate.localeCompare(b.localDate) || a.id.localeCompare(b.id),
  );
  for (const entry of sortedOtEntries) {
    const rate = resolveRateForDate(params.rateVersions, entry.localDate);
    const ev = evaluateOvertimeEntry({
      entry,
      rate,
      periodStartDate: params.periodAnchorDate,
    });
    if (entry.shiftId) {
      shiftIdsWithManualOt.add(entry.shiftId);
    }
    overtimeEntryBreakdowns.push(ev);
    manualOvertimeMinutes += ev.roundedMinutes;
    manualOvertimePayMinor += ev.amountMinor;
    const list = manualOtByDate.get(entry.localDate) ?? [];
    list.push(ev);
    manualOtByDate.set(entry.localDate, list);
  }

  // Track weekly accumulated regular minutes for weekly OT calculation
  const weeklyRegularAcc = new Map<string, number>();
  const weeklyTotalAcc = new Map<string, number>();

  const shiftBreakdowns: ShiftPayBreakdown[] = [];
  let totalPaidMinutes = 0;
  let totalBaseMinutes = 0;
  let totalAutoOvertimeMinutes = 0;
  let shiftBasePayTotal = 0;
  let autoOvertimePayTotal = 0;
  let modifierPayTotal = 0;
  let holidayExtraPayTotal = 0;
  let restDayExtraPayTotal = 0;
  let compOffEarnedMinutesTotal = 0;
  // PER_SHIFT rule allowances use the rate version effective on each shift's own date
  // (C04: a mid-period revision must not reprice earlier shifts' allowances).
  let perShiftRuleAllowancesMinor = 0;

  // Track holiday/rest extra pay per date for NO_STACK_USE_HIGHER enforcement
  const holidayPayByDate = new Map<string, { extra: number; shiftAutoOt: number; kind: 'HOLIDAY' | 'REST_DAY' }>();

  for (const sh of sortedShifts) {
    const rate = resolveRateForDate(params.rateVersions, sh.localDate);
    const policy = rate.policy;
    const roundingMode = rate.otRoundingMode ?? 'NEAREST';
    const paidMin = roundMinutes(sh.paidMinutes, policy.roundingMinutes, roundingMode);
    const hourlyMinor = effectiveHourlyRateMinor(rate);
    const otRat = resolveOtBaseRateRational(rate, params.periodAnchorDate);
    const { totalMultiplierBps, premiumOnlyBps } = resolveOvertimeBps(policy);

    const wk = weekStartKey(sh.localDate);
    const priorWeeklyRegular = weeklyRegularAcc.get(wk) ?? 0;
    const priorWeeklyTotal = weeklyTotalAcc.get(wk) ?? 0;

    const autoOtAllowedForMode =
      (rate.autoShiftOtEnabled ?? true) &&
      !shiftIdsWithManualOt.has(sh.id) &&
      (rate.wageMode !== 'MONTHLY' || Boolean(rate.monthlyOvertimeEnabled));

    // Compute daily OT vs weekly OT according to explicit conflict policy (T28, T29)
    const dailyThreshold = Math.max(0, policy.dailyThresholdMin);
    const weeklyThreshold = Math.max(0, policy.weeklyThresholdMin);

    let dailyOtMin = dailyThreshold > 0 ? Math.max(0, paidMin - dailyThreshold) : 0;
    const regularAfterDaily = paidMin - dailyOtMin;
    let weeklyOtMin = 0;

    if (weeklyThreshold > 0) {
      if (policy.conflictPolicy === 'DAILY_FIRST_NO_DOUBLE') {
        const newRegularAcc = priorWeeklyRegular + regularAfterDaily;
        const excessRegular = Math.max(0, newRegularAcc - weeklyThreshold);
        weeklyOtMin = Math.min(regularAfterDaily, excessRegular);
      } else if (policy.conflictPolicy === 'HIGHER_OF_DAILY_OR_WEEKLY') {
        const newTotalAcc = priorWeeklyTotal + paidMin;
        const priorWeeklyOt = Math.max(0, priorWeeklyTotal - weeklyThreshold);
        const cumulativeWeeklyOt = Math.max(0, newTotalAcc - weeklyThreshold);
        const shiftWeeklyOtCandidate = Math.max(0, cumulativeWeeklyOt - priorWeeklyOt);
        if (shiftWeeklyOtCandidate > dailyOtMin) {
          weeklyOtMin = shiftWeeklyOtCandidate - dailyOtMin;
        }
      } else {
        const newTotalAcc = priorWeeklyTotal + paidMin;
        const priorWeeklyOt = Math.max(0, priorWeeklyTotal - weeklyThreshold);
        const cumulativeWeeklyOt = Math.max(0, newTotalAcc - weeklyThreshold);
        weeklyOtMin = Math.max(0, cumulativeWeeklyOt - priorWeeklyOt);
      }
    }

    weeklyRegularAcc.set(wk, priorWeeklyRegular + regularAfterDaily);
    weeklyTotalAcc.set(wk, priorWeeklyTotal + paidMin);

    let effectiveOtMin =
      policy.conflictPolicy === 'STACK_EXPLICIT'
        ? dailyOtMin + weeklyOtMin
        : Math.min(paidMin, dailyOtMin + weeklyOtMin);
    if (!autoOtAllowedForMode) {
      dailyOtMin = 0;
      weeklyOtMin = 0;
      effectiveOtMin = 0;
    }

    const baseMin =
      policy.conflictPolicy === 'STACK_EXPLICIT'
        ? Math.max(0, paidMin - dailyOtMin)
        : paidMin - effectiveOtMin;

    let basePayMinor = 0;
    let otPayMinor = 0;

    if (rate.wageMode === 'HOURLY') {
      if (policy.conflictPolicy === 'STACK_EXPLICIT') {
        basePayMinor = mulDivRoundHalfUp(paidMin, hourlyMinor, 60);
        otPayMinor = autoOtAllowedForMode
          ? divRoundHalfUpBigInt(
              otRat.num * BigInt(effectiveOtMin) * BigInt(premiumOnlyBps),
              otRat.den * 10000n,
            )
          : 0;
      } else {
        basePayMinor = mulDivRoundHalfUp(baseMin, hourlyMinor, 60);
        otPayMinor = autoOtAllowedForMode
          ? divRoundHalfUpBigInt(
              otRat.num * BigInt(effectiveOtMin) * BigInt(totalMultiplierBps),
              otRat.den * 10000n,
            )
          : 0;
      }
    } else if (rate.wageMode === 'DAILY') {
      basePayMinor = rate.baseRateMinor;
      otPayMinor = autoOtAllowedForMode
        ? divRoundHalfUpBigInt(
            otRat.num * BigInt(effectiveOtMin) * BigInt(totalMultiplierBps),
            otRat.den * 10000n,
          )
        : 0;
    } else if (rate.wageMode === 'MONTHLY') {
      // Fixed monthly salary is added ONCE at the period level (T31: NEVER double-count hours!)
      // Automatic shift OT pays ONLY when monthlyOvertimeEnabled is true (B-036 fix).
      basePayMinor = 0;
      if (autoOtAllowedForMode && effectiveOtMin > 0) {
        if ((rate.otRateMode ?? 'MULTIPLIER') === 'FIXED_HOURLY') {
          otPayMinor = divRoundHalfUpBigInt(
            BigInt(rate.otFixedHourlyRateMinor ?? 0) * BigInt(effectiveOtMin),
            60n,
          );
        } else {
          otPayMinor = divRoundHalfUpBigInt(
            otRat.num * BigInt(effectiveOtMin) * BigInt(totalMultiplierBps),
            otRat.den * 10000n,
          );
        }
      }
    } else {
      // MIXED: monthly fixed salary at period level + hourly overtime for extra hours above threshold
      basePayMinor = 0;
      otPayMinor = autoOtAllowedForMode
        ? divRoundHalfUpBigInt(
            otRat.num * BigInt(effectiveOtMin) * BigInt(totalMultiplierBps),
            otRat.den * 10000n,
          )
        : 0;
    }

    // Day classification & holiday/rest-day work policies
    const isWeekend = policy.weekendDays.includes(dayOfWeekLocalDate(sh.localDate));
    const appliedDayClassification: ShiftDayClassification =
      sh.isHoliday || sh.dayClassification === 'HOLIDAY'
        ? 'HOLIDAY'
        : sh.dayClassification === 'REST_DAY'
          ? 'REST_DAY'
          : isWeekend || sh.dayClassification === 'WEEKEND'
            ? 'WEEKEND'
            : 'REGULAR';

    const holidayPolicy = rate.holidayWorkPolicy ?? 'INCLUDED_NO_EXTRA';
    const restDayPolicy = rate.restDayWorkPolicy ?? 'INCLUDED_NO_EXTRA';
    const dailyBaseForHoliday = resolveDailyRateMinorForHoliday(rate, params.periodAnchorDate);

    let holidayExtraPayMinor = 0;
    let restDayExtraPayMinor = 0;
    let compOffEarnedMinutes = 0;

    if (appliedDayClassification === 'HOLIDAY' && holidayPolicy !== 'INCLUDED_NO_EXTRA') {
      const ev = evaluateDayPolicyExtra({
        policyKind: holidayPolicy,
        multiplierBps: rate.holidayWorkMultiplierBps ?? 10000,
        fixedBonusMinor: rate.holidayFixedBonusMinor ?? 0,
        dailyBaseMinor: dailyBaseForHoliday,
        paidMinutes: paidMin,
        standardDayMin: rate.dailyStandardMin,
      });
      holidayExtraPayMinor = ev.extraPayMinor;
      compOffEarnedMinutes = ev.compOffMin;
    } else if (appliedDayClassification === 'REST_DAY' && restDayPolicy !== 'INCLUDED_NO_EXTRA') {
      const ev = evaluateDayPolicyExtra({
        policyKind: restDayPolicy,
        multiplierBps: rate.restDayWorkMultiplierBps ?? 10000,
        fixedBonusMinor: rate.restDayFixedBonusMinor ?? 0,
        dailyBaseMinor: dailyBaseForHoliday,
        paidMinutes: paidMin,
        standardDayMin: rate.dailyStandardMin,
      });
      restDayExtraPayMinor = ev.extraPayMinor;
      compOffEarnedMinutes = ev.compOffMin;
    }

    // Legacy Night, Weekend, and Holiday modifiers (skip holidayPremiumBps if explicit holidayWorkPolicy handled it)
    const nightBps = sh.nightMin > 0 ? policy.nightPremiumBps : 0;
    const weekendBps = isWeekend ? policy.weekendPremiumBps : 0;
    const holidayBps =
      appliedDayClassification === 'HOLIDAY' && holidayPolicy === 'INCLUDED_NO_EXTRA'
        ? policy.holidayPremiumBps
        : 0;

    let modifierMinor = 0;
    if (nightBps > 0 && weekendBps === 0 && holidayBps === 0) {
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

    if (holidayExtraPayMinor > 0 || restDayExtraPayMinor > 0) {
      const prev = holidayPayByDate.get(sh.localDate);
      const addedExtra = holidayExtraPayMinor + restDayExtraPayMinor;
      holidayPayByDate.set(sh.localDate, {
        extra: (prev?.extra ?? 0) + addedExtra,
        shiftAutoOt: (prev?.shiftAutoOt ?? 0) + otPayMinor,
        kind: holidayExtraPayMinor > 0 ? 'HOLIDAY' : 'REST_DAY',
      });
    }

    for (const a of rate.allowances) {
      if (a.kind === 'PER_SHIFT') perShiftRuleAllowancesMinor += a.amountMinor;
    }

    totalPaidMinutes += paidMin;
    totalBaseMinutes += baseMin;
    totalAutoOvertimeMinutes += effectiveOtMin;
    shiftBasePayTotal += basePayMinor;
    autoOvertimePayTotal += otPayMinor;
    modifierPayTotal += modifierMinor;
    holidayExtraPayTotal += holidayExtraPayMinor;
    restDayExtraPayTotal += restDayExtraPayMinor;
    compOffEarnedMinutesTotal += compOffEarnedMinutes;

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
      holidayExtraPayMinor,
      restDayExtraPayMinor,
      compOffEarnedMinutes,
      appliedDayClassification,
      totalShiftPayMinor:
        basePayMinor + otPayMinor + modifierMinor + holidayExtraPayMinor + restDayExtraPayMinor,
    });
  }

  // Apply holidayOtStacking = NO_STACK_USE_HIGHER per date when both holiday/rest extra and OT exist
  let stackingDeductionFromOt = 0;
  let stackingDeductionFromHoliday = 0;
  let stackingDeductionFromRest = 0;
  for (const [localDate, info] of holidayPayByDate) {
    const rate = resolveRateForDate(params.rateVersions, localDate);
    if ((rate.holidayOtStacking ?? 'STACK') !== 'NO_STACK_USE_HIGHER') continue;
    const dayManualOt = (manualOtByDate.get(localDate) ?? []).reduce(
      (sum, e) => sum + e.amountMinor,
      0,
    );
    const dayTotalOt = info.shiftAutoOt + dayManualOt;
    if (info.extra > 0 && dayTotalOt > 0) {
      if (info.extra >= dayTotalOt) {
        stackingDeductionFromOt += dayTotalOt;
      } else if (info.kind === 'HOLIDAY') {
        stackingDeductionFromHoliday += info.extra;
      } else {
        stackingDeductionFromRest += info.extra;
      }
    }
  }

  const effectiveManualAndAutoOtPay = Math.max(
    0,
    autoOvertimePayTotal + manualOvertimePayMinor - stackingDeductionFromOt,
  );
  const effectiveHolidayExtraPay = Math.max(0, holidayExtraPayTotal - stackingDeductionFromHoliday);
  const effectiveRestDayExtraPay = Math.max(0, restDayExtraPayTotal - stackingDeductionFromRest);
  const totalOvertimeMinutes = totalAutoOvertimeMinutes + manualOvertimeMinutes;

  // Fixed monthly salary component (T31: never double-counted from shift hours).
  // Phase 5.1 P0 fixes:
  // - C04: prorated across rate-version segments of the accounting window, so a
  //   mid-period raise pays each salary for its own segment days only.
  // - C02: FIXED_MONTHLY deducts the UNPAID fraction (1 - payFactor) of every leave,
  //   so a 50%-paid day on 6,000/30 deducts 100 (net 5,900), not 0.
  // - C03: ATTENDANCE_MONTHLY counts UNIQUE days (two shifts on one day = 1 day) and
  //   weights leave by minutes/dailyStandardMin * payFactor, capped at 1 day per date
  //   and at the full segment-prorated monthly salary overall.
  // - C05: MONTHLY/MIXED segment versions must carry monthlySalaryMinor (no fallback
  //   to the hourly baseRateMinor).
  let periodFixedBaseMinor = 0;
  let unpaidAbsenceDeductionMinor = 0;
  let monthlySegments: readonly MonthlySegment[] | null = null;
  let monthlyWindowDays = 0;
  if (periodRate.wageMode === 'MONTHLY' || periodRate.wageMode === 'MIXED') {
    requireMonthlySalaryMinor(periodRate);
    monthlyWindowDays = resolveMonthlyAbsenceDivisorDays(periodRate, params.periodAnchorDate);
    monthlySegments = buildMonthlySegments({
      rateVersions: params.rateVersions,
      periodAnchorDate: params.periodAnchorDate,
      windowDays: monthlyWindowDays,
      periodRate,
    });

    // Segment-prorated full monthly salary (exact rational, rounded once).
    // A segment whose version switched to HOURLY/DAILY contributes no monthly base
    // (its shifts pay through the hourly/daily path instead).
    let grossMonthly: Rational = { num: 0n, den: 1n };
    for (const seg of monthlySegments) {
      if (seg.rate.wageMode === 'MONTHLY' || seg.rate.wageMode === 'MIXED') {
        grossMonthly = addRational(
          grossMonthly,
          BigInt(requireMonthlySalaryMinor(seg.rate)) * BigInt(seg.days),
          BigInt(monthlyWindowDays),
        );
      }
    }

    const effectiveMode = resolveEffectiveMonthlySalaryMode(periodRate);
    if (effectiveMode === 'ATTENDANCE_MONTHLY') {
      // Unique-day weights: a worked day = 1 (existing semantics: shift count per day,
      // not minutes); leave adds minutes/dailyStandardMin * payFactor for paid leave.
      const weightByDate = new Map<string, Rational>();
      const addWeight = (date: string, num: bigint, den: bigint): void => {
        const prev = weightByDate.get(date) ?? { num: 0n, den: 1n };
        weightByDate.set(date, addRational(prev, num, den));
      };
      const shiftDates = new Set<string>();
      for (const sh of sortedShifts) {
        if (shiftDates.has(sh.localDate)) continue;
        shiftDates.add(sh.localDate);
        addWeight(sh.localDate, 1n, 1n);
      }
      for (const lv of params.leaves) {
        if (!lv.isPaid || lv.payFactorBps <= 0 || lv.minutes <= 0) continue;
        const leaveRate = resolveRateForLeaveDate(params.rateVersions, lv.localDate, periodRate);
        const standardMin = Math.max(1, leaveRate.dailyStandardMin);
        addWeight(
          lv.localDate,
          BigInt(lv.minutes) * BigInt(Math.min(10000, lv.payFactorBps)),
          BigInt(standardMin) * 10000n,
        );
      }
      let attendanceBase: Rational = { num: 0n, den: 1n };
      for (const [date, weight] of weightByDate) {
        const capped = minRational(weight, { num: 1n, den: 1n });
        const dateRate = resolveRateForLeaveDate(params.rateVersions, date, periodRate);
        if (dateRate.wageMode !== 'MONTHLY' && dateRate.wageMode !== 'MIXED') continue;
        const monthly = requireMonthlySalaryMinor(dateRate);
        attendanceBase = addRational(
          attendanceBase,
          BigInt(monthly) * capped.num,
          BigInt(monthlyWindowDays) * capped.den,
        );
      }
      periodFixedBaseMinor = roundRational(minRational(attendanceBase, grossMonthly));
    } else {
      // FIXED_MONTHLY: deduct the unpaid fraction of every leave at the salary
      // effective on the leave's own date (C02 + C04).
      let deduction: Rational = { num: 0n, den: 1n };
      for (const lv of params.leaves) {
        if (lv.minutes <= 0) continue;
        const unpaidBps = !lv.isPaid
          ? 10000
          : Math.max(0, Math.min(10000, 10000 - lv.payFactorBps));
        if (unpaidBps <= 0) continue;
        const leaveRate = resolveRateForLeaveDate(params.rateVersions, lv.localDate, periodRate);
        if (leaveRate.wageMode !== 'MONTHLY' && leaveRate.wageMode !== 'MIXED') continue;
        const monthly = requireMonthlySalaryMinor(leaveRate);
        const standardMin = Math.max(1, leaveRate.dailyStandardMin);
        deduction = addRational(
          deduction,
          BigInt(monthly) * BigInt(lv.minutes) * BigInt(unpaidBps),
          BigInt(monthlyWindowDays) * BigInt(standardMin) * 10000n,
        );
      }
      const grossMinorRounded = roundRational(grossMonthly);
      unpaidAbsenceDeductionMinor = Math.min(grossMinorRounded, roundRational(deduction));
      periodFixedBaseMinor = Math.max(0, grossMinorRounded - unpaidAbsenceDeductionMinor);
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

  // Rule allowances: PER_SHIFT from each shift's own rate version (accumulated above);
  // FIXED_PER_PERIOD prorated across rate-version segments for MONTHLY/MIXED (C04),
  // full period-rate amount otherwise. Single-version periods are unchanged.
  let ruleAllowancesMinor = perShiftRuleAllowancesMinor;
  if (monthlySegments !== null) {
    let fixedAllowances: Rational = { num: 0n, den: 1n };
    for (const seg of monthlySegments) {
      for (const a of seg.rate.allowances) {
        if (a.kind !== 'FIXED_PER_PERIOD') continue;
        fixedAllowances = addRational(
          fixedAllowances,
          BigInt(a.amountMinor) * BigInt(seg.days),
          BigInt(monthlyWindowDays),
        );
      }
    }
    ruleAllowancesMinor += roundRational(fixedAllowances);
  } else {
    for (const a of periodRate.allowances) {
      if (a.kind === 'FIXED_PER_PERIOD') ruleAllowancesMinor += a.amountMinor;
    }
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
    effectiveManualAndAutoOtPay +
    modifierPayTotal +
    effectiveHolidayExtraPay +
    effectiveRestDayExtraPay +
    leavePayMinor +
    ruleAllowancesMinor +
    manualAllowancesMinor +
    bonusesMinor +
    correctionSignedMinor;

  // Rule deductions: same segment proration as allowances for MONTHLY/MIXED (C04);
  // PERCENT_OF_GROSS_BPS is weighted by segment days. Single-version unchanged.
  let ruleDeductionsMinor = 0;
  if (monthlySegments !== null) {
    let deductions: Rational = { num: 0n, den: 1n };
    for (const seg of monthlySegments) {
      for (const d of seg.rate.deductions) {
        if (d.kind === 'FIXED_PER_PERIOD') {
          deductions = addRational(
            deductions,
            BigInt(d.amountMinor) * BigInt(seg.days),
            BigInt(monthlyWindowDays),
          );
        } else {
          deductions = addRational(
            deductions,
            BigInt(Math.max(0, grossMinor)) * BigInt(d.amountMinor) * BigInt(seg.days),
            10000n * BigInt(monthlyWindowDays),
          );
        }
      }
    }
    ruleDeductionsMinor = roundRational(deductions);
  } else {
    for (const d of periodRate.deductions) {
      if (d.kind === 'FIXED_PER_PERIOD') ruleDeductionsMinor += d.amountMinor;
      else ruleDeductionsMinor += mulDivRoundHalfUp(Math.max(0, grossMinor), d.amountMinor, 10000);
    }
  }

  const deductionsMinor = ruleDeductionsMinor + manualDeductionsMinor;
  const netMinor = grossMinor - deductionsMinor;

  return {
    shiftCount: sortedShifts.length,
    totalPaidMinutes,
    baseMinutes: totalBaseMinutes,
    overtimeMinutes: totalOvertimeMinutes,
    manualOvertimeMinutes,
    basePayMinor,
    overtimePayMinor: effectiveManualAndAutoOtPay,
    manualOvertimePayMinor,
    modifierPayMinor: modifierPayTotal,
    holidayExtraPayMinor: effectiveHolidayExtraPay,
    restDayExtraPayMinor: effectiveRestDayExtraPay,
    compOffEarnedMinutes: compOffEarnedMinutesTotal,
    leavePayMinor,
    unpaidAbsenceDeductionMinor,
    ruleAllowancesMinor,
    manualAllowancesMinor,
    bonusesMinor,
    grossMinor,
    ruleDeductionsMinor,
    manualDeductionsMinor,
    deductionsMinor,
    netMinor,
    shifts: shiftBreakdowns,
    overtimeEntries: overtimeEntryBreakdowns,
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
  readonly overtimeEntries?: readonly PayrollOvertimeEntryInput[];
  readonly leaves: readonly PayrollLeaveInput[];
  readonly adjustments: readonly PayrollAdjustmentInput[];
  readonly finalizedNetMinor: number | null;
  readonly receivedMinor: number;
}): PayrollPeriodCalculation {
  const allOtEntries = params.overtimeEntries ?? [];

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
      dayClassification: s.dayClassification ?? (s.isHoliday ? 'HOLIDAY' : 'REGULAR'),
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
      dayClassification: s.dayClassification ?? (s.isHoliday ? 'HOLIDAY' : 'REGULAR'),
    }));

  const expectedOtEntries = allOtEntries.filter((e) => e.status !== 'CANCELLED');
  const earnedOtEntries = allOtEntries.filter((e) => e.status === 'ACTUAL');

  const expectedLeaves = params.leaves.filter((l) => l.status !== 'CANCELLED');
  const earnedLeaves = params.leaves.filter((l) => l.status === 'TAKEN' || l.status === 'APPROVED');

  const expected = calculateBucket({
    shifts: expectedShifts,
    overtimeEntries: expectedOtEntries,
    leaves: expectedLeaves,
    rateVersions: params.rateVersions,
    periodAnchorDate: params.periodStartDate,
    adjustments: params.adjustments,
  });

  const earned = calculateBucket({
    shifts: earnedShifts,
    overtimeEntries: earnedOtEntries,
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
