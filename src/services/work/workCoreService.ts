import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import {
  DEFAULT_OVERTIME_POLICY,
  detectOvertimeEntryOverlaps,
  requireMonthlySalaryMinor,
  type HolidayOtStacking,
  type HolidayWorkPolicy,
  type MonthlyAbsenceDivisorMode,
  type MonthlySalaryMode,
  type OtDivisorMode,
  type OtRateMode,
  type OtRoundingMode,
  type OvertimeAndModifierPolicy,
  type PayAllowanceRule,
  type PayDeductionRule,
  type PayRateVersionSpec,
  type ShiftDayClassification,
  type ShiftStatus,
  type WageMode,
} from '../../core/domain/work/payrollEngine';
import {
  generateRotationOccurrences,
  validateRotationPattern,
  type RotationPatternSpec,
  type RotationSlot,
} from '../../core/domain/work/rotation';
import {
  addDaysToLocalDate,
  computeNightOverlapMinutes,
  computePaidMinutes,
  computeShiftDurationMinutes,
  computeUniqueWorkedMinutes,
  daysInMonth,
  detectShiftOverlaps,
  formatLocalDate,
  parseLocalDate,
  resolveShiftInstants,
  validateShiftBreaks,
  type DstDisambiguation,
  type ShiftBreakInterval,
} from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';
import { assertNonNegativeMinor, type MinorUnits } from '../../domain/money/money';

export type ContractType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'FREELANCE' | 'MIXED';
export type PayPeriodKind = 'WEEKLY' | 'BIWEEKLY' | 'SEMIMONTHLY' | 'MONTHLY' | 'CUSTOM';
export type LeaveCode = 'ANNUAL' | 'SICK' | 'UNPAID' | 'COMPENSATORY' | 'PUBLIC_HOLIDAY' | 'CUSTOM';
export type LeaveEventStatus = 'PLANNED' | 'APPROVED' | 'TAKEN' | 'CANCELLED';

export interface JobRecord {
  readonly id: string;
  readonly bookId: string;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly employerName: string;
  readonly workplaceName: string | null;
  readonly contractType: ContractType;
  readonly currencyCode: string;
  readonly timezone: string;
  readonly colorHex: string;
  readonly iconGlyph: string;
  readonly defaultPayPeriodKind: PayPeriodKind;
  readonly cutoffDay: number;
  readonly note: string | null;
  readonly archivedAtUtc: string | null;
  readonly createdAtUtc: string;
}

export interface ShiftTemplateRecord {
  readonly id: string;
  readonly jobId: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly abbreviation: string;
  readonly colorHex: string;
  readonly iconGlyph: string;
  readonly startLocalMin: number;
  readonly durationMin: number;
  readonly unpaidBreakMin: number;
  readonly paidBreakMin: number;
  readonly isOffDay: boolean;
  readonly defaultNote: string | null;
  readonly archivedAtUtc: string | null;
}

export interface ShiftRecord {
  readonly id: string;
  readonly bookId: string;
  readonly jobId: string;
  readonly templateId: string | null;
  readonly rotationPatternId: string | null;
  readonly occurrenceKey: string | null;
  readonly localDate: string;
  readonly timezone: string;
  readonly plannedStartUtc: string;
  readonly plannedEndUtc: string;
  readonly plannedDurationMin: number;
  readonly plannedUnpaidBreakMin: number;
  readonly plannedPaidBreakMin: number;
  readonly actualStartUtc: string | null;
  readonly actualEndUtc: string | null;
  readonly actualDurationMin: number | null;
  readonly actualUnpaidBreakMin: number | null;
  readonly actualPaidBreakMin: number | null;
  readonly status: ShiftStatus;
  readonly isException: boolean;
  readonly overlapAcknowledged: boolean;
  readonly overlapReason: string | null;
  readonly isHoliday: boolean;
  readonly dayClassification?: ShiftDayClassification;
  readonly compOffEarnedMin?: number;
  readonly customColorHex: string | null;
  readonly customLabel: string | null;
  readonly note: string | null;
}

export interface OvertimeEntryRecord {
  readonly id: string;
  readonly bookId: string;
  readonly jobId: string;
  readonly shiftId: string | null;
  readonly localDate: string;
  readonly startMinuteOfDay: number | null;
  readonly endMinuteOfDay: number | null;
  readonly durationMin: number;
  readonly status: 'PLANNED' | 'ACTUAL' | 'CANCELLED';
  readonly rateMode: OtRateMode | null;
  readonly multiplierBps: number | null;
  readonly fixedHourlyRateMinor: number | null;
  readonly fixedAmountMinor: number | null;
  readonly isOverride: boolean;
  readonly appliesOnHoliday: boolean;
  readonly note: string | null;
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
}

export interface CompOffLedgerRecord {
  readonly id: string;
  readonly bookId: string;
  readonly jobId: string;
  readonly shiftId: string | null;
  readonly leaveEventId: string | null;
  readonly localDate: string;
  readonly deltaMin: number;
  readonly reason: string;
  readonly createdAtUtc: string;
}

export interface LeaveTypeRecord {
  readonly id: string;
  readonly jobId: string;
  readonly code: LeaveCode;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly isPaid: boolean;
  readonly payFactorBps: number;
  readonly annualQuotaMin: number;
}

export interface LeaveEventRecord {
  readonly id: string;
  readonly bookId: string;
  readonly jobId: string;
  readonly leaveTypeId: string;
  readonly localDate: string;
  readonly minutes: number;
  readonly status: LeaveEventStatus;
  readonly note: string | null;
}

export interface LeaveBalanceSummary {
  readonly leaveType: LeaveTypeRecord;
  readonly usedMinutes: number;
  readonly plannedMinutes: number;
  readonly remainingMinutes: number;
}

export interface WorkDayNoteRecord {
  readonly id: string;
  readonly bookId: string;
  readonly jobId: string;
  readonly localDate: string;
  readonly note: string;
  readonly updatedAtUtc: string;
}

export interface CalendarDayCell {
  readonly localDate: string;
  readonly dayOfMonth: number;
  readonly shifts: readonly ShiftRecord[];
  readonly overtimeEntries?: readonly OvertimeEntryRecord[];
  readonly leaves: readonly LeaveEventRecord[];
  readonly dayNote?: string | null;
  readonly totalPlannedPaidMin: number;
  readonly totalActualPaidMin: number;
}

interface JobRow {
  id: string;
  book_id: string;
  title_en: string;
  title_ar: string;
  employer_name: string;
  workplace_name: string | null;
  contract_type: ContractType;
  currency_code: string;
  timezone: string;
  color_hex: string;
  icon_glyph: string;
  default_pay_period_kind: PayPeriodKind;
  cutoff_day: number;
  note: string | null;
  archived_at_utc: string | null;
  created_at_utc: string;
}

interface RateRow {
  id: string;
  job_id: string;
  version_number: number;
  effective_from: string;
  effective_to: string | null;
  wage_mode: WageMode;
  currency_code: string;
  base_rate_minor: number;
  monthly_salary_minor: number | null;
  daily_standard_min: number;
  weekly_standard_min: number;
  expected_work_days_per_period: number;
  prorate_fixed_salary: number;
  monthly_rest_days_quota?: number;
  monthly_absence_divisor_mode?: MonthlyAbsenceDivisorMode;
  monthly_salary_mode?: MonthlySalaryMode;
  monthly_overtime_enabled?: number;
  ot_divisor_mode?: OtDivisorMode;
  ot_divisor_custom_days?: number | null;
  ot_standard_day_min?: number | null;
  ot_rate_mode?: OtRateMode;
  ot_fixed_hourly_rate_minor?: number | null;
  ot_fixed_task_minor?: number | null;
  ot_rounding_mode?: OtRoundingMode;
  holiday_work_policy?: HolidayWorkPolicy;
  holiday_work_multiplier_bps?: number;
  holiday_fixed_bonus_minor?: number;
  rest_day_work_policy?: HolidayWorkPolicy;
  rest_day_work_multiplier_bps?: number;
  rest_day_fixed_bonus_minor?: number;
  holiday_ot_stacking?: HolidayOtStacking;
  auto_shift_ot_enabled?: number;
  overtime_policy_json: string;
  allowances_json: string;
  deductions_json: string;
}

interface TemplateRow {
  id: string;
  job_id: string;
  name_en: string;
  name_ar: string;
  abbreviation: string;
  color_hex: string;
  icon_glyph: string;
  start_local_min: number;
  duration_min: number;
  unpaid_break_min: number;
  paid_break_min: number;
  is_off_day: number;
  default_note: string | null;
  archived_at_utc: string | null;
}

interface ShiftRow {
  id: string;
  book_id: string;
  job_id: string;
  template_id: string | null;
  rotation_pattern_id: string | null;
  occurrence_key: string | null;
  local_date: string;
  timezone: string;
  planned_start_utc: string;
  planned_end_utc: string;
  planned_duration_min: number;
  planned_unpaid_break_min: number;
  planned_paid_break_min: number;
  actual_start_utc: string | null;
  actual_end_utc: string | null;
  actual_duration_min: number | null;
  actual_unpaid_break_min: number | null;
  actual_paid_break_min: number | null;
  status: ShiftStatus;
  is_exception: number;
  overlap_acknowledged: number;
  overlap_reason: string | null;
  is_holiday: number;
  day_classification?: ShiftDayClassification;
  comp_off_earned_min?: number;
  custom_color_hex: string | null;
  custom_label: string | null;
  note: string | null;
}

interface OvertimeEntryRow {
  id: string;
  book_id: string;
  job_id: string;
  shift_id: string | null;
  local_date: string;
  start_minute_of_day: number | null;
  end_minute_of_day: number | null;
  duration_min: number;
  status: 'PLANNED' | 'ACTUAL' | 'CANCELLED';
  rate_mode: OtRateMode | null;
  multiplier_bps: number | null;
  fixed_hourly_rate_minor: number | null;
  fixed_amount_minor: number | null;
  is_override: number;
  applies_on_holiday: number;
  note: string | null;
  created_at_utc: string;
  updated_at_utc: string;
}

function mapOvertimeEntry(r: OvertimeEntryRow): OvertimeEntryRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    jobId: r.job_id,
    shiftId: r.shift_id,
    localDate: r.local_date,
    startMinuteOfDay: r.start_minute_of_day,
    endMinuteOfDay: r.end_minute_of_day,
    durationMin: r.duration_min,
    status: r.status,
    rateMode: r.rate_mode,
    multiplierBps: r.multiplier_bps,
    fixedHourlyRateMinor: r.fixed_hourly_rate_minor,
    fixedAmountMinor: r.fixed_amount_minor,
    isOverride: r.is_override === 1,
    appliesOnHoliday: r.applies_on_holiday === 1,
    note: r.note,
    createdAtUtc: r.created_at_utc,
    updatedAtUtc: r.updated_at_utc,
  };
}

function mapJob(r: JobRow): JobRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    titleEn: r.title_en,
    titleAr: r.title_ar,
    employerName: r.employer_name,
    workplaceName: r.workplace_name,
    contractType: r.contract_type,
    currencyCode: r.currency_code,
    timezone: r.timezone,
    colorHex: r.color_hex,
    iconGlyph: r.icon_glyph,
    defaultPayPeriodKind: r.default_pay_period_kind,
    cutoffDay: r.cutoff_day,
    note: r.note,
    archivedAtUtc: r.archived_at_utc,
    createdAtUtc: r.created_at_utc,
  };
}

function mapRate(r: RateRow): PayRateVersionSpec {
  const parsedPolicy = JSON.parse(r.overtime_policy_json) as Partial<OvertimeAndModifierPolicy>;
  return {
    id: r.id,
    versionNumber: r.version_number,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    wageMode: r.wage_mode,
    currencyCode: r.currency_code,
    baseRateMinor: r.base_rate_minor,
    monthlySalaryMinor: r.monthly_salary_minor,
    dailyStandardMin: r.daily_standard_min,
    weeklyStandardMin: r.weekly_standard_min,
    expectedWorkDaysPerPeriod: r.expected_work_days_per_period,
    prorateFixedSalary: r.prorate_fixed_salary === 1,
    monthlyRestDaysQuota: r.monthly_rest_days_quota ?? 4,
    monthlyAbsenceDivisorMode: r.monthly_absence_divisor_mode ?? 'EXPECTED_WORK_DAYS',
    monthlySalaryMode:
      r.monthly_salary_mode ?? (r.prorate_fixed_salary === 1 ? 'ATTENDANCE_MONTHLY' : 'FIXED_MONTHLY'),
    monthlyOvertimeEnabled: r.monthly_overtime_enabled === 1,
    otDivisorMode: r.ot_divisor_mode ?? 'INHERIT_ABSENCE',
    otDivisorCustomDays: r.ot_divisor_custom_days ?? null,
    otStandardDayMin: r.ot_standard_day_min ?? null,
    otRateMode: r.ot_rate_mode ?? 'MULTIPLIER',
    otFixedHourlyRateMinor: r.ot_fixed_hourly_rate_minor ?? null,
    otFixedTaskMinor: r.ot_fixed_task_minor ?? null,
    otRoundingMode: r.ot_rounding_mode ?? 'NEAREST',
    holidayWorkPolicy: r.holiday_work_policy ?? 'INCLUDED_NO_EXTRA',
    holidayWorkMultiplierBps: r.holiday_work_multiplier_bps ?? 10000,
    holidayFixedBonusMinor: r.holiday_fixed_bonus_minor ?? 0,
    restDayWorkPolicy: r.rest_day_work_policy ?? 'INCLUDED_NO_EXTRA',
    restDayWorkMultiplierBps: r.rest_day_work_multiplier_bps ?? 10000,
    restDayFixedBonusMinor: r.rest_day_fixed_bonus_minor ?? 0,
    holidayOtStacking: r.holiday_ot_stacking ?? 'STACK',
    autoShiftOtEnabled: r.auto_shift_ot_enabled === undefined ? true : r.auto_shift_ot_enabled === 1,
    policy: { ...DEFAULT_OVERTIME_POLICY, ...parsedPolicy },
    allowances: JSON.parse(r.allowances_json) as PayAllowanceRule[],
    deductions: JSON.parse(r.deductions_json) as PayDeductionRule[],
  };
}

function mapTemplate(r: TemplateRow): ShiftTemplateRecord {
  return {
    id: r.id,
    jobId: r.job_id,
    nameEn: r.name_en,
    nameAr: r.name_ar,
    abbreviation: r.abbreviation,
    colorHex: r.color_hex,
    iconGlyph: r.icon_glyph,
    startLocalMin: r.start_local_min,
    durationMin: r.duration_min,
    unpaidBreakMin: r.unpaid_break_min,
    paidBreakMin: r.paid_break_min,
    isOffDay: r.is_off_day === 1,
    defaultNote: r.default_note,
    archivedAtUtc: r.archived_at_utc,
  };
}

function mapShift(r: ShiftRow): ShiftRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    jobId: r.job_id,
    templateId: r.template_id,
    rotationPatternId: r.rotation_pattern_id,
    occurrenceKey: r.occurrence_key,
    localDate: r.local_date,
    timezone: r.timezone,
    plannedStartUtc: r.planned_start_utc,
    plannedEndUtc: r.planned_end_utc,
    plannedDurationMin: r.planned_duration_min,
    plannedUnpaidBreakMin: r.planned_unpaid_break_min,
    plannedPaidBreakMin: r.planned_paid_break_min,
    actualStartUtc: r.actual_start_utc,
    actualEndUtc: r.actual_end_utc,
    actualDurationMin: r.actual_duration_min,
    actualUnpaidBreakMin: r.actual_unpaid_break_min,
    actualPaidBreakMin: r.actual_paid_break_min,
    status: r.status,
    isException: r.is_exception === 1,
    overlapAcknowledged: r.overlap_acknowledged === 1,
    overlapReason: r.overlap_reason,
    isHoliday: r.is_holiday === 1,
    dayClassification: r.day_classification ?? (r.is_holiday === 1 ? 'HOLIDAY' : 'REGULAR'),
    compOffEarnedMin: r.comp_off_earned_min ?? 0,
    customColorHex: r.custom_color_hex,
    customLabel: r.custom_label,
    note: r.note,
  };
}

/**
 * Work Core Service (Phase 3 — W01..W10, W13, T23..T27, T30, T32).
 *
 * Guarantees:
 * - Multiple jobs/employers with independent timezones, currencies, and rate version histories.
 * - Completing or editing shifts NEVER posts a financial ledger entry (T32).
 * - Rotation regeneration preserves user exceptions and actual recorded hours (T26, T27).
 * - Break bounds & overlap validation and missing clock-out guard enforced before DB write (T24).
 */
export class WorkCoreService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async createJob(params: {
    readonly bookId: string;
    readonly titleEn: string;
    readonly titleAr?: string;
    readonly employerName: string;
    readonly workplaceName?: string | null;
    readonly contractType?: ContractType;
    readonly currencyCode?: string;
    readonly timezone?: string;
    readonly colorHex?: string;
    readonly iconGlyph?: string;
    readonly defaultPayPeriodKind?: PayPeriodKind;
    readonly cutoffDay?: number;
    readonly note?: string | null;
    readonly initialRate?: {
      readonly effectiveFrom: string;
      readonly wageMode: WageMode;
      readonly baseRateMinor: MinorUnits;
      readonly monthlySalaryMinor?: MinorUnits | null;
      readonly dailyStandardMin?: number;
      readonly weeklyStandardMin?: number;
      readonly expectedWorkDaysPerPeriod?: number;
      readonly prorateFixedSalary?: boolean;
      readonly monthlyRestDaysQuota?: number;
      readonly monthlyAbsenceDivisorMode?: MonthlyAbsenceDivisorMode;
      readonly monthlySalaryMode?: MonthlySalaryMode;
      readonly monthlyOvertimeEnabled?: boolean;
      readonly otDivisorMode?: OtDivisorMode;
      readonly otDivisorCustomDays?: number | null;
      readonly otStandardDayMin?: number | null;
      readonly otRateMode?: OtRateMode;
      readonly otFixedHourlyRateMinor?: MinorUnits | null;
      readonly otFixedTaskMinor?: MinorUnits | null;
      readonly otRoundingMode?: OtRoundingMode;
      readonly holidayWorkPolicy?: HolidayWorkPolicy;
      readonly holidayWorkMultiplierBps?: number;
      readonly holidayFixedBonusMinor?: MinorUnits;
      readonly restDayWorkPolicy?: HolidayWorkPolicy;
      readonly restDayWorkMultiplierBps?: number;
      readonly restDayFixedBonusMinor?: MinorUnits;
      readonly holidayOtStacking?: HolidayOtStacking;
      readonly autoShiftOtEnabled?: boolean;
      readonly policy?: Partial<OvertimeAndModifierPolicy>;
      readonly allowances?: readonly PayAllowanceRule[];
      readonly deductions?: readonly PayDeductionRule[];
      readonly note?: string | null;
    };
  }): Promise<{ readonly job: JobRecord; readonly initialRateVersion: PayRateVersionSpec | null }> {
    const titleEn = params.titleEn.trim();
    const titleAr = (params.titleAr ?? params.titleEn).trim();
    const employerName = params.employerName.trim();
    if (!titleEn || !employerName) {
      throw new DomainError('INVALID_INPUT', 'Job title and employer name are required');
    }

    const now = this.clock.nowIso();
    const jobId = this.ids.next('job');
    const currencyCode = params.currencyCode ?? 'EGP';
    const timezone = params.timezone ?? 'Africa/Cairo';
    const contractType = params.contractType ?? 'FULL_TIME';
    const colorHex = params.colorHex ?? '#6D28D9';
    const iconGlyph = params.iconGlyph ?? '◷';
    const defaultPayPeriodKind = params.defaultPayPeriodKind ?? 'MONTHLY';
    const cutoffDay = params.cutoffDay ?? 1;
    const monthlyRestQuota = Math.max(0, Math.min(15, params.initialRate?.monthlyRestDaysQuota ?? 4));

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO jobs (
          id, book_id, title_en, title_ar, employer_name, workplace_name, contract_type,
          currency_code, timezone, color_hex, icon_glyph, default_pay_period_kind, cutoff_day,
          note, created_at_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          jobId,
          params.bookId,
          titleEn,
          titleAr,
          employerName,
          params.workplaceName ?? null,
          contractType,
          currencyCode,
          timezone,
          colorHex,
          iconGlyph,
          defaultPayPeriodKind,
          cutoffDay,
          params.note ?? null,
          now,
          now,
        ],
      );

      // Seed default leave types for this job (Monthly rest paid, Annual paid, Sick paid, Unpaid absence)
      const defaultLeaves: {
        code: LeaveCode;
        en: string;
        ar: string;
        paid: number;
        bps: number;
        quotaMin: number;
      }[] = [
        {
          code: 'CUSTOM',
          en: 'Monthly Rest / Paid Off Day',
          ar: 'راحة / إجازة شهرية مدفوعة',
          paid: 1,
          bps: 10000,
          quotaMin: monthlyRestQuota * 12 * 480,
        },
        { code: 'ANNUAL', en: 'Annual Leave', ar: 'إجازة سنوية', paid: 1, bps: 10000, quotaMin: 21 * 480 },
        { code: 'SICK', en: 'Sick Leave', ar: 'إجازة مرضية', paid: 1, bps: 10000, quotaMin: 14 * 480 },
        { code: 'UNPAID', en: 'Unpaid Leave / Absence', ar: 'إجازة بدون أجر / غياب', paid: 0, bps: 0, quotaMin: 0 },
      ];
      for (const lv of defaultLeaves) {
        await tx.run(
          `INSERT INTO leave_types (id, job_id, code, name_en, name_ar, is_paid, pay_factor_bps, annual_quota_min, created_at_utc)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [this.ids.next('lvt'), jobId, lv.code, lv.en, lv.ar, lv.paid, lv.bps, lv.quotaMin, now],
        );
      }

      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, after_json, created_at_utc)
         VALUES (?, ?, 'job', ?, 'CREATE', ?, ?)`,
        [this.ids.next('aud'), params.bookId, jobId, JSON.stringify({ titleEn, employerName }), now],
      );
    });

    let initialRateVersion: PayRateVersionSpec | null = null;
    if (params.initialRate) {
      initialRateVersion = await this.createPayRateVersion({
        jobId,
        bookId: params.bookId,
        currencyCode,
        ...params.initialRate,
      });
    }

    const job = await this.getJobOrThrow(jobId);
    return { job, initialRateVersion };
  }

  async getJobOrThrow(jobId: string): Promise<JobRecord> {
    const row = await this.driver.get<JobRow>('SELECT * FROM jobs WHERE id = ?', [jobId]);
    if (!row) {
      throw new DomainError('JOB_NOT_FOUND', `Job "${jobId}" not found`);
    }
    return mapJob(row);
  }

  async listJobs(bookId: string, includeArchived = false): Promise<readonly JobRecord[]> {
    const rows = await this.driver.all<JobRow>(
      includeArchived
        ? 'SELECT * FROM jobs WHERE book_id = ? ORDER BY created_at_utc ASC'
        : 'SELECT * FROM jobs WHERE book_id = ? AND archived_at_utc IS NULL ORDER BY created_at_utc ASC',
      [bookId],
    );
    return rows.map(mapJob);
  }

  async updateJob(
    jobId: string,
    patch: {
      readonly titleEn?: string;
      readonly titleAr?: string;
      readonly employerName?: string;
      readonly workplaceName?: string | null;
      readonly colorHex?: string;
      readonly cutoffDay?: number;
      readonly note?: string | null;
    },
  ): Promise<JobRecord> {
    const existing = await this.getJobOrThrow(jobId);
    const nextEn = patch.titleEn !== undefined ? patch.titleEn.trim() : existing.titleEn;
    const nextAr = patch.titleAr !== undefined ? patch.titleAr.trim() : existing.titleAr;
    if (!nextEn && !nextAr) {
      throw new DomainError('INVALID_INPUT', 'Job title cannot be empty');
    }
    const finalEn = nextEn || nextAr;
    const finalAr = nextAr || nextEn;
    const nextEmployer =
      patch.employerName !== undefined ? patch.employerName.trim() || finalEn : existing.employerName;
    const nextWorkplace =
      patch.workplaceName !== undefined ? patch.workplaceName : existing.workplaceName;
    const nextColor = patch.colorHex ?? existing.colorHex;
    const nextCutoff = patch.cutoffDay ?? existing.cutoffDay;
    const nextNote = patch.note !== undefined ? patch.note : existing.note;
    const now = this.clock.nowIso();

    await this.driver.run(
      `UPDATE jobs
       SET title_en = ?, title_ar = ?, employer_name = ?, workplace_name = ?,
           color_hex = ?, cutoff_day = ?, note = ?, updated_at_utc = ?
       WHERE id = ?`,
      [finalEn, finalAr, nextEmployer, nextWorkplace, nextColor, nextCutoff, nextNote, now, jobId],
    );
    return this.getJobOrThrow(jobId);
  }

  async archiveJob(jobId: string): Promise<void> {
    const job = await this.getJobOrThrow(jobId);
    const now = this.clock.nowIso();
    await this.driver.run('UPDATE jobs SET archived_at_utc = ?, updated_at_utc = ? WHERE id = ?', [
      now,
      now,
      job.id,
    ]);
  }

  async unarchiveJob(jobId: string): Promise<void> {
    const job = await this.getJobOrThrow(jobId);
    const now = this.clock.nowIso();
    await this.driver.run('UPDATE jobs SET archived_at_utc = NULL, updated_at_utc = ? WHERE id = ?', [
      now,
      job.id,
    ]);
  }

  /**
   * Adds an effective-dated pay rate version (W13, T30).
   * Automatically closes `effective_to` on the immediately preceding open version to
   * `effectiveFrom - 1 day` WITHOUT mutating prior historical amounts, and refuses
   * retroactive effective dates that would alter an already FINALIZED pay period.
   */
  async createPayRateVersion(params: {
    readonly jobId: string;
    readonly bookId?: string;
    readonly effectiveFrom: string;
    readonly effectiveTo?: string | null;
    readonly wageMode: WageMode;
    readonly currencyCode?: string;
    readonly baseRateMinor: MinorUnits;
    readonly monthlySalaryMinor?: MinorUnits | null;
    readonly dailyStandardMin?: number;
    readonly weeklyStandardMin?: number;
    readonly expectedWorkDaysPerPeriod?: number;
    readonly prorateFixedSalary?: boolean;
    readonly monthlyRestDaysQuota?: number;
    readonly monthlyAbsenceDivisorMode?: MonthlyAbsenceDivisorMode;
    readonly monthlySalaryMode?: MonthlySalaryMode;
    readonly monthlyOvertimeEnabled?: boolean;
    readonly otDivisorMode?: OtDivisorMode;
    readonly otDivisorCustomDays?: number | null;
    readonly otStandardDayMin?: number | null;
    readonly otRateMode?: OtRateMode;
    readonly otFixedHourlyRateMinor?: MinorUnits | null;
    readonly otFixedTaskMinor?: MinorUnits | null;
    readonly otRoundingMode?: OtRoundingMode;
    readonly holidayWorkPolicy?: HolidayWorkPolicy;
    readonly holidayWorkMultiplierBps?: number;
    readonly holidayFixedBonusMinor?: MinorUnits;
    readonly restDayWorkPolicy?: HolidayWorkPolicy;
    readonly restDayWorkMultiplierBps?: number;
    readonly restDayFixedBonusMinor?: MinorUnits;
    readonly holidayOtStacking?: HolidayOtStacking;
    readonly autoShiftOtEnabled?: boolean;
    readonly policy?: Partial<OvertimeAndModifierPolicy>;
    readonly allowances?: readonly PayAllowanceRule[];
    readonly deductions?: readonly PayDeductionRule[];
    readonly note?: string | null;
  }): Promise<PayRateVersionSpec> {
    parseLocalDate(params.effectiveFrom);
    if (params.effectiveTo) parseLocalDate(params.effectiveTo);
    assertNonNegativeMinor(params.baseRateMinor, 'baseRateMinor');
    if (params.wageMode === 'MONTHLY' || params.wageMode === 'MIXED') {
      // C05: never fall back to baseRateMinor (an hourly rate) as the salary.
      requireMonthlySalaryMinor({
        wageMode: params.wageMode,
        monthlySalaryMinor: params.monthlySalaryMinor ?? null,
      } as PayRateVersionSpec);
    }
    if (params.monthlySalaryMinor !== undefined && params.monthlySalaryMinor !== null) {
      assertNonNegativeMinor(params.monthlySalaryMinor, 'monthlySalaryMinor');
    }
    if (params.otFixedHourlyRateMinor !== undefined && params.otFixedHourlyRateMinor !== null) {
      assertNonNegativeMinor(params.otFixedHourlyRateMinor, 'otFixedHourlyRateMinor');
    }
    if (params.otFixedTaskMinor !== undefined && params.otFixedTaskMinor !== null) {
      assertNonNegativeMinor(params.otFixedTaskMinor, 'otFixedTaskMinor');
    }
    if (params.holidayFixedBonusMinor !== undefined) {
      assertNonNegativeMinor(params.holidayFixedBonusMinor, 'holidayFixedBonusMinor');
    }
    if (params.restDayFixedBonusMinor !== undefined) {
      assertNonNegativeMinor(params.restDayFixedBonusMinor, 'restDayFixedBonusMinor');
    }
    const monthlyRestDaysQuota = Math.max(0, Math.min(15, Math.floor(params.monthlyRestDaysQuota ?? 4)));
    const monthlyAbsenceDivisorMode: MonthlyAbsenceDivisorMode =
      params.monthlyAbsenceDivisorMode ?? 'EXPECTED_WORK_DAYS';
    const monthlySalaryMode: MonthlySalaryMode =
      params.monthlySalaryMode ?? (params.prorateFixedSalary ? 'ATTENDANCE_MONTHLY' : 'FIXED_MONTHLY');
    const prorateFixed = params.prorateFixedSalary || monthlySalaryMode === 'ATTENDANCE_MONTHLY';
    const monthlyOvertimeEnabled = params.monthlyOvertimeEnabled ? 1 : 0;
    const otDivisorMode: OtDivisorMode = params.otDivisorMode ?? 'INHERIT_ABSENCE';
    const otDivisorCustomDays =
      otDivisorMode === 'CUSTOM_DAYS'
        ? Math.max(1, Math.min(366, Math.floor(params.otDivisorCustomDays ?? 30)))
        : (params.otDivisorCustomDays ?? null);
    const otStandardDayMin =
      params.otStandardDayMin !== undefined && params.otStandardDayMin !== null
        ? Math.max(1, Math.min(1440, Math.floor(params.otStandardDayMin)))
        : null;
    const otRateMode: OtRateMode = params.otRateMode ?? 'MULTIPLIER';
    const otFixedHourlyRateMinor = params.otFixedHourlyRateMinor ?? null;
    const otFixedTaskMinor = params.otFixedTaskMinor ?? null;
    const otRoundingMode: OtRoundingMode = params.otRoundingMode ?? 'NEAREST';
    const holidayWorkPolicy: HolidayWorkPolicy = params.holidayWorkPolicy ?? 'INCLUDED_NO_EXTRA';
    const holidayWorkMultiplierBps = Math.max(0, Math.min(100000, Math.round(params.holidayWorkMultiplierBps ?? 10000)));
    const holidayFixedBonusMinor = params.holidayFixedBonusMinor ?? 0;
    const restDayWorkPolicy: HolidayWorkPolicy = params.restDayWorkPolicy ?? 'INCLUDED_NO_EXTRA';
    const restDayWorkMultiplierBps = Math.max(0, Math.min(100000, Math.round(params.restDayWorkMultiplierBps ?? 10000)));
    const restDayFixedBonusMinor = params.restDayFixedBonusMinor ?? 0;
    const holidayOtStacking: HolidayOtStacking = params.holidayOtStacking ?? 'STACK';
    const autoShiftOtEnabled = params.autoShiftOtEnabled === false ? 0 : 1;

    const job = await this.getJobOrThrow(params.jobId);
    if (params.bookId && job.bookId !== params.bookId) {
      throw new DomainError('CROSS_BOOK_MISMATCH', 'Pay rate job does not belong to the specified book');
    }
    const now = this.clock.nowIso();
    const rateId = this.ids.next('prv');
    const policy: OvertimeAndModifierPolicy = {
      ...DEFAULT_OVERTIME_POLICY,
      ...(params.policy ?? {}),
    };

    const cols = await this.driver.all<{ name: string }>('PRAGMA table_info(pay_rate_versions)');
    const hasV6MonthlyCols = cols.some((c) => c.name === 'monthly_rest_days_quota');
    const hasV8Cols = cols.some((c) => c.name === 'monthly_salary_mode');

    await this.driver.transaction(async (tx) => {
      // Guard T30: refuse adding a rate version whose effectiveFrom falls inside a FINALIZED period
      const finalizedConflict = await tx.get<{ id: string; start_date: string; end_date: string }>(
        `SELECT id, start_date, end_date FROM pay_periods
         WHERE job_id = ? AND status = 'FINALIZED' AND end_date >= ?`,
        [job.id, params.effectiveFrom],
      );
      if (finalizedConflict) {
        throw new DomainError(
          'PAY_PERIOD_LOCKED',
          `Cannot apply new pay rate from ${params.effectiveFrom}: finalized pay period ${finalizedConflict.start_date}..${finalizedConflict.end_date} is immutable`,
        );
      }

      const existing = await tx.all<RateRow>(
        'SELECT * FROM pay_rate_versions WHERE job_id = ? ORDER BY version_number DESC',
        [job.id],
      );
      const nextVersion = existing.length > 0 ? existing[0]!.version_number + 1 : 1;

      if (existing.length > 0) {
        const latest = existing[0]!;
        if (params.effectiveFrom <= latest.effective_from) {
          throw new DomainError(
            'PAY_RATE_OVERLAP',
            `New rate effectiveFrom (${params.effectiveFrom}) must be strictly after latest version effectiveFrom (${latest.effective_from})`,
          );
        }
        // Close prior open-ended version cleanly at effectiveFrom - 1 day
        if (latest.effective_to === null || latest.effective_to >= params.effectiveFrom) {
          const closedTo = addDaysToLocalDate(params.effectiveFrom, -1);
          await tx.run('UPDATE pay_rate_versions SET effective_to = ? WHERE id = ?', [
            closedTo,
            latest.id,
          ]);
        }
      }

      if (hasV8Cols) {
        await tx.run(
          `INSERT INTO pay_rate_versions (
            id, job_id, version_number, effective_from, effective_to, wage_mode, currency_code,
            base_rate_minor, monthly_salary_minor, daily_standard_min, weekly_standard_min,
            expected_work_days_per_period, prorate_fixed_salary,
            monthly_rest_days_quota, monthly_absence_divisor_mode,
            monthly_salary_mode, monthly_overtime_enabled, ot_divisor_mode, ot_divisor_custom_days,
            ot_standard_day_min, ot_rate_mode, ot_fixed_hourly_rate_minor, ot_fixed_task_minor,
            ot_rounding_mode, holiday_work_policy, holiday_work_multiplier_bps, holiday_fixed_bonus_minor,
            rest_day_work_policy, rest_day_work_multiplier_bps, rest_day_fixed_bonus_minor,
            holiday_ot_stacking, auto_shift_ot_enabled,
            overtime_policy_json, allowances_json, deductions_json, note, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            rateId,
            job.id,
            nextVersion,
            params.effectiveFrom,
            params.effectiveTo ?? null,
            params.wageMode,
            params.currencyCode ?? job.currencyCode,
            params.baseRateMinor,
            params.monthlySalaryMinor ?? null,
            params.dailyStandardMin ?? 480,
            params.weeklyStandardMin ?? 2400,
            params.expectedWorkDaysPerPeriod ?? 22,
            prorateFixed ? 1 : 0,
            monthlyRestDaysQuota,
            monthlyAbsenceDivisorMode,
            monthlySalaryMode,
            monthlyOvertimeEnabled,
            otDivisorMode,
            otDivisorCustomDays,
            otStandardDayMin,
            otRateMode,
            otFixedHourlyRateMinor,
            otFixedTaskMinor,
            otRoundingMode,
            holidayWorkPolicy,
            holidayWorkMultiplierBps,
            holidayFixedBonusMinor,
            restDayWorkPolicy,
            restDayWorkMultiplierBps,
            restDayFixedBonusMinor,
            holidayOtStacking,
            autoShiftOtEnabled,
            JSON.stringify(policy),
            JSON.stringify(params.allowances ?? []),
            JSON.stringify(params.deductions ?? []),
            params.note ?? null,
            now,
          ],
        );
      } else if (hasV6MonthlyCols) {
        await tx.run(
          `INSERT INTO pay_rate_versions (
            id, job_id, version_number, effective_from, effective_to, wage_mode, currency_code,
            base_rate_minor, monthly_salary_minor, daily_standard_min, weekly_standard_min,
            expected_work_days_per_period, prorate_fixed_salary,
            monthly_rest_days_quota, monthly_absence_divisor_mode,
            overtime_policy_json, allowances_json, deductions_json, note, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            rateId,
            job.id,
            nextVersion,
            params.effectiveFrom,
            params.effectiveTo ?? null,
            params.wageMode,
            params.currencyCode ?? job.currencyCode,
            params.baseRateMinor,
            params.monthlySalaryMinor ?? null,
            params.dailyStandardMin ?? 480,
            params.weeklyStandardMin ?? 2400,
            params.expectedWorkDaysPerPeriod ?? 22,
            prorateFixed ? 1 : 0,
            monthlyRestDaysQuota,
            monthlyAbsenceDivisorMode,
            JSON.stringify(policy),
            JSON.stringify(params.allowances ?? []),
            JSON.stringify(params.deductions ?? []),
            params.note ?? null,
            now,
          ],
        );
      } else {
        await tx.run(
          `INSERT INTO pay_rate_versions (
            id, job_id, version_number, effective_from, effective_to, wage_mode, currency_code,
            base_rate_minor, monthly_salary_minor, daily_standard_min, weekly_standard_min,
            expected_work_days_per_period, prorate_fixed_salary, overtime_policy_json,
            allowances_json, deductions_json, note, created_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            rateId,
            job.id,
            nextVersion,
            params.effectiveFrom,
            params.effectiveTo ?? null,
            params.wageMode,
            params.currencyCode ?? job.currencyCode,
            params.baseRateMinor,
            params.monthlySalaryMinor ?? null,
            params.dailyStandardMin ?? 480,
            params.weeklyStandardMin ?? 2400,
            params.expectedWorkDaysPerPeriod ?? 22,
            prorateFixed ? 1 : 0,
            JSON.stringify(policy),
            JSON.stringify(params.allowances ?? []),
            JSON.stringify(params.deductions ?? []),
            params.note ?? null,
            now,
          ],
        );
      }

      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, after_json, created_at_utc)
         VALUES (?, ?, 'pay_rate_version', ?, 'CREATE', ?, ?)`,
        [
          this.ids.next('aud'),
          params.bookId ?? job.bookId,
          rateId,
          JSON.stringify({
            jobId: job.id,
            versionNumber: nextVersion,
            effectiveFrom: params.effectiveFrom,
            wageMode: params.wageMode,
            baseRateMinor: params.baseRateMinor,
            monthlyRestDaysQuota,
            monthlyAbsenceDivisorMode,
          }),
          now,
        ],
      );
    });

    const row = await this.driver.get<RateRow>('SELECT * FROM pay_rate_versions WHERE id = ?', [
      rateId,
    ]);
    return mapRate(row!);
  }

  async listPayRateVersions(jobId: string): Promise<readonly PayRateVersionSpec[]> {
    const rows = await this.driver.all<RateRow>(
      'SELECT * FROM pay_rate_versions WHERE job_id = ? ORDER BY version_number ASC',
      [jobId],
    );
    return rows.map(mapRate);
  }

  async createShiftTemplate(params: {
    readonly jobId: string;
    readonly nameEn: string;
    readonly nameAr?: string;
    readonly abbreviation: string;
    readonly colorHex?: string;
    readonly iconGlyph?: string;
    readonly startLocalMin: number;
    readonly durationMin: number;
    readonly unpaidBreakMin?: number;
    readonly paidBreakMin?: number;
    readonly isOffDay?: boolean;
    readonly defaultNote?: string | null;
  }): Promise<ShiftTemplateRecord> {
    const job = await this.getJobOrThrow(params.jobId);
    if (job.archivedAtUtc) {
      throw new DomainError('JOB_ARCHIVED', `Job "${job.titleEn}" is archived`);
    }
    const nameEn = params.nameEn.trim();
    const nameAr = (params.nameAr ?? params.nameEn).trim();
    const abbr = params.abbreviation.trim().slice(0, 4);
    if (!nameEn || !abbr) {
      throw new DomainError('INVALID_INPUT', 'Template name and abbreviation are required');
    }
    if (params.durationMin <= 0 || params.durationMin > 1440) {
      throw new DomainError('SHIFT_INVALID_TIME_RANGE', 'Template duration must be in 1..1440 min');
    }
    const unpaidBreakMin = params.unpaidBreakMin ?? 0;
    const paidBreakMin = params.paidBreakMin ?? 0;
    if (
      unpaidBreakMin < 0 ||
      paidBreakMin < 0 ||
      unpaidBreakMin + paidBreakMin >= params.durationMin
    ) {
      throw new DomainError(
        'SHIFT_BREAK_OUT_OF_RANGE',
        'Break duration cannot equal or exceed shift duration',
      );
    }

    const id = this.ids.next('stpl');
    const now = this.clock.nowIso();
    await this.driver.run(
      `INSERT INTO shift_templates (
        id, job_id, name_en, name_ar, abbreviation, color_hex, icon_glyph,
        start_local_min, duration_min, unpaid_break_min, paid_break_min, is_off_day,
        default_note, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        job.id,
        nameEn,
        nameAr,
        abbr,
        params.colorHex ?? job.colorHex,
        params.iconGlyph ?? '☀',
        params.startLocalMin,
        params.durationMin,
        unpaidBreakMin,
        paidBreakMin,
        params.isOffDay ? 1 : 0,
        params.defaultNote ?? null,
        now,
      ],
    );
    const row = await this.driver.get<TemplateRow>('SELECT * FROM shift_templates WHERE id = ?', [id]);
    return mapTemplate(row!);
  }

  async listShiftTemplates(
    jobId: string,
    includeArchived = false,
  ): Promise<readonly ShiftTemplateRecord[]> {
    const rows = await this.driver.all<TemplateRow>(
      includeArchived
        ? 'SELECT * FROM shift_templates WHERE job_id = ? ORDER BY created_at_utc ASC'
        : 'SELECT * FROM shift_templates WHERE job_id = ? AND archived_at_utc IS NULL ORDER BY created_at_utc ASC',
      [jobId],
    );
    return rows.map(mapTemplate);
  }

  /**
   * Edits a shift template's definition for FUTURE shifts only — strictly NEVER mutates
   * already-created historical shifts (Section 3.4 / R05).
   */
  async updateShiftTemplate(
    templateId: string,
    patch: {
      readonly nameEn?: string;
      readonly nameAr?: string;
      readonly abbreviation?: string;
      readonly colorHex?: string;
      readonly startLocalMin?: number;
      readonly durationMin?: number;
      readonly unpaidBreakMin?: number;
      readonly paidBreakMin?: number;
      readonly isOffDay?: boolean;
      readonly defaultNote?: string | null;
    },
  ): Promise<ShiftTemplateRecord> {
    const existing = await this.driver.get<TemplateRow>(
      'SELECT * FROM shift_templates WHERE id = ?',
      [templateId],
    );
    if (!existing) {
      throw new DomainError('SHIFT_TEMPLATE_NOT_FOUND', `Shift template "${templateId}" not found`);
    }
    const nextEn = patch.nameEn !== undefined ? patch.nameEn.trim() : existing.name_en;
    const nextAr = patch.nameAr !== undefined ? patch.nameAr.trim() : existing.name_ar;
    if (!nextEn && !nextAr) {
      throw new DomainError('INVALID_INPUT', 'Shift template name cannot be empty');
    }
    const finalEn = nextEn || nextAr;
    const finalAr = nextAr || nextEn;
    const nextAbbr =
      patch.abbreviation !== undefined
        ? patch.abbreviation.trim().slice(0, 8) || existing.abbreviation
        : existing.abbreviation;
    const nextStart = patch.startLocalMin ?? existing.start_local_min;
    const nextDur = patch.durationMin ?? existing.duration_min;
    const nextUnpaid = patch.unpaidBreakMin ?? existing.unpaid_break_min;
    const nextPaid = patch.paidBreakMin ?? existing.paid_break_min;
    if (nextStart < 0 || nextStart >= 1440) {
      throw new DomainError('SHIFT_INVALID_TIME_RANGE', `startLocalMin out of range: ${nextStart}`);
    }
    if (nextDur <= 0 || nextDur > 1440) {
      throw new DomainError('SHIFT_INVALID_TIME_RANGE', `durationMin out of range: ${nextDur}`);
    }
    if (nextUnpaid < 0 || nextPaid < 0 || nextUnpaid + nextPaid >= nextDur) {
      throw new DomainError('SHIFT_BREAK_OUT_OF_RANGE', 'Breaks cannot equal or exceed shift duration');
    }

    await this.driver.run(
      `UPDATE shift_templates
       SET name_en = ?, name_ar = ?, abbreviation = ?, color_hex = ?,
           start_local_min = ?, duration_min = ?, unpaid_break_min = ?, paid_break_min = ?,
           is_off_day = ?, default_note = ?
       WHERE id = ?`,
      [
        finalEn,
        finalAr,
        nextAbbr,
        patch.colorHex ?? existing.color_hex,
        nextStart,
        nextDur,
        nextUnpaid,
        nextPaid,
        patch.isOffDay !== undefined ? (patch.isOffDay ? 1 : 0) : existing.is_off_day,
        patch.defaultNote !== undefined ? patch.defaultNote : existing.default_note,
        templateId,
      ],
    );
    const updated = await this.driver.get<TemplateRow>(
      'SELECT * FROM shift_templates WHERE id = ?',
      [templateId],
    );
    return mapTemplate(updated!);
  }

  async archiveShiftTemplate(templateId: string): Promise<void> {
    const existing = await this.driver.get<{ id: string }>(
      'SELECT id FROM shift_templates WHERE id = ?',
      [templateId],
    );
    if (!existing) {
      throw new DomainError('SHIFT_TEMPLATE_NOT_FOUND', `Shift template "${templateId}" not found`);
    }
    await this.driver.run('UPDATE shift_templates SET archived_at_utc = ? WHERE id = ?', [
      this.clock.nowIso(),
      templateId,
    ]);
  }

  async unarchiveShiftTemplate(templateId: string): Promise<void> {
    const existing = await this.driver.get<{ id: string }>(
      'SELECT id FROM shift_templates WHERE id = ?',
      [templateId],
    );
    if (!existing) {
      throw new DomainError('SHIFT_TEMPLATE_NOT_FOUND', `Shift template "${templateId}" not found`);
    }
    await this.driver.run('UPDATE shift_templates SET archived_at_utc = NULL WHERE id = ?', [
      templateId,
    ]);
  }

  /**
   * Creates a shift (supports overnight crossing midnight, DST disambiguation, breaks,
   * and explicit overlap acknowledgement across jobs). NEVER touches financial ledger (T32).
   */
  async createShift(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly localDate: string;
    readonly startLocalMin?: number;
    readonly endLocalMin?: number;
    readonly templateId?: string | null;
    readonly plannedStartUtc?: string;
    readonly plannedEndUtc?: string;
    readonly plannedUnpaidBreakMin?: number;
    readonly plannedPaidBreakMin?: number;
    readonly breaks?: readonly ShiftBreakInterval[];
    readonly status?: Exclude<ShiftStatus, 'COMPLETED'>;
    readonly isException?: boolean;
    readonly isHoliday?: boolean;
    readonly dayClassification?: ShiftDayClassification;
    readonly allowOverlap?: boolean;
    readonly overlapReason?: string | null;
    readonly startDisambiguation?: DstDisambiguation;
    readonly endDisambiguation?: DstDisambiguation;
    readonly customColorHex?: string | null;
    readonly customLabel?: string | null;
    readonly note?: string | null;
    readonly rotationPatternId?: string | null;
    readonly occurrenceKey?: string | null;
  }): Promise<ShiftRecord> {
    parseLocalDate(params.localDate);
    const job = await this.getJobOrThrow(params.jobId);
    if (job.bookId !== params.bookId) {
      throw new DomainError('CROSS_BOOK_MISMATCH', 'Shift job does not belong to the specified book');
    }
    if (job.archivedAtUtc) {
      throw new DomainError('JOB_ARCHIVED', `Job "${job.titleEn}" is archived`);
    }

    let template: ShiftTemplateRecord | null = null;
    if (params.templateId) {
      const tRow = await this.driver.get<TemplateRow>(
        'SELECT * FROM shift_templates WHERE id = ? AND job_id = ?',
        [params.templateId, job.id],
      );
      if (!tRow) {
        throw new DomainError('SHIFT_TEMPLATE_NOT_FOUND', `Shift template "${params.templateId}" not found`);
      }
      template = mapTemplate(tRow);
    }

    let plannedStartUtc: string;
    let plannedEndUtc: string;
    let plannedDurationMin: number;

    if (params.plannedStartUtc && params.plannedEndUtc) {
      plannedStartUtc = params.plannedStartUtc;
      plannedEndUtc = params.plannedEndUtc;
      plannedDurationMin = computeShiftDurationMinutes(plannedStartUtc, plannedEndUtc);
    } else {
      const startMin = params.startLocalMin ?? template?.startLocalMin;
      let endMin = params.endLocalMin;
      if (startMin === undefined) {
        throw new DomainError('INVALID_INPUT', 'Either plannedStartUtc/EndUtc, startLocalMin, or templateId is required');
      }
      if (endMin === undefined && template) {
        endMin = (startMin + template.durationMin) % 1440;
      }
      if (endMin === undefined) {
        throw new DomainError('INVALID_INPUT', 'Shift endLocalMin or templateId is required');
      }
      const resolved = resolveShiftInstants({
        localDate: params.localDate,
        startLocalMin: startMin,
        endLocalMin: endMin,
        timeZone: job.timezone,
        startDisambiguation: params.startDisambiguation,
        endDisambiguation: params.endDisambiguation,
      });
      plannedStartUtc = resolved.startUtc;
      plannedEndUtc = resolved.endUtc;
      plannedDurationMin = resolved.durationMin;
    }

    let unpaidBreakMin = params.plannedUnpaidBreakMin ?? template?.unpaidBreakMin ?? 0;
    let paidBreakMin = params.plannedPaidBreakMin ?? template?.paidBreakMin ?? 0;

    if (params.breaks && params.breaks.length > 0) {
      const validated = validateShiftBreaks(plannedStartUtc, plannedEndUtc, params.breaks);
      unpaidBreakMin = validated.unpaidBreakMin;
      paidBreakMin = validated.paidBreakMin;
    } else {
      if (
        unpaidBreakMin < 0 ||
        paidBreakMin < 0 ||
        unpaidBreakMin + paidBreakMin >= plannedDurationMin
      ) {
        throw new DomainError(
          'SHIFT_BREAK_OUT_OF_RANGE',
          'Break duration cannot equal or exceed shift duration',
        );
      }
      computePaidMinutes(plannedDurationMin, unpaidBreakMin);
    }

    // Check overlap against non-cancelled shifts on neighboring dates (±1 day for overnight)
    const prevDate = addDaysToLocalDate(params.localDate, -1);
    const nextDate = addDaysToLocalDate(params.localDate, 1);
    const nearbyRows = await this.driver.all<ShiftRow>(
      `SELECT * FROM shifts
       WHERE book_id = ? AND local_date >= ? AND local_date <= ? AND status NOT IN ('CANCELLED', 'MISSED')`,
      [params.bookId, prevDate, nextDate],
    );
    const overlaps = detectShiftOverlaps(
      { startUtc: plannedStartUtc, endUtc: plannedEndUtc },
      nearbyRows.map((r) => ({
        id: r.id,
        jobId: r.job_id,
        startUtc: r.actual_start_utc ?? r.planned_start_utc,
        endUtc: r.actual_end_utc ?? r.planned_end_utc,
      })),
    );
    if (overlaps.length > 0 && !params.allowOverlap) {
      throw new DomainError(
        'SHIFT_OVERLAP_UNACKNOWLEDGED',
        `Shift overlaps with ${overlaps.length} existing shift(s); pass allowOverlap=true with a reason to acknowledge`,
      );
    }

    const id = this.ids.next('shf');
    const now = this.clock.nowIso();
    const resolvedDayClass: ShiftDayClassification =
      params.dayClassification ?? (params.isHoliday ? 'HOLIDAY' : 'REGULAR');
    const resolvedIsHoliday = params.isHoliday || resolvedDayClass === 'HOLIDAY' ? 1 : 0;
    const shiftCols = await this.driver.all<{ name: string }>('PRAGMA table_info(shifts)');
    const hasDayClassCol = shiftCols.some((c) => c.name === 'day_classification');

    await this.driver.transaction(async (tx) => {
      if (hasDayClassCol) {
        await tx.run(
          `INSERT INTO shifts (
            id, book_id, job_id, template_id, rotation_pattern_id, occurrence_key,
            local_date, timezone, planned_start_utc, planned_end_utc, planned_duration_min,
            planned_unpaid_break_min, planned_paid_break_min, status, is_exception,
            overlap_acknowledged, overlap_reason, is_holiday, day_classification, custom_color_hex, custom_label,
            note, created_at_utc, updated_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            params.bookId,
            job.id,
            template?.id ?? null,
            params.rotationPatternId ?? null,
            params.occurrenceKey ?? null,
            params.localDate,
            job.timezone,
            plannedStartUtc,
            plannedEndUtc,
            plannedDurationMin,
            unpaidBreakMin,
            paidBreakMin,
            params.status ?? 'PLANNED',
            params.isException ? 1 : 0,
            overlaps.length > 0 && params.allowOverlap ? 1 : 0,
            params.overlapReason ?? null,
            resolvedIsHoliday,
            resolvedDayClass,
            params.customColorHex ?? template?.colorHex ?? job.colorHex,
            params.customLabel ?? template?.abbreviation ?? null,
            params.note ?? template?.defaultNote ?? null,
            now,
            now,
          ],
        );
      } else {
        await tx.run(
          `INSERT INTO shifts (
            id, book_id, job_id, template_id, rotation_pattern_id, occurrence_key,
            local_date, timezone, planned_start_utc, planned_end_utc, planned_duration_min,
            planned_unpaid_break_min, planned_paid_break_min, status, is_exception,
            overlap_acknowledged, overlap_reason, is_holiday, custom_color_hex, custom_label,
            note, created_at_utc, updated_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            params.bookId,
            job.id,
            template?.id ?? null,
            params.rotationPatternId ?? null,
            params.occurrenceKey ?? null,
            params.localDate,
            job.timezone,
            plannedStartUtc,
            plannedEndUtc,
            plannedDurationMin,
            unpaidBreakMin,
            paidBreakMin,
            params.status ?? 'PLANNED',
            params.isException ? 1 : 0,
            overlaps.length > 0 && params.allowOverlap ? 1 : 0,
            params.overlapReason ?? null,
            resolvedIsHoliday,
            params.customColorHex ?? template?.colorHex ?? job.colorHex,
            params.customLabel ?? template?.abbreviation ?? null,
            params.note ?? template?.defaultNote ?? null,
            now,
            now,
          ],
        );
      }

      if (params.breaks && params.breaks.length > 0) {
        for (const br of params.breaks) {
          const bDur = computeShiftDurationMinutes(br.startUtc, br.endUtc);
          await tx.run(
            `INSERT INTO shift_breaks (id, shift_id, kind, start_utc, end_utc, duration_min, is_paid, created_at_utc)
             VALUES (?, ?, 'PLANNED', ?, ?, ?, ?, ?)`,
            [this.ids.next('sbr'), id, br.startUtc, br.endUtc, bDur, br.isPaid ? 1 : 0, now],
          );
        }
      }
    });

    return this.getShiftOrThrow(id);
  }

  async getShiftOrThrow(shiftId: string): Promise<ShiftRecord> {
    const row = await this.driver.get<ShiftRow>('SELECT * FROM shifts WHERE id = ?', [shiftId]);
    if (!row) {
      throw new DomainError('SHIFT_NOT_FOUND', `Shift "${shiftId}" not found`);
    }
    return mapShift(row);
  }

  /** Clock-in sets `actual_start_utc` and marks shift `IN_PROGRESS` (NOT completed — T24!). */
  async clockInShift(shiftId: string, actualStartUtc?: string): Promise<ShiftRecord> {
    const sh = await this.getShiftOrThrow(shiftId);
    const now = this.clock.nowIso();
    const startUtc = actualStartUtc ?? now;
    if (!Number.isFinite(Date.parse(startUtc))) {
      throw new DomainError('SHIFT_INVALID_TIME_RANGE', 'Invalid clock-in timestamp');
    }
    await this.driver.run(
      `UPDATE shifts SET actual_start_utc = ?, status = 'IN_PROGRESS', is_exception = 1, updated_at_utc = ? WHERE id = ?`,
      [startUtc, now, sh.id],
    );
    return this.getShiftOrThrow(sh.id);
  }

  /**
   * Completes a shift with verified actual start/end and breaks (T23, T24, T32).
   * - Refuses completion if `actualEndUtc` is missing (T24).
   * - Validates non-overlapping breaks inside shift bounds (T24).
   * - Marks `is_exception = 1` so future rotation regenerations NEVER overwrite actuals (T26).
   * - NEVER creates a cash ledger entry (T32: affects Earned view only!).
   */
  async completeShift(params: {
    readonly shiftId: string;
    readonly actualStartUtc?: string | null;
    readonly actualEndUtc?: string | null;
    readonly actualUnpaidBreakMin?: number;
    readonly actualPaidBreakMin?: number;
    readonly actualBreaks?: readonly ShiftBreakInterval[];
    readonly note?: string | null;
  }): Promise<ShiftRecord> {
    const sh = await this.getShiftOrThrow(params.shiftId);
    const startUtc = params.actualStartUtc ?? sh.actualStartUtc ?? sh.plannedStartUtc;
    const endUtc = params.actualEndUtc ?? sh.actualEndUtc;

    if (!startUtc || !endUtc) {
      throw new DomainError(
        'SHIFT_ACTUAL_INCOMPLETE',
        'Cannot mark shift COMPLETED without both actualStartUtc and actualEndUtc (T24)',
      );
    }

    const actualDurationMin = computeShiftDurationMinutes(startUtc, endUtc);
    let unpaidBreakMin = params.actualUnpaidBreakMin ?? sh.plannedUnpaidBreakMin;
    let paidBreakMin = params.actualPaidBreakMin ?? sh.plannedPaidBreakMin;

    if (params.actualBreaks && params.actualBreaks.length > 0) {
      const validated = validateShiftBreaks(startUtc, endUtc, params.actualBreaks);
      unpaidBreakMin = validated.unpaidBreakMin;
      paidBreakMin = validated.paidBreakMin;
    } else {
      if (
        unpaidBreakMin < 0 ||
        paidBreakMin < 0 ||
        unpaidBreakMin + paidBreakMin >= actualDurationMin
      ) {
        throw new DomainError(
          'SHIFT_BREAK_OUT_OF_RANGE',
          'Break duration cannot equal or exceed shift duration',
        );
      }
      computePaidMinutes(actualDurationMin, unpaidBreakMin);
    }

    const now = this.clock.nowIso();
    await this.driver.transaction(async (tx) => {
      await tx.run(
        `UPDATE shifts
         SET actual_start_utc = ?, actual_end_utc = ?, actual_duration_min = ?,
             actual_unpaid_break_min = ?, actual_paid_break_min = ?,
             status = 'COMPLETED', is_exception = 1,
             note = COALESCE(?, note), updated_at_utc = ?
         WHERE id = ?`,
        [
          startUtc,
          endUtc,
          actualDurationMin,
          unpaidBreakMin,
          paidBreakMin,
          params.note ?? null,
          now,
          sh.id,
        ],
      );

      if (params.actualBreaks && params.actualBreaks.length > 0) {
        await tx.run(`DELETE FROM shift_breaks WHERE shift_id = ? AND kind = 'ACTUAL'`, [sh.id]);
        for (const br of params.actualBreaks) {
          const bDur = computeShiftDurationMinutes(br.startUtc, br.endUtc);
          await tx.run(
            `INSERT INTO shift_breaks (id, shift_id, kind, start_utc, end_utc, duration_min, is_paid, created_at_utc)
             VALUES (?, ?, 'ACTUAL', ?, ?, ?, ?, ?)`,
            [this.ids.next('sbr'), sh.id, br.startUtc, br.endUtc, bDur, br.isPaid ? 1 : 0, now],
          );
        }
      }

      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, before_json, after_json, created_at_utc)
         VALUES (?, ?, 'shift', ?, 'COMPLETE', ?, ?, ?)`,
        [
          this.ids.next('aud'),
          sh.bookId,
          sh.id,
          JSON.stringify({ status: sh.status, plannedDurationMin: sh.plannedDurationMin }),
          JSON.stringify({
            status: 'COMPLETED',
            actualDurationMin,
            actualUnpaidBreakMin: unpaidBreakMin,
            actualPaidBreakMin: paidBreakMin,
          }),
          now,
        ],
      );
    });

    return this.getShiftOrThrow(sh.id);
  }

  /**
   * Edits a single shift's break duration and paid/unpaid flag WITHOUT touching its source template.
   * Marks `is_exception = 1` so future rotation regenerations preserve the manual override.
   */
  async updateShiftBreak(params: {
    readonly shiftId: string;
    readonly breakMin: number;
    readonly breakIsPaid: boolean;
  }): Promise<ShiftRecord> {
    const sh = await this.getShiftOrThrow(params.shiftId);
    const totalMin =
      sh.status === 'COMPLETED' && sh.actualDurationMin !== null
        ? sh.actualDurationMin
        : sh.plannedDurationMin;
    if (!Number.isInteger(params.breakMin) || params.breakMin < 0 || params.breakMin >= totalMin) {
      throw new DomainError(
        'SHIFT_BREAK_OUT_OF_RANGE',
        'Break duration cannot equal or exceed shift duration',
      );
    }
    const unpaidBreakMin = params.breakIsPaid ? 0 : params.breakMin;
    const paidBreakMin = params.breakIsPaid ? params.breakMin : 0;
    const now = this.clock.nowIso();

    if (sh.status === 'COMPLETED') {
      await this.driver.run(
        `UPDATE shifts
         SET actual_unpaid_break_min = ?, actual_paid_break_min = ?,
             is_exception = 1, updated_at_utc = ?
         WHERE id = ?`,
        [unpaidBreakMin, paidBreakMin, now, sh.id],
      );
    } else {
      await this.driver.run(
        `UPDATE shifts
         SET planned_unpaid_break_min = ?, planned_paid_break_min = ?,
             is_exception = 1, updated_at_utc = ?
         WHERE id = ?`,
        [unpaidBreakMin, paidBreakMin, now, sh.id],
      );
    }
    return this.getShiftOrThrow(sh.id);
  }

  /** Marks a shift as manual exception (or cancels it without deleting documented history). */
  async updateShiftStatus(
    shiftId: string,
    status: 'PLANNED' | 'CONFIRMED' | 'CANCELLED' | 'MISSED',
    note?: string | null,
  ): Promise<ShiftRecord> {
    const sh = await this.getShiftOrThrow(shiftId);
    const now = this.clock.nowIso();
    await this.driver.run(
      `UPDATE shifts SET status = ?, is_exception = 1, note = COALESCE(?, note), updated_at_utc = ? WHERE id = ?`,
      [status, note ?? null, now, sh.id],
    );
    return this.getShiftOrThrow(sh.id);
  }

  async createRotationPattern(params: {
    readonly jobId: string;
    readonly nameEn: string;
    readonly nameAr?: string;
    readonly anchorDate: string;
    readonly startDate: string;
    readonly endDate?: string | null;
    readonly isTemporary?: boolean;
    readonly sequence: readonly RotationSlot[];
  }): Promise<RotationPatternSpec> {
    const job = await this.getJobOrThrow(params.jobId);
    const id = this.ids.next('rot');
    const spec: RotationPatternSpec = {
      id,
      anchorDate: params.anchorDate,
      startDate: params.startDate,
      endDate: params.endDate ?? null,
      isTemporary: Boolean(params.isTemporary),
      sequence: params.sequence,
    };
    validateRotationPattern(spec);

    // Idempotency (B-034): re-applying the same rotation from the UI must
    // reuse the existing pattern row instead of creating a new one per tap.
    const sequenceJson = JSON.stringify(spec.sequence);
    const existingPattern = await this.driver.get<{ id: string }>(
      `SELECT id FROM rotation_patterns
       WHERE job_id = ? AND name_en = ? AND anchor_date = ? AND start_date = ?
         AND is_temporary = ? AND sequence_json = ? AND archived_at_utc IS NULL
       ORDER BY created_at_utc ASC LIMIT 1`,
      [
        job.id,
        params.nameEn.trim(),
        spec.anchorDate,
        spec.startDate,
        spec.isTemporary ? 1 : 0,
        sequenceJson,
      ],
    );
    if (existingPattern) {
      return { ...spec, id: existingPattern.id };
    }

    await this.driver.run(
      `INSERT INTO rotation_patterns (
        id, job_id, name_en, name_ar, anchor_date, start_date, end_date,
        is_temporary, sequence_json, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        job.id,
        params.nameEn.trim(),
        (params.nameAr ?? params.nameEn).trim(),
        spec.anchorDate,
        spec.startDate,
        spec.endDate,
        spec.isTemporary ? 1 : 0,
        sequenceJson,
        this.clock.nowIso(),
      ],
    );
    return spec;
  }

  /**
   * Generates/regenerates shifts from a base rotation pattern + optional temporary overrides
   * across `[rangeStart, rangeEnd]`.
   * - Preserves ALL user exceptions (`is_exception = 1`) and shifts with recorded actuals or
   *   `COMPLETED` status (T26).
   * - Temporary pattern covers only its `[startDate..endDate]` while prior dates stay intact
   *   and base pattern resumes per its original `anchorDate` after `endDate` (T27).
   */
  async applyRotationPattern(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly basePatternId: string;
    readonly rangeStart: string;
    readonly rangeEnd: string;
  }): Promise<{
    readonly createdCount: number;
    readonly updatedCount: number;
    readonly preservedExceptionsCount: number;
  }> {
    const job = await this.getJobOrThrow(params.jobId);
    const rows = await this.driver.all<{
      id: string;
      anchor_date: string;
      start_date: string;
      end_date: string | null;
      is_temporary: number;
      sequence_json: string;
    }>(
      `SELECT id, anchor_date, start_date, end_date, is_temporary, sequence_json
       FROM rotation_patterns
       WHERE job_id = ? AND archived_at_utc IS NULL
       ORDER BY created_at_utc ASC`,
      [job.id],
    );

    const baseRow = rows.find((r) => r.id === params.basePatternId);
    if (!baseRow) {
      throw new DomainError('ROTATION_INVALID', `Rotation pattern "${params.basePatternId}" not found`);
    }

    const toSpec = (r: (typeof rows)[number]): RotationPatternSpec => ({
      id: r.id,
      anchorDate: r.anchor_date,
      startDate: r.start_date,
      endDate: r.end_date,
      isTemporary: r.is_temporary === 1,
      sequence: JSON.parse(r.sequence_json) as RotationSlot[],
    });

    const basePattern = toSpec(baseRow);
    const temporaryOverrides = rows
      .filter((r) => r.is_temporary === 1 && r.id !== baseRow.id)
      .map(toSpec);

    const occurrences = generateRotationOccurrences({
      basePattern,
      temporaryOverrides,
      rangeStart: params.rangeStart,
      rangeEnd: params.rangeEnd,
    });

    const templates = await this.listShiftTemplates(job.id);
    const templateMap = new Map(templates.map((t) => [t.id, t]));

    let createdCount = 0;
    let updatedCount = 0;
    let preservedExceptionsCount = 0;

    for (const occ of occurrences) {
      const existing = await this.driver.all<ShiftRow>(
        'SELECT * FROM shifts WHERE job_id = ? AND local_date = ?',
        [job.id, occ.localDate],
      );

      // Protect any exception, completed shift, or shift with actual clock-in/out (T26)
      const hasProtected = existing.some(
        (s) =>
          s.is_exception === 1 ||
          s.status === 'COMPLETED' ||
          s.actual_start_utc !== null ||
          s.actual_end_utc !== null,
      );
      if (hasProtected) {
        preservedExceptionsCount += 1;
        continue;
      }

      // Remove un-modified generated planned shifts on this date before placing updated occurrence
      const nonProtectedGenerated = existing.filter((s) => s.rotation_pattern_id !== null);
      if (occ.templateId === null) {
        // Off day: clear non-protected generated planned shifts
        for (const s of nonProtectedGenerated) {
          await this.driver.run('DELETE FROM shift_breaks WHERE shift_id = ?', [s.id]);
          await this.driver.run('DELETE FROM shifts WHERE id = ?', [s.id]);
        }
        continue;
      }

      const tpl = templateMap.get(occ.templateId);
      if (!tpl || tpl.isOffDay) continue;

      if (nonProtectedGenerated.length > 0) {
        for (const s of nonProtectedGenerated) {
          await this.driver.run('DELETE FROM shift_breaks WHERE shift_id = ?', [s.id]);
          await this.driver.run('DELETE FROM shifts WHERE id = ?', [s.id]);
        }
        updatedCount += 1;
      } else {
        createdCount += 1;
      }

      try {
        await this.createShift({
          bookId: params.bookId,
          jobId: job.id,
          localDate: occ.localDate,
          templateId: tpl.id,
          rotationPatternId: occ.patternId,
          occurrenceKey: occ.occurrenceKey,
          // B-034: never silently overlap a manually scheduled shift; the
          // occurrence is preserved as an exception for the user to resolve.
          allowOverlap: false,
        });
      } catch (err) {
        if (err instanceof DomainError && err.code === 'SHIFT_OVERLAP_UNACKNOWLEDGED') {
          preservedExceptionsCount += 1;
          continue;
        }
        throw err;
      }
    }

    return { createdCount, updatedCount, preservedExceptionsCount };
  }

  async listShiftsInRange(params: {
    readonly bookId: string;
    readonly startDate: string;
    readonly endDate: string;
    readonly jobId?: string;
  }): Promise<readonly ShiftRecord[]> {
    const rows = params.jobId
      ? await this.driver.all<ShiftRow>(
          `SELECT * FROM shifts WHERE book_id = ? AND job_id = ? AND local_date >= ? AND local_date <= ?
           ORDER BY local_date ASC, planned_start_utc ASC`,
          [params.bookId, params.jobId, params.startDate, params.endDate],
        )
      : await this.driver.all<ShiftRow>(
          `SELECT * FROM shifts WHERE book_id = ? AND local_date >= ? AND local_date <= ?
           ORDER BY local_date ASC, planned_start_utc ASC`,
          [params.bookId, params.startDate, params.endDate],
        );
    return rows.map(mapShift);
  }

  /**
   * Computes unique wall-clock worked minutes across multiple jobs in a date range
   * without double-counting overlapping intervals (Master Spec 4.1).
   */
  async getUniqueWorkedMinutes(bookId: string, startDate: string, endDate: string): Promise<number> {
    const shifts = await this.listShiftsInRange({ bookId, startDate, endDate });
    const completed = shifts.filter(
      (s) => s.status === 'COMPLETED' && s.actualStartUtc && s.actualEndUtc,
    );
    return computeUniqueWorkedMinutes(
      completed.map((s) => ({
        id: s.id,
        jobId: s.jobId,
        startUtc: s.actualStartUtc!,
        endUtc: s.actualEndUtc!,
      })),
    );
  }

  async listLeaveTypes(jobId: string): Promise<readonly LeaveTypeRecord[]> {
    const rows = await this.driver.all<{
      id: string;
      job_id: string;
      code: LeaveCode;
      name_en: string;
      name_ar: string;
      is_paid: number;
      pay_factor_bps: number;
      annual_quota_min: number;
    }>('SELECT * FROM leave_types WHERE job_id = ? ORDER BY created_at_utc ASC', [jobId]);
    return rows.map((r) => ({
      id: r.id,
      jobId: r.job_id,
      code: r.code,
      nameEn: r.name_en,
      nameAr: r.name_ar,
      isPaid: r.is_paid === 1,
      payFactorBps: r.pay_factor_bps,
      annualQuotaMin: r.annual_quota_min,
    }));
  }

  async recordLeaveEvent(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly leaveTypeId: string;
    readonly localDate: string;
    readonly minutes: number;
    readonly status?: LeaveEventStatus;
    readonly note?: string | null;
  }): Promise<LeaveEventRecord> {
    parseLocalDate(params.localDate);
    if (!Number.isInteger(params.minutes) || params.minutes <= 0 || params.minutes > 1440) {
      throw new DomainError('INVALID_INPUT', 'Leave minutes must be an integer in 1..1440');
    }
    const lt = await this.driver.get<{ id: string }>(
      'SELECT id FROM leave_types WHERE id = ? AND job_id = ?',
      [params.leaveTypeId, params.jobId],
    );
    if (!lt) {
      throw new DomainError('LEAVE_TYPE_NOT_FOUND', `Leave type "${params.leaveTypeId}" not found`);
    }

    const id = this.ids.next('lve');
    const status = params.status ?? 'TAKEN';
    await this.driver.run(
      `INSERT INTO leave_events (id, book_id, job_id, leave_type_id, local_date, minutes, status, note, created_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        params.jobId,
        params.leaveTypeId,
        params.localDate,
        params.minutes,
        status,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );
    return {
      id,
      bookId: params.bookId,
      jobId: params.jobId,
      leaveTypeId: params.leaveTypeId,
      localDate: params.localDate,
      minutes: params.minutes,
      status,
      note: params.note ?? null,
    };
  }

  /**
   * Idempotently ensures the job has a paid Monthly Rest / Off Day leave type
   * (used for legacy jobs created before v0.4.3).
   */
  async ensureMonthlyRestLeaveType(
    jobId: string,
    monthlyRestDaysQuota = 4,
  ): Promise<LeaveTypeRecord> {
    const existing = await this.listLeaveTypes(jobId);
    const found = existing.find(
      (lt) => lt.code === 'CUSTOM' && lt.nameEn === 'Monthly Rest / Paid Off Day',
    );
    if (found) return found;
    const quotaDays = Math.max(0, Math.min(15, Math.floor(monthlyRestDaysQuota)));
    const id = this.ids.next('lvt');
    await this.driver.run(
      `INSERT OR IGNORE INTO leave_types
       (id, job_id, code, name_en, name_ar, is_paid, pay_factor_bps, annual_quota_min, created_at_utc)
       VALUES (?, ?, 'CUSTOM', 'Monthly Rest / Paid Off Day', 'راحة / إجازة شهرية مدفوعة', 1, 10000, ?, ?)`,
      [id, jobId, quotaDays * 12 * 480, this.clock.nowIso()],
    );
    const reloaded = await this.listLeaveTypes(jobId);
    return reloaded.find(
      (lt) => lt.code === 'CUSTOM' && lt.nameEn === 'Monthly Rest / Paid Off Day',
    )!;
  }

  /**
   * Reclassifies an existing leave/absence event to another leave type on the same job
   * (e.g., converting an unpaid absence into a paid rest/annual day when employer excuses it).
   */
  async reclassifyLeaveEvent(
    eventId: string,
    targetLeaveTypeId: string,
  ): Promise<LeaveEventRecord> {
    const ev = await this.driver.get<{
      id: string;
      book_id: string;
      job_id: string;
      leave_type_id: string;
      local_date: string;
      minutes: number;
      status: LeaveEventStatus;
      note: string | null;
    }>('SELECT * FROM leave_events WHERE id = ?', [eventId]);
    if (!ev) {
      throw new DomainError('INVALID_INPUT', `Leave event "${eventId}" not found`);
    }
    const lt = await this.driver.get<{ id: string }>(
      'SELECT id FROM leave_types WHERE id = ? AND job_id = ?',
      [targetLeaveTypeId, ev.job_id],
    );
    if (!lt) {
      throw new DomainError('LEAVE_TYPE_NOT_FOUND', `Leave type "${targetLeaveTypeId}" not found`);
    }
    await this.driver.run('UPDATE leave_events SET leave_type_id = ? WHERE id = ?', [
      targetLeaveTypeId,
      eventId,
    ]);
    return {
      id: ev.id,
      bookId: ev.book_id,
      jobId: ev.job_id,
      leaveTypeId: targetLeaveTypeId,
      localDate: ev.local_date,
      minutes: ev.minutes,
      status: ev.status,
      note: ev.note,
    };
  }

  async cancelLeaveEvent(eventId: string): Promise<void> {
    await this.driver.run(`UPDATE leave_events SET status = 'CANCELLED' WHERE id = ?`, [eventId]);
  }

  async listLeaveEventsInRange(
    jobId: string,
    startDate: string,
    endDate: string,
  ): Promise<readonly LeaveEventRecord[]> {
    const rows = await this.driver.all<{
      id: string;
      book_id: string;
      job_id: string;
      leave_type_id: string;
      local_date: string;
      minutes: number;
      status: LeaveEventStatus;
      note: string | null;
    }>(
      `SELECT * FROM leave_events WHERE job_id = ? AND local_date >= ? AND local_date <= ? ORDER BY local_date ASC`,
      [jobId, startDate, endDate],
    );
    return rows.map((r) => ({
      id: r.id,
      bookId: r.book_id,
      jobId: r.job_id,
      leaveTypeId: r.leave_type_id,
      localDate: r.local_date,
      minutes: r.minutes,
      status: r.status,
      note: r.note,
    }));
  }

  async getLeaveBalances(jobId: string, year: number): Promise<readonly LeaveBalanceSummary[]> {
    const types = await this.listLeaveTypes(jobId);
    const events = await this.listLeaveEventsInRange(jobId, `${year}-01-01`, `${year}-12-31`);

    return types.map((lt) => {
      const matching = events.filter((e) => e.leaveTypeId === lt.id && e.status !== 'CANCELLED');
      const usedMinutes = matching
        .filter((e) => e.status === 'TAKEN' || e.status === 'APPROVED')
        .reduce((s, e) => s + e.minutes, 0);
      const plannedMinutes = matching
        .filter((e) => e.status === 'PLANNED')
        .reduce((s, e) => s + e.minutes, 0);
      const remainingMinutes = Math.max(0, lt.annualQuotaMin - usedMinutes);
      return { leaveType: lt, usedMinutes, plannedMinutes, remainingMinutes };
    });
  }

  /** Builds a full month calendar grid (all days 1..N) with shifts, leaves, and paid minutes. */
  async getMonthlyCalendar(params: {
    readonly bookId: string;
    readonly year: number;
    readonly month: number; // 1..12
    readonly jobId?: string;
  }): Promise<readonly CalendarDayCell[]> {
    const totalDays = daysInMonth(params.year, params.month);
    const startDate = formatLocalDate(params.year, params.month, 1);
    const endDate = formatLocalDate(params.year, params.month, totalDays);

    const shifts = await this.listShiftsInRange({
      bookId: params.bookId,
      startDate,
      endDate,
      jobId: params.jobId,
    });

    const leaveRows = params.jobId
      ? await this.driver.all<{
          id: string;
          book_id: string;
          job_id: string;
          leave_type_id: string;
          local_date: string;
          minutes: number;
          status: LeaveEventStatus;
          note: string | null;
        }>(
          'SELECT * FROM leave_events WHERE book_id = ? AND job_id = ? AND local_date >= ? AND local_date <= ?',
          [params.bookId, params.jobId, startDate, endDate],
        )
      : await this.driver.all<{
          id: string;
          book_id: string;
          job_id: string;
          leave_type_id: string;
          local_date: string;
          minutes: number;
          status: LeaveEventStatus;
          note: string | null;
        }>(
          'SELECT * FROM leave_events WHERE book_id = ? AND local_date >= ? AND local_date <= ?',
          [params.bookId, startDate, endDate],
        );

    const leavesByDate = new Map<string, LeaveEventRecord[]>();
    for (const r of leaveRows) {
      const list = leavesByDate.get(r.local_date) ?? [];
      list.push({
        id: r.id,
        bookId: r.book_id,
        jobId: r.job_id,
        leaveTypeId: r.leave_type_id,
        localDate: r.local_date,
        minutes: r.minutes,
        status: r.status,
        note: r.note,
      });
      leavesByDate.set(r.local_date, list);
    }

    const shiftsByDate = new Map<string, ShiftRecord[]>();
    for (const sh of shifts) {
      const list = shiftsByDate.get(sh.localDate) ?? [];
      list.push(sh);
      shiftsByDate.set(sh.localDate, list);
    }

    const dayNotesByDate = new Map<string, string>();
    const hasDayNotesTable = await this.driver.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'work_day_notes'",
    );
    if (hasDayNotesTable) {
      const noteRows = params.jobId
        ? await this.driver.all<{ local_date: string; note: string }>(
            'SELECT local_date, note FROM work_day_notes WHERE book_id = ? AND job_id = ? AND local_date >= ? AND local_date <= ?',
            [params.bookId, params.jobId, startDate, endDate],
          )
        : await this.driver.all<{ local_date: string; note: string }>(
            'SELECT local_date, note FROM work_day_notes WHERE book_id = ? AND local_date >= ? AND local_date <= ?',
            [params.bookId, startDate, endDate],
          );
      for (const nr of noteRows) {
        if (nr.note.trim().length > 0) {
          const prev = dayNotesByDate.get(nr.local_date);
          dayNotesByDate.set(nr.local_date, prev ? `${prev}\n${nr.note}` : nr.note);
        }
      }
    }

    const overtimeByDate = new Map<string, OvertimeEntryRecord[]>();
    const hasOtTable = await this.driver.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'overtime_entries'",
    );
    if (hasOtTable) {
      const otEntries = await this.listOvertimeEntriesInRange({
        bookId: params.bookId,
        jobId: params.jobId,
        startDate,
        endDate,
      });
      for (const oe of otEntries) {
        if (oe.status === 'CANCELLED') continue;
        const list = overtimeByDate.get(oe.localDate) ?? [];
        list.push(oe);
        overtimeByDate.set(oe.localDate, list);
      }
    }

    const cells: CalendarDayCell[] = [];
    for (let day = 1; day <= totalDays; day += 1) {
      const localDate = formatLocalDate(params.year, params.month, day);
      const dayShifts = shiftsByDate.get(localDate) ?? [];
      const dayLeaves = leavesByDate.get(localDate) ?? [];
      const dayOt = overtimeByDate.get(localDate) ?? [];

      const totalPlannedPaidMin = dayShifts
        .filter((s) => s.status !== 'CANCELLED' && s.status !== 'MISSED')
        .reduce((sum, s) => sum + (s.plannedDurationMin - s.plannedUnpaidBreakMin), 0);
      const totalActualPaidMin = dayShifts
        .filter((s) => s.status === 'COMPLETED' && s.actualDurationMin !== null)
        .reduce(
          (sum, s) => sum + (s.actualDurationMin! - (s.actualUnpaidBreakMin ?? 0)),
          0,
        );

      cells.push({
        localDate,
        dayOfMonth: day,
        shifts: dayShifts,
        overtimeEntries: dayOt,
        leaves: dayLeaves,
        dayNote: dayNotesByDate.get(localDate) ?? null,
        totalPlannedPaidMin,
        totalActualPaidMin,
      });
    }

    return cells;
  }

  /** Creates, updates, or clears (when blank) a freeform note for any calendar day. */
  async upsertWorkDayNote(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly localDate: string;
    readonly note: string;
  }): Promise<WorkDayNoteRecord | null> {
    const trimmed = params.note.trim();
    if (trimmed.length === 0) {
      await this.deleteWorkDayNote(params.bookId, params.jobId, params.localDate);
      return null;
    }
    const now = this.clock.nowIso();
    const existing = await this.driver.get<{ id: string }>(
      'SELECT id FROM work_day_notes WHERE book_id = ? AND job_id = ? AND local_date = ?',
      [params.bookId, params.jobId, params.localDate],
    );
    if (existing) {
      await this.driver.run(
        'UPDATE work_day_notes SET note = ?, updated_at_utc = ? WHERE id = ?',
        [trimmed, now, existing.id],
      );
      return {
        id: existing.id,
        bookId: params.bookId,
        jobId: params.jobId,
        localDate: params.localDate,
        note: trimmed,
        updatedAtUtc: now,
      };
    }
    const id = this.ids.next('wdn');
    await this.driver.run(
      `INSERT INTO work_day_notes (id, book_id, job_id, local_date, note, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, params.bookId, params.jobId, params.localDate, trimmed, now, now],
    );
    return {
      id,
      bookId: params.bookId,
      jobId: params.jobId,
      localDate: params.localDate,
      note: trimmed,
      updatedAtUtc: now,
    };
  }

  async deleteWorkDayNote(bookId: string, jobId: string, localDate: string): Promise<void> {
    await this.driver.run(
      'DELETE FROM work_day_notes WHERE book_id = ? AND job_id = ? AND local_date = ?',
      [bookId, jobId, localDate],
    );
  }

  async updateShiftNote(shiftId: string, note: string | null): Promise<ShiftRecord> {
    const trimmed = note !== null && note.trim().length > 0 ? note.trim() : null;
    const now = this.clock.nowIso();
    await this.driver.run(
      'UPDATE shifts SET note = ?, updated_at_utc = ? WHERE id = ?',
      [trimmed, now, shiftId],
    );
    return this.getShiftOrThrow(shiftId);
  }

  async updateLeaveEventNote(eventId: string, note: string | null): Promise<LeaveEventRecord> {
    const trimmed = note !== null && note.trim().length > 0 ? note.trim() : null;
    await this.driver.run('UPDATE leave_events SET note = ? WHERE id = ?', [trimmed, eventId]);
    const r = await this.driver.get<{
      id: string;
      book_id: string;
      job_id: string;
      leave_type_id: string;
      local_date: string;
      minutes: number;
      status: LeaveEventStatus;
      note: string | null;
    }>('SELECT * FROM leave_events WHERE id = ?', [eventId]);
    if (!r) {
      throw new DomainError('LEAVE_EVENT_NOT_FOUND', `Leave event not found: ${eventId}`);
    }
    return {
      id: r.id,
      bookId: r.book_id,
      jobId: r.job_id,
      leaveTypeId: r.leave_type_id,
      localDate: r.local_date,
      minutes: r.minutes,
      status: r.status,
      note: r.note,
    };
  }

  /**
   * Updates a shift's day classification (REGULAR, REST_DAY, HOLIDAY, WEEKEND).
   * Keeps `is_holiday` synchronized so legacy readers stay consistent.
   */
  /** Approved (FINALIZED) pay periods are immutable history: OT/classification edits inside one are refused. */
  private async assertDateNotInFinalizedPeriod(jobId: string, localDate: string): Promise<void> {
    const locked = await this.driver.get<{ id: string; start_date: string; end_date: string }>(
      `SELECT id, start_date, end_date FROM pay_periods
       WHERE job_id = ? AND status = 'FINALIZED' AND start_date <= ? AND end_date >= ?
       LIMIT 1`,
      [jobId, localDate, localDate],
    );
    if (locked) {
      throw new DomainError(
        'PAY_PERIOD_LOCKED',
        `Date ${localDate} falls inside finalized pay period ${locked.start_date}..${locked.end_date}; approved history cannot be changed`,
      );
    }
  }

  async updateShiftDayClassification(
    shiftId: string,
    classification: ShiftDayClassification,
  ): Promise<ShiftRecord> {
    const shift = await this.getShiftOrThrow(shiftId);
    await this.assertDateNotInFinalizedPeriod(shift.jobId, shift.localDate);
    const now = this.clock.nowIso();
    const isHoliday = classification === 'HOLIDAY' ? 1 : 0;
    await this.driver.run(
      'UPDATE shifts SET day_classification = ?, is_holiday = ?, updated_at_utc = ? WHERE id = ?',
      [classification, isHoliday, now, shiftId],
    );
    return this.getShiftOrThrow(shiftId);
  }

  /**
   * Creates an overtime entry (linked to a shift or standalone for a date).
   * Enforces non-overlapping timed entries on the same job & localDate, cross-book/job
   * ownership guards, and validates override fields strictly.
   */
  async addOvertimeEntry(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly shiftId?: string | null;
    readonly localDate: string;
    readonly startMinuteOfDay?: number | null;
    readonly endMinuteOfDay?: number | null;
    readonly durationMin: number;
    readonly status?: 'PLANNED' | 'ACTUAL' | 'CANCELLED';
    readonly rateMode?: OtRateMode | null;
    readonly multiplierBps?: number | null;
    readonly fixedHourlyRateMinor?: MinorUnits | null;
    readonly fixedAmountMinor?: MinorUnits | null;
    readonly isOverride?: boolean;
    readonly appliesOnHoliday?: boolean;
    readonly note?: string | null;
  }): Promise<OvertimeEntryRecord> {
    parseLocalDate(params.localDate);
    const job = await this.getJobOrThrow(params.jobId);
    if (job.bookId !== params.bookId) {
      throw new DomainError('CROSS_BOOK_MISMATCH', 'Overtime job does not belong to the specified book');
    }
    await this.assertDateNotInFinalizedPeriod(job.id, params.localDate);
    if (params.shiftId) {
      const sh = await this.getShiftOrThrow(params.shiftId);
      if (sh.jobId !== job.id || sh.bookId !== params.bookId) {
        throw new DomainError(
          'CROSS_JOB_MISMATCH',
          'Overtime shift must belong to the same book and job',
        );
      }
    }
    if (!Number.isInteger(params.durationMin) || params.durationMin < 0 || params.durationMin > 1440) {
      throw new DomainError('INVALID_INPUT', `Overtime durationMin must be 0..1440, got ${params.durationMin}`);
    }
    const startMin = params.startMinuteOfDay ?? null;
    const endMin = params.endMinuteOfDay ?? null;
    if ((startMin === null) !== (endMin === null)) {
      throw new DomainError('INVALID_INPUT', 'Provide both startMinuteOfDay and endMinuteOfDay, or neither');
    }
    if (startMin !== null && endMin !== null && endMin <= startMin) {
      throw new DomainError('INVALID_INPUT', 'Overtime endMinuteOfDay must be after startMinuteOfDay');
    }
    if (params.multiplierBps !== undefined && params.multiplierBps !== null && params.multiplierBps < 0) {
      throw new DomainError('INVALID_INPUT', 'Overtime multiplierBps cannot be negative');
    }
    if (params.fixedHourlyRateMinor !== undefined && params.fixedHourlyRateMinor !== null) {
      assertNonNegativeMinor(params.fixedHourlyRateMinor, 'fixedHourlyRateMinor');
    }
    if (params.fixedAmountMinor !== undefined && params.fixedAmountMinor !== null) {
      assertNonNegativeMinor(params.fixedAmountMinor, 'fixedAmountMinor');
    }

    const effectiveStatus = params.status ?? 'ACTUAL';
    const isOverride =
      params.isOverride ??
      Boolean(
        params.rateMode != null ||
          params.multiplierBps != null ||
          params.fixedHourlyRateMinor != null ||
          params.fixedAmountMinor != null,
      );

    // Non-overlap check against existing active timed OT entries on same job & date
    if (effectiveStatus !== 'CANCELLED' && startMin !== null && endMin !== null) {
      const existingSameDay = await this.listOvertimeEntriesInRange({
        bookId: params.bookId,
        jobId: job.id,
        startDate: params.localDate,
        endDate: params.localDate,
      });
      const conflicts = detectOvertimeEntryOverlaps([
        ...existingSameDay,
        {
          id: '__candidate__',
          localDate: params.localDate,
          startMinuteOfDay: startMin,
          endMinuteOfDay: endMin,
          status: effectiveStatus,
        },
      ]);
      if (conflicts.length > 0) {
        throw new DomainError(
          'OVERTIME_OVERLAP',
          `Overtime entry overlaps with an existing overtime entry on ${params.localDate}`,
        );
      }
    }

    const id = this.ids.next('ote');
    const now = this.clock.nowIso();
    await this.driver.run(
      `INSERT INTO overtime_entries (
        id, book_id, job_id, shift_id, local_date, start_minute_of_day, end_minute_of_day,
        duration_min, status, rate_mode, multiplier_bps, fixed_hourly_rate_minor, fixed_amount_minor,
        is_override, applies_on_holiday, note, created_at_utc, updated_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        job.id,
        params.shiftId ?? null,
        params.localDate,
        startMin,
        endMin,
        params.durationMin,
        effectiveStatus,
        isOverride ? (params.rateMode ?? null) : null,
        isOverride ? (params.multiplierBps ?? null) : null,
        isOverride ? (params.fixedHourlyRateMinor ?? null) : null,
        isOverride ? (params.fixedAmountMinor ?? null) : null,
        isOverride ? 1 : 0,
        params.appliesOnHoliday ? 1 : 0,
        params.note?.trim() || null,
        now,
        now,
      ],
    );

    const row = await this.driver.get<OvertimeEntryRow>(
      'SELECT * FROM overtime_entries WHERE id = ?',
      [id],
    );
    return mapOvertimeEntry(row!);
  }

  async getOvertimeEntryOrThrow(entryId: string): Promise<OvertimeEntryRecord> {
    const row = await this.driver.get<OvertimeEntryRow>(
      'SELECT * FROM overtime_entries WHERE id = ?',
      [entryId],
    );
    if (!row) {
      throw new DomainError('OVERTIME_ENTRY_NOT_FOUND', `Overtime entry "${entryId}" not found`);
    }
    return mapOvertimeEntry(row);
  }

  async updateOvertimeEntry(
    entryId: string,
    patch: {
      readonly shiftId?: string | null;
      readonly startMinuteOfDay?: number | null;
      readonly endMinuteOfDay?: number | null;
      readonly durationMin?: number;
      readonly status?: 'PLANNED' | 'ACTUAL' | 'CANCELLED';
      readonly rateMode?: OtRateMode | null;
      readonly multiplierBps?: number | null;
      readonly fixedHourlyRateMinor?: MinorUnits | null;
      readonly fixedAmountMinor?: MinorUnits | null;
      readonly isOverride?: boolean;
      readonly appliesOnHoliday?: boolean;
      readonly note?: string | null;
    },
  ): Promise<OvertimeEntryRecord> {
    const existing = await this.getOvertimeEntryOrThrow(entryId);
    await this.assertDateNotInFinalizedPeriod(existing.jobId, existing.localDate);
    const nextShiftId = patch.shiftId !== undefined ? patch.shiftId : existing.shiftId;
    if (nextShiftId) {
      const sh = await this.getShiftOrThrow(nextShiftId);
      if (sh.jobId !== existing.jobId || sh.bookId !== existing.bookId) {
        throw new DomainError(
          'CROSS_JOB_MISMATCH',
          'Overtime shift must belong to the same book and job',
        );
      }
    }
    const nextStart = patch.startMinuteOfDay !== undefined ? patch.startMinuteOfDay : existing.startMinuteOfDay;
    const nextEnd = patch.endMinuteOfDay !== undefined ? patch.endMinuteOfDay : existing.endMinuteOfDay;
    const nextDur = patch.durationMin !== undefined ? patch.durationMin : existing.durationMin;
    const nextStatus = patch.status ?? existing.status;

    if (!Number.isInteger(nextDur) || nextDur < 0 || nextDur > 1440) {
      throw new DomainError('INVALID_INPUT', `Overtime durationMin must be 0..1440, got ${nextDur}`);
    }
    if ((nextStart === null) !== (nextEnd === null)) {
      throw new DomainError('INVALID_INPUT', 'Provide both startMinuteOfDay and endMinuteOfDay, or neither');
    }
    if (nextStart !== null && nextEnd !== null && nextEnd <= nextStart) {
      throw new DomainError('INVALID_INPUT', 'Overtime endMinuteOfDay must be after startMinuteOfDay');
    }

    if (nextStatus !== 'CANCELLED' && nextStart !== null && nextEnd !== null) {
      const sameDay = await this.listOvertimeEntriesInRange({
        bookId: existing.bookId,
        jobId: existing.jobId,
        startDate: existing.localDate,
        endDate: existing.localDate,
      });
      const conflicts = detectOvertimeEntryOverlaps([
        ...sameDay.filter((e) => e.id !== entryId),
        {
          id: entryId,
          localDate: existing.localDate,
          startMinuteOfDay: nextStart,
          endMinuteOfDay: nextEnd,
          status: nextStatus,
        },
      ]);
      if (conflicts.length > 0) {
        throw new DomainError(
          'OVERTIME_OVERLAP',
          `Overtime entry overlaps with an existing overtime entry on ${existing.localDate}`,
        );
      }
    }

    const nextIsOverride = patch.isOverride !== undefined ? patch.isOverride : existing.isOverride;
    const nextRateMode = nextIsOverride
      ? (patch.rateMode !== undefined ? patch.rateMode : existing.rateMode)
      : null;
    const nextMultBps = nextIsOverride
      ? (patch.multiplierBps !== undefined ? patch.multiplierBps : existing.multiplierBps)
      : null;
    const nextFixedHourly = nextIsOverride
      ? (patch.fixedHourlyRateMinor !== undefined
          ? patch.fixedHourlyRateMinor
          : existing.fixedHourlyRateMinor)
      : null;
    const nextFixedAmount = nextIsOverride
      ? (patch.fixedAmountMinor !== undefined ? patch.fixedAmountMinor : existing.fixedAmountMinor)
      : null;

    const now = this.clock.nowIso();
    await this.driver.run(
      `UPDATE overtime_entries
       SET shift_id = ?, start_minute_of_day = ?, end_minute_of_day = ?, duration_min = ?, status = ?,
           rate_mode = ?, multiplier_bps = ?, fixed_hourly_rate_minor = ?, fixed_amount_minor = ?,
           is_override = ?, applies_on_holiday = ?, note = ?, updated_at_utc = ?
       WHERE id = ?`,
      [
        nextShiftId,
        nextStart,
        nextEnd,
        nextDur,
        nextStatus,
        nextRateMode,
        nextMultBps,
        nextFixedHourly,
        nextFixedAmount,
        nextIsOverride ? 1 : 0,
        (patch.appliesOnHoliday ?? existing.appliesOnHoliday) ? 1 : 0,
        patch.note !== undefined ? (patch.note?.trim() || null) : existing.note,
        now,
        entryId,
      ],
    );
    return this.getOvertimeEntryOrThrow(entryId);
  }

  /** Resets an overtime entry back to inheriting the job's effective-dated default OT rule. */
  async resetOvertimeEntryToJobDefault(entryId: string): Promise<OvertimeEntryRecord> {
    return this.updateOvertimeEntry(entryId, {
      isOverride: false,
      rateMode: null,
      multiplierBps: null,
      fixedHourlyRateMinor: null,
      fixedAmountMinor: null,
    });
  }

  async deleteOvertimeEntry(entryId: string): Promise<void> {
    const existing = await this.getOvertimeEntryOrThrow(entryId);
    await this.assertDateNotInFinalizedPeriod(existing.jobId, existing.localDate);
    await this.driver.run('DELETE FROM overtime_entries WHERE id = ?', [entryId]);
  }

  async listOvertimeEntriesInRange(params: {
    readonly bookId: string;
    readonly jobId?: string;
    readonly startDate: string;
    readonly endDate: string;
  }): Promise<readonly OvertimeEntryRecord[]> {
    const hasTable = await this.driver.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'overtime_entries'",
    );
    if (!hasTable) return [];
    const rows = params.jobId
      ? await this.driver.all<OvertimeEntryRow>(
          `SELECT * FROM overtime_entries
           WHERE book_id = ? AND job_id = ? AND local_date >= ? AND local_date <= ?
           ORDER BY local_date ASC, COALESCE(start_minute_of_day, 0) ASC, created_at_utc ASC`,
          [params.bookId, params.jobId, params.startDate, params.endDate],
        )
      : await this.driver.all<OvertimeEntryRow>(
          `SELECT * FROM overtime_entries
           WHERE book_id = ? AND local_date >= ? AND local_date <= ?
           ORDER BY local_date ASC, COALESCE(start_minute_of_day, 0) ASC, created_at_utc ASC`,
          [params.bookId, params.startDate, params.endDate],
        );
    return rows.map(mapOvertimeEntry);
  }

  async listOvertimeEntriesForShift(shiftId: string): Promise<readonly OvertimeEntryRecord[]> {
    const rows = await this.driver.all<OvertimeEntryRow>(
      'SELECT * FROM overtime_entries WHERE shift_id = ? ORDER BY COALESCE(start_minute_of_day, 0) ASC, created_at_utc ASC',
      [shiftId],
    );
    return rows.map(mapOvertimeEntry);
  }

  async recordCompOffDelta(params: {
    readonly bookId: string;
    readonly jobId: string;
    readonly shiftId?: string | null;
    readonly leaveEventId?: string | null;
    readonly localDate: string;
    readonly deltaMin: number;
    readonly reason: string;
  }): Promise<CompOffLedgerRecord> {
    parseLocalDate(params.localDate);
    if (!Number.isInteger(params.deltaMin) || params.deltaMin === 0 || Math.abs(params.deltaMin) > 1440) {
      throw new DomainError('INVALID_INPUT', 'Comp-off deltaMin must be non-zero integer in -1440..1440');
    }
    const job = await this.getJobOrThrow(params.jobId);
    if (job.bookId !== params.bookId) {
      throw new DomainError('CROSS_BOOK_MISMATCH', 'Comp-off job does not belong to the specified book');
    }
    const id = this.ids.next('col');
    const now = this.clock.nowIso();
    const reason = params.reason.trim() || (params.deltaMin > 0 ? 'Holiday/Rest work comp-off earned' : 'Comp-off used');
    await this.driver.run(
      `INSERT INTO comp_off_ledger (id, book_id, job_id, shift_id, leave_event_id, local_date, delta_min, reason, created_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, params.bookId, job.id, params.shiftId ?? null, params.leaveEventId ?? null, params.localDate, params.deltaMin, reason, now],
    );
    return {
      id,
      bookId: params.bookId,
      jobId: job.id,
      shiftId: params.shiftId ?? null,
      leaveEventId: params.leaveEventId ?? null,
      localDate: params.localDate,
      deltaMin: params.deltaMin,
      reason,
      createdAtUtc: now,
    };
  }

  async getCompOffBalanceMinutes(bookId: string, jobId: string): Promise<number> {
    const row = await this.driver.get<{ total: number | null }>(
      'SELECT COALESCE(SUM(delta_min), 0) AS total FROM comp_off_ledger WHERE book_id = ? AND job_id = ?',
      [bookId, jobId],
    );
    return row?.total ?? 0;
  }

  /** Helper used by PayrollService to compute exact night minutes for a shift. */
  computeNightMinutesForShift(
    shift: ShiftRecord,
    nightStartMin: number,
    nightEndMin: number,
  ): number {
    const startUtc =
      shift.status === 'COMPLETED' && shift.actualStartUtc
        ? shift.actualStartUtc
        : shift.plannedStartUtc;
    const endUtc =
      shift.status === 'COMPLETED' && shift.actualEndUtc
        ? shift.actualEndUtc
        : shift.plannedEndUtc;
    return computeNightOverlapMinutes(startUtc, endUtc, shift.timezone, nightStartMin, nightEndMin);
  }
}
