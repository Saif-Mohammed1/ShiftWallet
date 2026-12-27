import type { Migration } from '../db/migrator';

/**
 * Migration 001 — ShiftWallet Foundation & Double-Entry Ledger Core.
 *
 * Enforces:
 * - Immutable `database_identity` (REAL vs SYNTHETIC isolation, ADR-007)
 * - Append-only `schema_migration`, `journal_postings`, and `audit_events`
 * - Immutable posted `journal_entries` (only POSTED -> REVERSED transition allowed)
 * - Strict integer minor-unit safe bounds (`ABS(amount) <= 9007199254740991`)
 * - Foreign-key protection preventing deletion of accounts/categories with history
 */
export const migration001FoundationLedger: Migration = {
  version: 1,
  name: '001_foundation_ledger',
  up: [
    // 1. Governance & Identity
    `CREATE TABLE database_identity (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      kind TEXT NOT NULL CHECK (kind IN ('REAL', 'SYNTHETIC')),
      app_schema_family TEXT NOT NULL,
      created_at_utc TEXT NOT NULL,
      origin_note TEXT NOT NULL
    )`,

    `CREATE TABLE schema_migration (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at_utc TEXT NOT NULL
    )`,

    `CREATE TABLE app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    )`,

    // 2. Books & Currencies
    `CREATE TABLE books (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      reporting_currency TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
      period_start_day INTEGER NOT NULL DEFAULT 1 CHECK (period_start_day BETWEEN 1 AND 28),
      is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT
    )`,
    `CREATE INDEX idx_books_default ON books (is_default, archived_at_utc)`,

    `CREATE TABLE currencies (
      code TEXT PRIMARY KEY,
      minor_unit INTEGER NOT NULL CHECK (minor_unit BETWEEN 0 AND 4),
      symbol TEXT NOT NULL,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL
    )`,

    `CREATE TABLE fx_rates (
      id TEXT PRIMARY KEY,
      base_currency TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      quote_currency TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      rate_decimal TEXT NOT NULL,
      effective_date TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at_utc TEXT NOT NULL,
      CHECK (base_currency <> quote_currency)
    )`,
    `CREATE INDEX idx_fx_pair_date ON fx_rates (base_currency, quote_currency, effective_date DESC)`,

    // 3. Chart of Accounts, Categories, Tags & Dimensions
    `CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      parent_id TEXT REFERENCES accounts (id) ON DELETE RESTRICT,
      system_role TEXT CHECK (
        system_role IS NULL OR system_role IN (
          'OPENING_EQUITY',
          'EXPENSE_CONTROL',
          'INCOME_CONTROL',
          'FX_CLEARING',
          'ADJUSTMENT_EQUITY'
        )
      ),
      account_class TEXT NOT NULL CHECK (account_class IN ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE')),
      sub_type TEXT NOT NULL CHECK (
        sub_type IN (
          'CASH',
          'BANK',
          'CARD',
          'EWALLET',
          'SAVINGS',
          'RECEIVABLE',
          'LIABILITY',
          'CUSTODY',
          'RESTRICTED_REWARDS',
          'SYSTEM'
        )
      ),
      liquidity_class TEXT NOT NULL CHECK (
        liquidity_class IN (
          'LIQUID',
          'ALLOCATED_SAVINGS',
          'RECEIVABLE',
          'LIABILITY',
          'CUSTODY',
          'RESTRICTED',
          'SYSTEM'
        )
      ),
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      include_in_net_worth INTEGER NOT NULL DEFAULT 1 CHECK (include_in_net_worth IN (0, 1)),
      is_hidden INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT
    )`,
    `CREATE INDEX idx_accounts_book_class ON accounts (book_id, account_class, archived_at_utc)`,
    `CREATE UNIQUE INDEX ux_accounts_system_role ON accounts (book_id, system_role, currency_code) WHERE system_role IS NOT NULL`,

    `CREATE TABLE categories (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      parent_id TEXT REFERENCES categories (id) ON DELETE RESTRICT,
      kind TEXT NOT NULL CHECK (kind IN ('EXPENSE', 'INCOME')),
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      legacy_alias TEXT,
      icon TEXT,
      color TEXT,
      is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT
    )`,
    `CREATE INDEX idx_categories_book_kind ON categories (book_id, kind, parent_id)`,
    `CREATE INDEX idx_categories_alias ON categories (book_id, legacy_alias)`,

    `CREATE TABLE tags (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      normalized_key TEXT NOT NULL,
      color TEXT,
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT,
      UNIQUE (book_id, normalized_key)
    )`,

    `CREATE TABLE people (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      role_hint TEXT,
      legacy_alias TEXT,
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT
    )`,
    `CREATE INDEX idx_people_book_norm ON people (book_id, normalized_name)`,

    `CREATE TABLE merchants (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT
    )`,
    `CREATE INDEX idx_merchants_book_norm ON merchants (book_id, normalized_name)`,

    `CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT
    )`,
    `CREATE INDEX idx_projects_book_norm ON projects (book_id, normalized_name)`,

    // 4. Financial Transactions & Balanced Double-Entry Journal
    `CREATE TABLE financial_transactions (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      kind TEXT NOT NULL CHECK (
        kind IN (
          'OPENING',
          'EXPENSE',
          'INCOME',
          'TRANSFER',
          'ADJUSTMENT',
          'REVERSAL',
          'DEBT_EVENT',
          'GAMEYA_EVENT',
          'REFUND',
          'PAY_RECEIPT'
        )
      ),
      status TEXT NOT NULL CHECK (status IN ('POSTED', 'REVERSED', 'VOIDED')),
      local_date TEXT NOT NULL,
      occurred_at_utc TEXT NOT NULL,
      timezone TEXT NOT NULL,
      primary_currency TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      total_amount_minor INTEGER NOT NULL CHECK (total_amount_minor >= 0 AND total_amount_minor <= 9007199254740991),
      payee_id TEXT REFERENCES people (id) ON DELETE RESTRICT,
      merchant_id TEXT REFERENCES merchants (id) ON DELETE RESTRICT,
      project_id TEXT REFERENCES projects (id) ON DELETE RESTRICT,
      note TEXT,
      normalized_note TEXT,
      source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'IMPORT', 'PAYROLL', 'SCHEDULE')),
      external_key TEXT,
      reversal_of_id TEXT REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      refund_of_id TEXT REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
      is_reconciled INTEGER NOT NULL DEFAULT 0 CHECK (is_reconciled IN (0, 1)),
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_ft_book_date ON financial_transactions (book_id, local_date DESC)`,
    `CREATE INDEX idx_ft_reversal ON financial_transactions (reversal_of_id)`,
    `CREATE INDEX idx_ft_refund ON financial_transactions (refund_of_id)`,
    `CREATE UNIQUE INDEX ux_ft_book_source_ext ON financial_transactions (book_id, source, external_key) WHERE external_key IS NOT NULL`,

    `CREATE TABLE journal_entries (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      transaction_id TEXT NOT NULL UNIQUE REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      entry_date TEXT NOT NULL,
      posted_at_utc TEXT NOT NULL,
      reporting_currency TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      status TEXT NOT NULL CHECK (status IN ('POSTED', 'REVERSED')),
      reversal_of_entry_id TEXT REFERENCES journal_entries (id) ON DELETE RESTRICT
    )`,
    `CREATE INDEX idx_je_book_date ON journal_entries (book_id, entry_date DESC)`,

    `CREATE TABLE journal_postings (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL REFERENCES journal_entries (id) ON DELETE RESTRICT,
      ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT,
      currency_code TEXT NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
      native_amount_minor INTEGER NOT NULL CHECK (native_amount_minor <> 0 AND ABS(native_amount_minor) <= 9007199254740991),
      book_amount_minor INTEGER NOT NULL CHECK (book_amount_minor <> 0 AND ABS(book_amount_minor) <= 9007199254740991),
      fx_rate_decimal TEXT NOT NULL DEFAULT '1',
      category_id TEXT REFERENCES categories (id) ON DELETE RESTRICT,
      person_id TEXT REFERENCES people (id) ON DELETE RESTRICT,
      memo TEXT,
      UNIQUE (entry_id, ordinal)
    )`,
    `CREATE INDEX idx_jp_entry ON journal_postings (entry_id)`,
    `CREATE INDEX idx_jp_account ON journal_postings (account_id, entry_id)`,
    `CREATE INDEX idx_jp_category ON journal_postings (category_id)`,
    `CREATE INDEX idx_jp_person ON journal_postings (person_id)`,

    `CREATE TABLE transaction_splits (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 9007199254740991),
      category_id TEXT REFERENCES categories (id) ON DELETE RESTRICT,
      person_id TEXT REFERENCES people (id) ON DELETE RESTRICT,
      project_id TEXT REFERENCES projects (id) ON DELETE RESTRICT,
      memo TEXT,
      UNIQUE (transaction_id, ordinal)
    )`,
    `CREATE INDEX idx_splits_txn ON transaction_splits (transaction_id)`,

    `CREATE TABLE transaction_tags (
      transaction_id TEXT NOT NULL REFERENCES financial_transactions (id) ON DELETE RESTRICT,
      tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE RESTRICT,
      PRIMARY KEY (transaction_id, tag_id)
    )`,
    `CREATE INDEX idx_tx_tags_tag ON transaction_tags (tag_id, transaction_id)`,

    // 5. Append-Only Audit Events
    `CREATE TABLE audit_events (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      reason TEXT,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX idx_audit_entity ON audit_events (entity_type, entity_id, created_at_utc DESC)`,

    // 6. Integrity & Append-Only Triggers
    `CREATE TRIGGER prevent_database_identity_update
      BEFORE UPDATE ON database_identity
      BEGIN
        SELECT RAISE(ABORT, 'database_identity is immutable');
      END`,
    `CREATE TRIGGER prevent_database_identity_delete
      BEFORE DELETE ON database_identity
      BEGIN
        SELECT RAISE(ABORT, 'database_identity cannot be deleted');
      END`,

    `CREATE TRIGGER prevent_schema_migration_update
      BEFORE UPDATE ON schema_migration
      BEGIN
        SELECT RAISE(ABORT, 'schema_migration is append-only');
      END`,
    `CREATE TRIGGER prevent_schema_migration_delete
      BEFORE DELETE ON schema_migration
      BEGIN
        SELECT RAISE(ABORT, 'schema_migration is append-only');
      END`,

    `CREATE TRIGGER prevent_journal_postings_update
      BEFORE UPDATE ON journal_postings
      BEGIN
        SELECT RAISE(ABORT, 'journal_postings is append-only');
      END`,
    `CREATE TRIGGER prevent_journal_postings_delete
      BEFORE DELETE ON journal_postings
      BEGIN
        SELECT RAISE(ABORT, 'journal_postings is append-only');
      END`,

    `CREATE TRIGGER prevent_journal_entries_delete
      BEFORE DELETE ON journal_entries
      BEGIN
        SELECT RAISE(ABORT, 'journal_entries cannot be deleted');
      END`,
    `CREATE TRIGGER prevent_journal_entries_core_update
      BEFORE UPDATE ON journal_entries
      WHEN NEW.id <> OLD.id
        OR NEW.book_id <> OLD.book_id
        OR NEW.transaction_id <> OLD.transaction_id
        OR NEW.entry_date <> OLD.entry_date
        OR NEW.posted_at_utc <> OLD.posted_at_utc
        OR NEW.reporting_currency <> OLD.reporting_currency
        OR COALESCE(NEW.reversal_of_entry_id, '') <> COALESCE(OLD.reversal_of_entry_id, '')
        OR NOT (OLD.status = 'POSTED' AND NEW.status = 'REVERSED')
      BEGIN
        SELECT RAISE(ABORT, 'journal_entries is immutable except POSTED -> REVERSED');
      END`,

    `CREATE TRIGGER prevent_audit_events_update
      BEFORE UPDATE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
      END`,
    `CREATE TRIGGER prevent_audit_events_delete
      BEFORE DELETE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
      END`,
  ],
  down: [
    'DROP TRIGGER IF EXISTS prevent_audit_events_delete',
    'DROP TRIGGER IF EXISTS prevent_audit_events_update',
    'DROP TRIGGER IF EXISTS prevent_journal_entries_core_update',
    'DROP TRIGGER IF EXISTS prevent_journal_entries_delete',
    'DROP TRIGGER IF EXISTS prevent_journal_postings_delete',
    'DROP TRIGGER IF EXISTS prevent_journal_postings_update',
    'DROP TRIGGER IF EXISTS prevent_schema_migration_delete',
    'DROP TRIGGER IF EXISTS prevent_schema_migration_update',
    'DROP TRIGGER IF EXISTS prevent_database_identity_delete',
    'DROP TRIGGER IF EXISTS prevent_database_identity_update',
    'DROP TABLE IF EXISTS audit_events',
    'DROP TABLE IF EXISTS transaction_tags',
    'DROP TABLE IF EXISTS transaction_splits',
    'DROP TABLE IF EXISTS journal_postings',
    'DROP TABLE IF EXISTS journal_entries',
    'DROP TABLE IF EXISTS financial_transactions',
    'DROP TABLE IF EXISTS projects',
    'DROP TABLE IF EXISTS merchants',
    'DROP TABLE IF EXISTS people',
    'DROP TABLE IF EXISTS tags',
    'DROP TABLE IF EXISTS categories',
    'DROP TABLE IF EXISTS accounts',
    'DROP TABLE IF EXISTS fx_rates',
    'DROP TABLE IF EXISTS currencies',
    'DROP TABLE IF EXISTS books',
    'DROP TABLE IF EXISTS app_settings',
    'DROP TABLE IF EXISTS schema_migration',
    'DROP TABLE IF EXISTS database_identity',
  ],
};
