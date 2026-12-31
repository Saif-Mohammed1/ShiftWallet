import type { Migration } from '../db/migrator';

/**
 * Migration 008 — Phase 5.1 Advanced Payroll, Custom Overtime, Holiday/Rest Work & Comp-Off Ledger.
 *
 * Strictly additive DDL (zero row inserts so fresh scratch databases remain empty for
 * `restoreToNewFile`, and older v0.4.0–v0.5.0 `.swbak` backups restore cleanly into v8).
 *
 * Backward compatibility:
 * - Existing `pay_rate_versions` rows default to:
 *   - `monthly_salary_mode = 'FIXED_MONTHLY'`
 *   - `monthly_overtime_enabled = 0` (preserves legacy T31 fixed-salary test behavior; explicit
 *     `overtime_entries` always pay out regardless, and new/configured monthly jobs enable OT)
 *   - `ot_divisor_mode = 'INHERIT_ABSENCE'`
 *   - `ot_standard_day_min = NULL` (falls back to `daily_standard_min`)
 *   - `ot_rate_mode = 'MULTIPLIER'`
 *   - `ot_rounding_mode = 'NEAREST'`
 *   - `holiday_work_policy = 'INCLUDED_NO_EXTRA'`, `rest_day_work_policy = 'INCLUDED_NO_EXTRA'`
 *   - `holiday_ot_stacking = 'STACK'`
 *   - `auto_shift_ot_enabled = 1`
 * - Existing `shifts` rows default to `day_classification = 'REGULAR'` and `comp_off_earned_min = 0`.
 * - Adds `overtime_entries` for multiple non-overlapping custom OT entries per shift/day with
 *   per-entry override & reset to job default.
 * - Adds `comp_off_ledger` for tracking earned/used compensatory rest days/minutes.
 */
export const migration008Phase51PayrollAndOvertime: Migration = {
  version: 8,
  name: '008_phase51_payroll_and_overtime',
  up: [
    // 1. Advanced monthly salary, independent OT divisor, custom OT & holiday policies on pay_rate_versions
    `ALTER TABLE pay_rate_versions ADD COLUMN monthly_salary_mode TEXT NOT NULL DEFAULT 'FIXED_MONTHLY' CHECK (monthly_salary_mode IN ('FIXED_MONTHLY', 'ATTENDANCE_MONTHLY'))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN monthly_overtime_enabled INTEGER NOT NULL DEFAULT 0 CHECK (monthly_overtime_enabled IN (0, 1))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN ot_divisor_mode TEXT NOT NULL DEFAULT 'INHERIT_ABSENCE' CHECK (ot_divisor_mode IN ('INHERIT_ABSENCE', 'FIXED_30', 'CALENDAR_MONTH_DAYS', 'REQUIRED_WORK_DAYS', 'EXPECTED_WORK_DAYS', 'CUSTOM_DAYS'))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN ot_divisor_custom_days INTEGER CHECK (ot_divisor_custom_days IS NULL OR (ot_divisor_custom_days BETWEEN 1 AND 366))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN ot_standard_day_min INTEGER CHECK (ot_standard_day_min IS NULL OR (ot_standard_day_min > 0 AND ot_standard_day_min <= 1440))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN ot_rate_mode TEXT NOT NULL DEFAULT 'MULTIPLIER' CHECK (ot_rate_mode IN ('MULTIPLIER', 'FIXED_HOURLY', 'FIXED_TASK'))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN ot_fixed_hourly_rate_minor INTEGER CHECK (ot_fixed_hourly_rate_minor IS NULL OR (ot_fixed_hourly_rate_minor >= 0 AND ot_fixed_hourly_rate_minor <= 9007199254740991))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN ot_fixed_task_minor INTEGER CHECK (ot_fixed_task_minor IS NULL OR (ot_fixed_task_minor >= 0 AND ot_fixed_task_minor <= 9007199254740991))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN ot_rounding_mode TEXT NOT NULL DEFAULT 'NEAREST' CHECK (ot_rounding_mode IN ('NEAREST', 'DOWN', 'UP'))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN holiday_work_policy TEXT NOT NULL DEFAULT 'INCLUDED_NO_EXTRA' CHECK (holiday_work_policy IN ('INCLUDED_NO_EXTRA', 'COMP_OFF_ONLY', 'EXTRA_1X_DAY', 'EXTRA_2X_DAY', 'MULTIPLIER_DAY', 'FIXED_HOLIDAY_BONUS'))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN holiday_work_multiplier_bps INTEGER NOT NULL DEFAULT 10000 CHECK (holiday_work_multiplier_bps >= 0 AND holiday_work_multiplier_bps <= 100000)`,
    `ALTER TABLE pay_rate_versions ADD COLUMN holiday_fixed_bonus_minor INTEGER NOT NULL DEFAULT 0 CHECK (holiday_fixed_bonus_minor >= 0 AND holiday_fixed_bonus_minor <= 9007199254740991)`,
    `ALTER TABLE pay_rate_versions ADD COLUMN rest_day_work_policy TEXT NOT NULL DEFAULT 'INCLUDED_NO_EXTRA' CHECK (rest_day_work_policy IN ('INCLUDED_NO_EXTRA', 'COMP_OFF_ONLY', 'EXTRA_1X_DAY', 'EXTRA_2X_DAY', 'MULTIPLIER_DAY', 'FIXED_HOLIDAY_BONUS'))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN rest_day_work_multiplier_bps INTEGER NOT NULL DEFAULT 10000 CHECK (rest_day_work_multiplier_bps >= 0 AND rest_day_work_multiplier_bps <= 100000)`,
    `ALTER TABLE pay_rate_versions ADD COLUMN rest_day_fixed_bonus_minor INTEGER NOT NULL DEFAULT 0 CHECK (rest_day_fixed_bonus_minor >= 0 AND rest_day_fixed_bonus_minor <= 9007199254740991)`,
    `ALTER TABLE pay_rate_versions ADD COLUMN holiday_ot_stacking TEXT NOT NULL DEFAULT 'STACK' CHECK (holiday_ot_stacking IN ('STACK', 'NO_STACK_USE_HIGHER'))`,
    `ALTER TABLE pay_rate_versions ADD COLUMN auto_shift_ot_enabled INTEGER NOT NULL DEFAULT 1 CHECK (auto_shift_ot_enabled IN (0, 1))`,

    // 2. Day classification & comp-off tracking on shifts
    `ALTER TABLE shifts ADD COLUMN day_classification TEXT NOT NULL DEFAULT 'REGULAR' CHECK (day_classification IN ('REGULAR', 'REST_DAY', 'HOLIDAY', 'WEEKEND'))`,
    `ALTER TABLE shifts ADD COLUMN comp_off_earned_min INTEGER NOT NULL DEFAULT 0 CHECK (comp_off_earned_min >= 0 AND comp_off_earned_min <= 1440)`,

    // 3. Multiple non-overlapping custom overtime entries per shift/day with per-entry override
    `CREATE TABLE IF NOT EXISTS overtime_entries (
      id TEXT PRIMARY KEY NOT NULL,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      shift_id TEXT REFERENCES shifts (id) ON DELETE CASCADE,
      local_date TEXT NOT NULL,
      start_minute_of_day INTEGER CHECK (start_minute_of_day IS NULL OR (start_minute_of_day BETWEEN 0 AND 1439)),
      end_minute_of_day INTEGER CHECK (end_minute_of_day IS NULL OR (end_minute_of_day BETWEEN 1 AND 2880)),
      duration_min INTEGER NOT NULL CHECK (duration_min >= 0 AND duration_min <= 1440),
      status TEXT NOT NULL DEFAULT 'ACTUAL' CHECK (status IN ('PLANNED', 'ACTUAL', 'CANCELLED')),
      rate_mode TEXT CHECK (rate_mode IS NULL OR rate_mode IN ('MULTIPLIER', 'FIXED_HOURLY', 'FIXED_TASK')),
      multiplier_bps INTEGER CHECK (multiplier_bps IS NULL OR (multiplier_bps >= 0 AND multiplier_bps <= 100000)),
      fixed_hourly_rate_minor INTEGER CHECK (fixed_hourly_rate_minor IS NULL OR (fixed_hourly_rate_minor >= 0 AND fixed_hourly_rate_minor <= 9007199254740991)),
      fixed_amount_minor INTEGER CHECK (fixed_amount_minor IS NULL OR (fixed_amount_minor >= 0 AND fixed_amount_minor <= 9007199254740991)),
      is_override INTEGER NOT NULL DEFAULT 0 CHECK (is_override IN (0, 1)),
      applies_on_holiday INTEGER NOT NULL DEFAULT 0 CHECK (applies_on_holiday IN (0, 1)),
      note TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL,
      CHECK (
        start_minute_of_day IS NULL OR end_minute_of_day IS NULL OR end_minute_of_day > start_minute_of_day
      )
    )`,
    `CREATE INDEX IF NOT EXISTS idx_overtime_entries_lookup
     ON overtime_entries (book_id, job_id, local_date)`,
    `CREATE INDEX IF NOT EXISTS idx_overtime_entries_shift
     ON overtime_entries (shift_id)`,

    // 4. Compensatory off-day ledger (earned when working holidays/rest days under COMP_OFF_ONLY)
    `CREATE TABLE IF NOT EXISTS comp_off_ledger (
      id TEXT PRIMARY KEY NOT NULL,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      shift_id TEXT REFERENCES shifts (id) ON DELETE SET NULL,
      leave_event_id TEXT REFERENCES leave_events (id) ON DELETE SET NULL,
      local_date TEXT NOT NULL,
      delta_min INTEGER NOT NULL CHECK (delta_min != 0 AND ABS(delta_min) <= 1440),
      reason TEXT NOT NULL,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_comp_off_ledger_job
     ON comp_off_ledger (book_id, job_id, local_date)`,
  ],
  down: [
    'DROP INDEX IF EXISTS idx_comp_off_ledger_job',
    'DROP TABLE IF EXISTS comp_off_ledger',
    'DROP INDEX IF EXISTS idx_overtime_entries_shift',
    'DROP INDEX IF EXISTS idx_overtime_entries_lookup',
    'DROP TABLE IF EXISTS overtime_entries',
    // SQLite additive columns are forward-only; downgrade of ALTER TABLE columns is intentionally a no-op
    'SELECT 1',
  ],
};
