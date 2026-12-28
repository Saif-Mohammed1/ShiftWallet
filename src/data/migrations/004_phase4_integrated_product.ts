import type { Migration } from '../db/migrator';

/**
 * Migration 004 — Phase 4 Integrated Product:
 * - Bills, Subscriptions & Recurring Schedules (`schedules`, `scheduled_occurrences`) — F13 / T17, T18, T48
 * - Egyptian Gameya Savings Circles (`savings_circles`, `circle_installments`, `circle_payouts`) — F16 / T11
 * - Installment Obligations & Savings Goals (`installment_plans`, `installment_payments`, `savings_goals`, `goal_contributions`)
 * - Work Expense Links (`work_expense_links`) — X03, X06 / T35, T36
 * - Non-Posting Forecast Scenarios (`forecast_scenarios`, `scenario_events`) — X05 / T38
 * - Honest Shift/Bill/Gameya Reminders (`reminders`) — W09 / T40
 */
export const migration004Phase4IntegratedProduct: Migration = {
  version: 4,
  name: '004_phase4_integrated_product',
  up: [
    // 1. Recurring Schedules & Occurrences (F13 / T17, T18, T48)
    `CREATE TABLE schedules (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('EXPENSE', 'INCOME', 'TRANSFER')),
      frequency TEXT NOT NULL CHECK (frequency IN ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY')),
      interval_count INTEGER NOT NULL DEFAULT 1 CHECK (interval_count >= 1 AND interval_count <= 365),
      anchor_date TEXT NOT NULL,
      next_due_date TEXT NOT NULL,
      end_date TEXT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      source_account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      destination_account_id TEXT REFERENCES accounts (id) ON DELETE RESTRICT,
      category_id TEXT REFERENCES categories (id) ON DELETE RESTRICT,
      auto_post INTEGER NOT NULL DEFAULT 0 CHECK (auto_post IN (0, 1)),
      note TEXT,
      archived_at_utc TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL,
      CHECK (end_date IS NULL OR end_date >= anchor_date)
    )`,
    `CREATE INDEX idx_schedules_book_due ON schedules (book_id, archived_at_utc, next_due_date)`,

    `CREATE TABLE scheduled_occurrences (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules (id) ON DELETE RESTRICT,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      occurrence_date TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      status TEXT NOT NULL CHECK (status IN ('PLANNED', 'POSTED', 'SKIPPED', 'CANCELLED')),
      transaction_id TEXT UNIQUE REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      posted_at_utc TEXT,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      UNIQUE (schedule_id, occurrence_date)
    )`,
    `CREATE INDEX idx_sched_occ_book_status ON scheduled_occurrences (book_id, status, occurrence_date)`,

    // 2. Egyptian Gameya Savings Circles (F16 / T11)
    `CREATE TABLE savings_circles (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      organizer_name TEXT,
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      installment_minor INTEGER NOT NULL CHECK (installment_minor > 0 AND installment_minor <= 9007199254740991),
      total_installments INTEGER NOT NULL CHECK (total_installments >= 2 AND total_installments <= 120),
      my_turn_index INTEGER NOT NULL CHECK (my_turn_index >= 1 AND my_turn_index <= total_installments),
      frequency TEXT NOT NULL DEFAULT 'MONTHLY' CHECK (frequency IN ('WEEKLY', 'MONTHLY')),
      start_date TEXT NOT NULL,
      payout_expected_date TEXT NOT NULL,
      receivable_account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      liability_account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_circles_book_status ON savings_circles (book_id, status)`,

    `CREATE TABLE circle_installments (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL REFERENCES savings_circles (id) ON DELETE RESTRICT,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      turn_number INTEGER NOT NULL CHECK (turn_number >= 1),
      due_date TEXT NOT NULL,
      expected_minor INTEGER NOT NULL CHECK (expected_minor > 0 AND expected_minor <= 9007199254740991),
      paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0 AND paid_minor <= expected_minor),
      status TEXT NOT NULL CHECK (status IN ('PENDING', 'PARTIAL', 'PAID', 'MISSED')),
      transaction_id TEXT UNIQUE REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      paid_at_utc TEXT,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      UNIQUE (circle_id, turn_number)
    )`,
    `CREATE INDEX idx_circle_inst_circle ON circle_installments (circle_id, turn_number)`,

    `CREATE TABLE circle_payouts (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL UNIQUE REFERENCES savings_circles (id) ON DELETE RESTRICT,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      payout_date TEXT NOT NULL,
      gross_payout_minor INTEGER NOT NULL CHECK (gross_payout_minor > 0 AND gross_payout_minor <= 9007199254740991),
      recovered_right_minor INTEGER NOT NULL CHECK (recovered_right_minor >= 0),
      new_obligation_minor INTEGER NOT NULL CHECK (new_obligation_minor >= 0),
      fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
      deposit_account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      transaction_id TEXT NOT NULL UNIQUE REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      CHECK (recovered_right_minor + new_obligation_minor = gross_payout_minor)
    )`,
    `CREATE TRIGGER circle_payouts_no_update
      BEFORE UPDATE ON circle_payouts
      BEGIN
        SELECT RAISE(ABORT, 'circle_payouts is append-only; use a reversing journal entry instead');
      END`,
    `CREATE TRIGGER circle_payouts_no_delete
      BEFORE DELETE ON circle_payouts
      BEGIN
        SELECT RAISE(ABORT, 'circle_payouts is append-only and cannot be deleted');
      END`,

    // 3. Installments & Obligations
    `CREATE TABLE installment_plans (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      creditor_name TEXT,
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      principal_minor INTEGER NOT NULL CHECK (principal_minor > 0 AND principal_minor <= 9007199254740991),
      fee_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (fee_total_minor >= 0),
      total_installments INTEGER NOT NULL CHECK (total_installments >= 1 AND total_installments <= 240),
      installment_minor INTEGER NOT NULL CHECK (installment_minor > 0),
      start_date TEXT NOT NULL,
      liability_account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'PAID_OFF', 'CANCELLED')),
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,

    `CREATE TABLE installment_payments (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL REFERENCES installment_plans (id) ON DELETE RESTRICT,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      installment_number INTEGER NOT NULL CHECK (installment_number >= 1),
      due_date TEXT NOT NULL,
      principal_minor INTEGER NOT NULL CHECK (principal_minor > 0),
      fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
      status TEXT NOT NULL CHECK (status IN ('PENDING', 'PAID', 'OVERDUE')),
      transaction_id TEXT UNIQUE REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      paid_at_utc TEXT,
      created_at_utc TEXT NOT NULL,
      UNIQUE (plan_id, installment_number)
    )`,

    // 4. Savings Goals & Append-Only Contributions
    `CREATE TABLE savings_goals (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      target_minor INTEGER NOT NULL CHECK (target_minor > 0 AND target_minor <= 9007199254740991),
      target_date TEXT,
      savings_account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'ACHIEVED', 'ARCHIVED')),
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,

    `CREATE TABLE goal_contributions (
      id TEXT PRIMARY KEY,
      goal_id TEXT NOT NULL REFERENCES savings_goals (id) ON DELETE RESTRICT,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      transaction_id TEXT NOT NULL UNIQUE REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      local_date TEXT NOT NULL,
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE TRIGGER goal_contributions_no_update
      BEFORE UPDATE ON goal_contributions
      BEGIN
        SELECT RAISE(ABORT, 'goal_contributions is append-only');
      END`,
    `CREATE TRIGGER goal_contributions_no_delete
      BEFORE DELETE ON goal_contributions
      BEGIN
        SELECT RAISE(ABORT, 'goal_contributions is append-only');
      END`,

    // 5. Work Expense Links (X03, X06 / T35, T36 — zero double counting!)
    `CREATE TABLE work_expense_links (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      transaction_id TEXT NOT NULL REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE RESTRICT,
      shift_id TEXT REFERENCES shifts (id) ON DELETE RESTRICT,
      pay_period_id TEXT REFERENCES pay_periods (id) ON DELETE RESTRICT,
      expense_kind TEXT NOT NULL CHECK (expense_kind IN ('COMMUTE', 'FOOD', 'TOOLS', 'UNIFORM', 'OTHER')),
      allocated_minor INTEGER NOT NULL CHECK (allocated_minor > 0 AND allocated_minor <= 9007199254740991),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_work_exp_job ON work_expense_links (job_id, shift_id)`,
    `CREATE INDEX idx_work_exp_txn ON work_expense_links (transaction_id)`,

    // 6. Non-Posting Forecast Scenarios (X05 / T38)
    `CREATE TABLE forecast_scenarios (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      include_uncertain INTEGER NOT NULL DEFAULT 0 CHECK (include_uncertain IN (0, 1)),
      horizon_days INTEGER NOT NULL DEFAULT 30 CHECK (horizon_days BETWEEN 1 AND 365),
      note TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    )`,

    `CREATE TABLE scenario_events (
      id TEXT PRIMARY KEY,
      scenario_id TEXT NOT NULL REFERENCES forecast_scenarios (id) ON DELETE CASCADE,
      event_date TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('INFLOW', 'OUTFLOW')),
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      label TEXT NOT NULL,
      confidence TEXT NOT NULL DEFAULT 'EXPECTED' CHECK (confidence IN ('CONFIRMED', 'EXPECTED', 'UNCERTAIN')),
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_scenario_events_sc ON scenario_events (scenario_id, event_date)`,

    // 7. Honest Shift/Bill/Gameya/Installment Reminders (W09 / T40)
    `CREATE TABLE reminders (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      target_type TEXT NOT NULL CHECK (target_type IN ('SHIFT', 'BILL', 'GAMEYA', 'INSTALLMENT', 'CUSTOM')),
      target_id TEXT,
      title_en TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      remind_at_utc TEXT NOT NULL,
      local_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('SCHEDULED', 'PERMISSION_DENIED', 'DISMISSED', 'TRIGGERED')),
      os_notification_id TEXT,
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_reminders_book_date ON reminders (book_id, status, local_date)`,
  ],
  down: [
    'DROP TABLE IF EXISTS reminders',
    'DROP TABLE IF EXISTS scenario_events',
    'DROP TABLE IF EXISTS forecast_scenarios',
    'DROP TABLE IF EXISTS work_expense_links',
    'DROP TRIGGER IF EXISTS goal_contributions_no_delete',
    'DROP TRIGGER IF EXISTS goal_contributions_no_update',
    'DROP TABLE IF EXISTS goal_contributions',
    'DROP TABLE IF EXISTS savings_goals',
    'DROP TABLE IF EXISTS installment_payments',
    'DROP TABLE IF EXISTS installment_plans',
    'DROP TRIGGER IF EXISTS circle_payouts_no_delete',
    'DROP TRIGGER IF EXISTS circle_payouts_no_update',
    'DROP TABLE IF EXISTS circle_payouts',
    'DROP TABLE IF EXISTS circle_installments',
    'DROP TABLE IF EXISTS savings_circles',
    'DROP TABLE IF EXISTS scheduled_occurrences',
    'DROP TABLE IF EXISTS schedules',
  ],
};
