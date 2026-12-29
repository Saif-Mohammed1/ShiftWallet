import type { Migration } from '../db/migrator';

/**
 * Migration 006 — v0.4.3 Monthly Salary Rest-Day Quota & Absence Divisor Policy.
 *
 * Strictly additive DDL (zero row inserts so fresh scratch databases remain empty for
 * `restoreToNewFile`, and older v0.4.0–v0.4.2 `.swbak` backups restore cleanly into v6).
 *
 * Backward compatibility:
 * - Legacy `pay_rate_versions` rows default to `monthly_absence_divisor_mode = 'EXPECTED_WORK_DAYS'`
 *   and `monthly_rest_days_quota = 4`, preserving exact historical calculations for existing data.
 * - New monthly jobs created from the UI default to `'FIXED_30'` (salary / 30 per unpaid absence
 *   day regardless of 28/30/31-day months) and let the user choose `'CALENDAR_MONTH_DAYS'` or
 *   `'REQUIRED_WORK_DAYS'` (month days minus monthly rest days).
 */
export const migration006MonthlyRules: Migration = {
  version: 6,
  name: '006_v043_monthly_rules',
  up: [
    `ALTER TABLE pay_rate_versions ADD COLUMN monthly_rest_days_quota INTEGER NOT NULL DEFAULT 4 CHECK (monthly_rest_days_quota BETWEEN 0 AND 15)`,
    `ALTER TABLE pay_rate_versions ADD COLUMN monthly_absence_divisor_mode TEXT NOT NULL DEFAULT 'EXPECTED_WORK_DAYS' CHECK (monthly_absence_divisor_mode IN ('FIXED_30', 'CALENDAR_MONTH_DAYS', 'REQUIRED_WORK_DAYS', 'EXPECTED_WORK_DAYS'))`,
  ],
  down: [
    // SQLite additive columns are forward-only; downgrade is intentionally a no-op
    'SELECT 1',
  ],
};
