import type { Migration } from '../db/migrator';

/**
 * Migration 003 — Phase 3 Work Core (Jobs, Employers, Shift Templates, Rotation Patterns,
 * Overnight/DST Shifts & Breaks, Leaves/Absences, Effective-Dated Pay Rate Versions,
 * Pay Periods, Adjustments, and Idempotent Cash-Basis Pay Receipts + Allocations).
 *
 * Enforces:
 * - Strict integer minutes & safe integer minor units on all work & payroll tables
 * - DB-level guard preventing `COMPLETED` shifts without both `actual_start_utc` and `actual_end_utc` (T24)
 * - Append-only triggers on `pay_rate_versions` (no delete), `pay_period_adjustments`, `pay_receipts`,
 *   and `pay_allocations` so historical payroll & ledger receipts are immutable
 * - UNIQUE `(book_id, idempotency_key)` and UNIQUE `transaction_id` on `pay_receipts` to guarantee
 *   zero duplicate salary receipts or double-counted ledger entries (T32, T33, T34)
 */
export const migration003Phase3WorkCore: Migration = {
  version: 3,
  name: '003_phase3_work_core',
  up: [
    // 1. Jobs & Employers (W01)
    `CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      employer_name TEXT NOT NULL,
      workplace_name TEXT,
      contract_type TEXT NOT NULL CHECK (contract_type IN ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'FREELANCE', 'MIXED')),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
      color_hex TEXT NOT NULL DEFAULT '#6D28D9',
      icon_glyph TEXT NOT NULL DEFAULT '◷',
      default_pay_period_kind TEXT NOT NULL DEFAULT 'MONTHLY' CHECK (
        default_pay_period_kind IN ('WEEKLY', 'BIWEEKLY', 'SEMIMONTHLY', 'MONTHLY', 'CUSTOM')
      ),
      cutoff_day INTEGER NOT NULL DEFAULT 1 CHECK (cutoff_day BETWEEN 1 AND 31),
      note TEXT,
      archived_at_utc TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_jobs_book_archived ON jobs (book_id, archived_at_utc)`,

    // 2. Effective-dated Pay Rate Versions (W12, W13, T28-T31)
    `CREATE TABLE pay_rate_versions (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      version_number INTEGER NOT NULL CHECK (version_number >= 1),
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      wage_mode TEXT NOT NULL CHECK (wage_mode IN ('HOURLY', 'DAILY', 'MONTHLY', 'MIXED')),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      base_rate_minor INTEGER NOT NULL CHECK (base_rate_minor >= 0 AND base_rate_minor <= 9007199254740991),
      monthly_salary_minor INTEGER CHECK (
        monthly_salary_minor IS NULL OR (monthly_salary_minor >= 0 AND monthly_salary_minor <= 9007199254740991)
      ),
      daily_standard_min INTEGER NOT NULL DEFAULT 480 CHECK (daily_standard_min > 0 AND daily_standard_min <= 1440),
      weekly_standard_min INTEGER NOT NULL DEFAULT 2400 CHECK (weekly_standard_min > 0 AND weekly_standard_min <= 10080),
      expected_work_days_per_period INTEGER NOT NULL DEFAULT 22 CHECK (expected_work_days_per_period BETWEEN 1 AND 31),
      prorate_fixed_salary INTEGER NOT NULL DEFAULT 0 CHECK (prorate_fixed_salary IN (0, 1)),
      overtime_policy_json TEXT NOT NULL,
      allowances_json TEXT NOT NULL DEFAULT '[]',
      deductions_json TEXT NOT NULL DEFAULT '[]',
      note TEXT,
      created_at_utc TEXT NOT NULL,
      UNIQUE (job_id, version_number),
      CHECK (effective_to IS NULL OR effective_to >= effective_from)
    )`,
    `CREATE INDEX idx_pay_rates_job_effective ON pay_rate_versions (job_id, effective_from DESC)`,
    `CREATE TRIGGER pay_rate_versions_no_delete
      BEFORE DELETE ON pay_rate_versions
      BEGIN
        SELECT RAISE(ABORT, 'pay_rate_versions is historical and cannot be deleted');
      END`,

    // 3. Shift Templates (W02)
    `CREATE TABLE shift_templates (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      abbreviation TEXT NOT NULL,
      color_hex TEXT NOT NULL DEFAULT '#0F766E',
      icon_glyph TEXT NOT NULL DEFAULT '☀',
      start_local_min INTEGER NOT NULL CHECK (start_local_min BETWEEN 0 AND 1439),
      duration_min INTEGER NOT NULL CHECK (duration_min > 0 AND duration_min <= 1440),
      unpaid_break_min INTEGER NOT NULL DEFAULT 0 CHECK (unpaid_break_min >= 0 AND unpaid_break_min < duration_min),
      paid_break_min INTEGER NOT NULL DEFAULT 0 CHECK (paid_break_min >= 0 AND paid_break_min <= duration_min),
      is_off_day INTEGER NOT NULL DEFAULT 0 CHECK (is_off_day IN (0, 1)),
      default_note TEXT,
      archived_at_utc TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_shift_templates_job ON shift_templates (job_id, archived_at_utc)`,

    // 4. Rotation Patterns (W05, T26, T27)
    `CREATE TABLE rotation_patterns (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      anchor_date TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT,
      is_temporary INTEGER NOT NULL DEFAULT 0 CHECK (is_temporary IN (0, 1)),
      sequence_json TEXT NOT NULL,
      archived_at_utc TEXT,
      created_at_utc TEXT NOT NULL,
      CHECK (end_date IS NULL OR end_date >= start_date)
    )`,
    `CREATE INDEX idx_rotations_job ON rotation_patterns (job_id, archived_at_utc)`,

    // 5. Shifts (W04, W06, W07, W08, T23-T27, T32)
    `CREATE TABLE shifts (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      template_id TEXT REFERENCES shift_templates (id) ON DELETE RESTRICT,
      rotation_pattern_id TEXT REFERENCES rotation_patterns (id) ON DELETE RESTRICT,
      occurrence_key TEXT,
      local_date TEXT NOT NULL,
      timezone TEXT NOT NULL,
      planned_start_utc TEXT NOT NULL,
      planned_end_utc TEXT NOT NULL,
      planned_duration_min INTEGER NOT NULL CHECK (planned_duration_min > 0),
      planned_unpaid_break_min INTEGER NOT NULL DEFAULT 0 CHECK (
        planned_unpaid_break_min >= 0 AND planned_unpaid_break_min <= planned_duration_min
      ),
      planned_paid_break_min INTEGER NOT NULL DEFAULT 0 CHECK (
        planned_paid_break_min >= 0 AND planned_paid_break_min <= planned_duration_min
      ),
      actual_start_utc TEXT,
      actual_end_utc TEXT,
      actual_duration_min INTEGER CHECK (actual_duration_min IS NULL OR actual_duration_min > 0),
      actual_unpaid_break_min INTEGER CHECK (actual_unpaid_break_min IS NULL OR actual_unpaid_break_min >= 0),
      actual_paid_break_min INTEGER CHECK (actual_paid_break_min IS NULL OR actual_paid_break_min >= 0),
      status TEXT NOT NULL CHECK (
        status IN ('PLANNED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'MISSED')
      ),
      is_exception INTEGER NOT NULL DEFAULT 0 CHECK (is_exception IN (0, 1)),
      overlap_acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (overlap_acknowledged IN (0, 1)),
      overlap_reason TEXT,
      is_holiday INTEGER NOT NULL DEFAULT 0 CHECK (is_holiday IN (0, 1)),
      custom_color_hex TEXT,
      custom_label TEXT,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL,
      CHECK (status != 'COMPLETED' OR (actual_start_utc IS NOT NULL AND actual_end_utc IS NOT NULL AND actual_duration_min IS NOT NULL))
    )`,
    `CREATE UNIQUE INDEX idx_shifts_rotation_occurrence ON shifts (rotation_pattern_id, occurrence_key) WHERE rotation_pattern_id IS NOT NULL AND occurrence_key IS NOT NULL`,
    `CREATE INDEX idx_shifts_book_date ON shifts (book_id, local_date, job_id)`,
    `CREATE INDEX idx_shifts_job_date ON shifts (job_id, local_date)`,

    // 6. Shift Breaks (W08, T24)
    `CREATE TABLE shift_breaks (
      id TEXT PRIMARY KEY,
      shift_id TEXT NOT NULL REFERENCES shifts (id) ON DELETE RESTRICT,
      kind TEXT NOT NULL CHECK (kind IN ('PLANNED', 'ACTUAL')),
      start_utc TEXT NOT NULL,
      end_utc TEXT NOT NULL,
      duration_min INTEGER NOT NULL CHECK (duration_min > 0),
      is_paid INTEGER NOT NULL DEFAULT 0 CHECK (is_paid IN (0, 1)),
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_shift_breaks_shift ON shift_breaks (shift_id, kind, start_utc)`,

    // 7. Leave Types & Leave / Absence Events (W10, W13-W14)
    `CREATE TABLE leave_types (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      code TEXT NOT NULL CHECK (code IN ('ANNUAL', 'SICK', 'UNPAID', 'COMPENSATORY', 'PUBLIC_HOLIDAY', 'CUSTOM')),
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      is_paid INTEGER NOT NULL DEFAULT 1 CHECK (is_paid IN (0, 1)),
      pay_factor_bps INTEGER NOT NULL DEFAULT 10000 CHECK (pay_factor_bps BETWEEN 0 AND 20000),
      annual_quota_min INTEGER NOT NULL DEFAULT 0 CHECK (annual_quota_min >= 0),
      created_at_utc TEXT NOT NULL,
      UNIQUE (job_id, code, name_en)
    )`,

    `CREATE TABLE leave_events (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      leave_type_id TEXT NOT NULL REFERENCES leave_types (id) ON DELETE RESTRICT,
      local_date TEXT NOT NULL,
      minutes INTEGER NOT NULL CHECK (minutes > 0 AND minutes <= 1440),
      status TEXT NOT NULL CHECK (status IN ('PLANNED', 'APPROVED', 'TAKEN', 'CANCELLED')),
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_leave_events_job_date ON leave_events (job_id, local_date)`,

    // 8. Pay Periods & Append-Only Adjustments (W12, W14, T30-T34, T50)
    `CREATE TABLE pay_periods (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      period_kind TEXT NOT NULL CHECK (
        period_kind IN ('WEEKLY', 'BIWEEKLY', 'SEMIMONTHLY', 'MONTHLY', 'CUSTOM')
      ),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      status TEXT NOT NULL CHECK (status IN ('OPEN', 'FINALIZED')),
      expected_gross_minor INTEGER NOT NULL DEFAULT 0 CHECK (ABS(expected_gross_minor) <= 9007199254740991),
      earned_gross_minor INTEGER NOT NULL DEFAULT 0 CHECK (ABS(earned_gross_minor) <= 9007199254740991),
      allowances_minor INTEGER NOT NULL DEFAULT 0 CHECK (ABS(allowances_minor) <= 9007199254740991),
      bonuses_minor INTEGER NOT NULL DEFAULT 0 CHECK (ABS(bonuses_minor) <= 9007199254740991),
      deductions_minor INTEGER NOT NULL DEFAULT 0 CHECK (ABS(deductions_minor) <= 9007199254740991),
      earned_net_minor INTEGER NOT NULL DEFAULT 0 CHECK (ABS(earned_net_minor) <= 9007199254740991),
      finalized_net_minor INTEGER CHECK (
        finalized_net_minor IS NULL OR ABS(finalized_net_minor) <= 9007199254740991
      ),
      finalized_at_utc TEXT,
      finalized_rule_snapshot_json TEXT,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL,
      CHECK (end_date >= start_date)
    )`,
    `CREATE INDEX idx_pay_periods_job_dates ON pay_periods (job_id, start_date DESC, end_date DESC)`,

    `CREATE TABLE pay_period_adjustments (
      id TEXT PRIMARY KEY,
      pay_period_id TEXT NOT NULL REFERENCES pay_periods (id) ON DELETE RESTRICT,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      kind TEXT NOT NULL CHECK (
        kind IN ('ALLOWANCE', 'BONUS', 'TIPS', 'COMMISSION', 'EXTRA_WORK', 'DEDUCTION', 'CORRECTION')
      ),
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      label TEXT NOT NULL,
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_pay_adjustments_period ON pay_period_adjustments (pay_period_id, created_at_utc)`,
    `CREATE TRIGGER pay_period_adjustments_no_update
      BEFORE UPDATE ON pay_period_adjustments
      BEGIN
        SELECT RAISE(ABORT, 'pay_period_adjustments is append-only; add a CORRECTION entry instead');
      END`,
    `CREATE TRIGGER pay_period_adjustments_no_delete
      BEFORE DELETE ON pay_period_adjustments
      BEGIN
        SELECT RAISE(ABORT, 'pay_period_adjustments is append-only and cannot be deleted');
      END`,

    // 9. Pay Receipts & Allocations — 1:1 with Finance Ledger Journal (X02, T32, T33, T34, T50)
    `CREATE TABLE pay_receipts (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      receipt_kind TEXT NOT NULL CHECK (receipt_kind IN ('SALARY', 'ADVANCE', 'PARTIAL', 'BONUS', 'REFUND_OVERPAYMENT')),
      idempotency_key TEXT NOT NULL,
      transaction_id TEXT NOT NULL UNIQUE REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      local_date TEXT NOT NULL,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      UNIQUE (book_id, idempotency_key)
    )`,
    `CREATE INDEX idx_pay_receipts_job_date ON pay_receipts (job_id, local_date DESC)`,
    `CREATE TRIGGER pay_receipts_no_update
      BEFORE UPDATE ON pay_receipts
      BEGIN
        SELECT RAISE(ABORT, 'pay_receipts is append-only; use a reversing journal entry instead');
      END`,
    `CREATE TRIGGER pay_receipts_no_delete
      BEFORE DELETE ON pay_receipts
      BEGIN
        SELECT RAISE(ABORT, 'pay_receipts is append-only and cannot be deleted');
      END`,

    `CREATE TABLE pay_allocations (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL REFERENCES pay_receipts (id) ON DELETE RESTRICT,
      pay_period_id TEXT NOT NULL REFERENCES pay_periods (id) ON DELETE RESTRICT,
      allocated_minor INTEGER NOT NULL CHECK (allocated_minor > 0 AND allocated_minor <= 9007199254740991),
      created_at_utc TEXT NOT NULL,
      UNIQUE (receipt_id, pay_period_id)
    )`,
    `CREATE INDEX idx_pay_allocations_period ON pay_allocations (pay_period_id)`,
    `CREATE TRIGGER pay_allocations_no_update
      BEFORE UPDATE ON pay_allocations
      BEGIN
        SELECT RAISE(ABORT, 'pay_allocations is append-only');
      END`,
    `CREATE TRIGGER pay_allocations_no_delete
      BEFORE DELETE ON pay_allocations
      BEGIN
        SELECT RAISE(ABORT, 'pay_allocations is append-only');
      END`,
  ],
  down: [
    'DROP TRIGGER IF EXISTS pay_allocations_no_delete',
    'DROP TRIGGER IF EXISTS pay_allocations_no_update',
    'DROP TABLE IF EXISTS pay_allocations',
    'DROP TRIGGER IF EXISTS pay_receipts_no_delete',
    'DROP TRIGGER IF EXISTS pay_receipts_no_update',
    'DROP TABLE IF EXISTS pay_receipts',
    'DROP TRIGGER IF EXISTS pay_period_adjustments_no_delete',
    'DROP TRIGGER IF EXISTS pay_period_adjustments_no_update',
    'DROP TABLE IF EXISTS pay_period_adjustments',
    'DROP TABLE IF EXISTS pay_periods',
    'DROP TABLE IF EXISTS leave_events',
    'DROP TABLE IF EXISTS leave_types',
    'DROP TABLE IF EXISTS shift_breaks',
    'DROP TABLE IF EXISTS shifts',
    'DROP TABLE IF EXISTS rotation_patterns',
    'DROP TABLE IF EXISTS shift_templates',
    'DROP TRIGGER IF EXISTS pay_rate_versions_no_delete',
    'DROP TABLE IF EXISTS pay_rate_versions',
    'DROP TABLE IF EXISTS jobs',
  ],
};
