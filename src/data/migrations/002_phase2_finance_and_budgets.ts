import type { Migration } from '../db/migrator';

/**
 * Migration 002 — Phase 2 Finance Safety, People/IOUs, Refunds/Holds, Reconciliation, Budgets, and Import Audit.
 *
 * Enforces:
 * - Append-only `debt_events` triggers (`debt_events_no_update`, `debt_events_no_delete`)
 * - Positive safe-integer minor units on holds, debt events, and budgets
 * - Strict FK integrity (`ON DELETE RESTRICT`) linking sessions/holds/debt events to posted transactions
 */
export const migration002Phase2FinanceAndBudgets: Migration = {
  version: 2,
  name: '002_phase2_finance_and_budgets',
  up: [
    // 1. Reconciliation sessions (F07 / T14)
    `CREATE TABLE reconciliation_sessions (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      as_of_date TEXT NOT NULL,
      ledger_balance_minor INTEGER NOT NULL CHECK (ABS(ledger_balance_minor) <= 9007199254740991),
      actual_balance_minor INTEGER NOT NULL CHECK (ABS(actual_balance_minor) <= 9007199254740991),
      difference_minor INTEGER NOT NULL CHECK (ABS(difference_minor) <= 9007199254740991),
      status TEXT NOT NULL CHECK (status IN ('OPEN', 'INVESTIGATING', 'RECONCILED', 'CANCELLED')),
      adjustment_transaction_id TEXT REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      completed_at_utc TEXT
    )`,
    `CREATE INDEX idx_recon_book_acct ON reconciliation_sessions (book_id, account_id, created_at_utc DESC)`,

    // 2. Pending holds (F09 / T10 — reduces available balance without changing posted balance)
    `CREATE TABLE holds (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      status TEXT NOT NULL CHECK (status IN ('PENDING', 'RELEASED', 'CAPTURED')),
      captured_transaction_id TEXT REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      note TEXT,
      placed_at_utc TEXT NOT NULL,
      resolved_at_utc TEXT
    )`,
    `CREATE INDEX idx_holds_book_acct_status ON holds (book_id, account_id, status)`,

    // 3. People debt agreements & append-only debt events (F06 / T05-T08)
    `CREATE TABLE debt_agreements (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      person_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
      direction TEXT NOT NULL CHECK (direction IN ('RECEIVABLE', 'LIABILITY')),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      note TEXT,
      created_at_utc TEXT NOT NULL,
      closed_at_utc TEXT,
      UNIQUE (book_id, person_id, direction, currency_code)
    )`,
    `CREATE INDEX idx_debt_agreements_person ON debt_agreements (book_id, person_id)`,

    `CREATE TABLE debt_events (
      id TEXT PRIMARY KEY,
      agreement_id TEXT NOT NULL REFERENCES debt_agreements (id) ON DELETE RESTRICT,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      person_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
      event_type TEXT NOT NULL CHECK (
        event_type IN ('LEND', 'RECOVER', 'BORROW', 'REPAY', 'OFFSET', 'SHARED_BILL_RECEIVABLE')
      ),
      transaction_id TEXT NOT NULL REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      consent_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (consent_confirmed IN (0, 1)),
      local_date TEXT NOT NULL,
      note TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_debt_events_person_date ON debt_events (book_id, person_id, local_date DESC)`,

    `CREATE TRIGGER debt_events_no_update
      BEFORE UPDATE ON debt_events
      BEGIN
        SELECT RAISE(ABORT, 'debt_events is append-only; use a reversing journal entry instead');
      END`,
    `CREATE TRIGGER debt_events_no_delete
      BEFORE DELETE ON debt_events
      BEGIN
        SELECT RAISE(ABORT, 'debt_events is append-only and cannot be deleted');
      END`,

    // 4. Budgets & per-category allocations (F12 / T57)
    `CREATE TABLE budgets (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      period_kind TEXT NOT NULL CHECK (period_kind IN ('MONTHLY', 'WEEKLY', 'CUSTOM')),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      limit_minor INTEGER NOT NULL CHECK (limit_minor > 0 AND limit_minor <= 9007199254740991),
      category_id TEXT REFERENCES categories (id) ON DELETE RESTRICT,
      alert_threshold_pct INTEGER NOT NULL DEFAULT 80 CHECK (alert_threshold_pct BETWEEN 1 AND 100),
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT,
      CHECK (end_date >= start_date)
    )`,
    `CREATE INDEX idx_budgets_book_period ON budgets (book_id, archived_at_utc, start_date, end_date)`,

    `CREATE TABLE budget_allocations (
      id TEXT PRIMARY KEY,
      budget_id TEXT NOT NULL REFERENCES budgets (id) ON DELETE RESTRICT,
      category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
      limit_minor INTEGER NOT NULL CHECK (limit_minor > 0 AND limit_minor <= 9007199254740991),
      UNIQUE (budget_id, category_id)
    )`,

    // 5. Import batches & quarantine tracking (Sec 9 readiness)
    `CREATE TABLE import_batches (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      source_format TEXT NOT NULL,
      source_name TEXT NOT NULL,
      file_sha256 TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PREVIEW', 'APPLIED', 'FAILED', 'ROLLED_BACK')),
      row_count INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
      created_at_utc TEXT NOT NULL
    )`,

    `CREATE TABLE import_items (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL REFERENCES import_batches (id) ON DELETE RESTRICT,
      external_key TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('IMPORTED', 'DUPLICATE', 'QUARANTINED')),
      transaction_id TEXT REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      reason TEXT,
      created_at_utc TEXT NOT NULL,
      UNIQUE (batch_id, external_key)
    )`,
  ],
  down: [
    'DROP TABLE IF EXISTS import_items',
    'DROP TABLE IF EXISTS import_batches',
    'DROP TABLE IF EXISTS budget_allocations',
    'DROP TABLE IF EXISTS budgets',
    'DROP TRIGGER IF EXISTS debt_events_no_delete',
    'DROP TRIGGER IF EXISTS debt_events_no_update',
    'DROP TABLE IF EXISTS debt_events',
    'DROP TABLE IF EXISTS debt_agreements',
    'DROP TABLE IF EXISTS holds',
    'DROP TABLE IF EXISTS reconciliation_sessions',
  ],
};
