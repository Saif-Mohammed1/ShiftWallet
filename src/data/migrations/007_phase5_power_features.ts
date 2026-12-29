import type { Migration } from '../db/migrator';

/**
 * Migration 007 — Phase 5 Power Features & Work Calendar Daily Notes.
 *
 * Strictly additive:
 * 1. `work_day_notes`: per-day freeform notes on any calendar date (including empty off-days).
 * 2. `categorization_rules`: offline deterministic auto-categorization rules per book.
 * 3. `attachments`: encrypted attachment metadata (ciphertext lives in app-private vault).
 * 4. `ics_sync_links`: deterministic `.ics` UID deduplication links for shift import/export (T41).
 * 5. Composite indexes supporting 10,000+ transaction and 1,000+ shift scale performance (T54).
 */
export const migration007Phase5PowerFeatures: Migration = {
  version: 7,
  name: '007_phase5_power_features',
  up: [
    `CREATE TABLE IF NOT EXISTS work_day_notes (
      id TEXT PRIMARY KEY NOT NULL,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
      local_date TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL,
      UNIQUE (book_id, job_id, local_date)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_work_day_notes_lookup
     ON work_day_notes (book_id, job_id, local_date)`,

    `CREATE TABLE IF NOT EXISTS categorization_rules (
      id TEXT PRIMARY KEY NOT NULL,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 100,
      match_field TEXT NOT NULL CHECK (match_field IN ('NOTE', 'ACCOUNT', 'KIND', 'AMOUNT_RANGE')),
      match_pattern TEXT NOT NULL,
      txn_kind_filter TEXT,
      min_amount_minor INTEGER,
      max_amount_minor INTEGER,
      target_category_id TEXT REFERENCES categories (id) ON DELETE SET NULL,
      target_tag_ids_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_cat_rules_book_active
     ON categorization_rules (book_id, is_active, priority)`,

    `CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY NOT NULL,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      owner_type TEXT NOT NULL CHECK (owner_type IN ('TXN', 'PAY_PERIOD', 'SHIFT')),
      owner_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
      sha256 TEXT NOT NULL,
      salt_hex TEXT NOT NULL,
      nonce_hex TEXT NOT NULL,
      storage_rel_path TEXT NOT NULL,
      created_at_utc TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_attachments_owner
     ON attachments (book_id, owner_type, owner_id)`,

    `CREATE TABLE IF NOT EXISTS ics_sync_links (
      id TEXT PRIMARY KEY NOT NULL,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      shift_id TEXT NOT NULL REFERENCES shifts (id) ON DELETE CASCADE,
      ics_uid TEXT NOT NULL,
      last_etag TEXT,
      updated_at_utc TEXT NOT NULL,
      UNIQUE (book_id, ics_uid)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_ics_sync_shift
     ON ics_sync_links (book_id, shift_id)`,

    // Scale performance indexes (T54: 10k+ txns, 1k+ shifts)
    `CREATE INDEX IF NOT EXISTS idx_ft_book_date_status
     ON financial_transactions (book_id, local_date DESC, status)`,
    `CREATE INDEX IF NOT EXISTS idx_jp_entry_account
     ON journal_postings (entry_id, account_id)`,
    `CREATE INDEX IF NOT EXISTS idx_shifts_book_job_date
     ON shifts (book_id, job_id, local_date)`,
  ],
  down: [
    'DROP INDEX IF EXISTS idx_shifts_book_job_date',
    'DROP INDEX IF EXISTS idx_jp_entry_account',
    'DROP INDEX IF EXISTS idx_ft_book_date_status',
    'DROP INDEX IF EXISTS idx_ics_sync_shift',
    'DROP TABLE IF EXISTS ics_sync_links',
    'DROP INDEX IF EXISTS idx_attachments_owner',
    'DROP TABLE IF EXISTS attachments',
    'DROP INDEX IF EXISTS idx_cat_rules_book_active',
    'DROP TABLE IF EXISTS categorization_rules',
    'DROP INDEX IF EXISTS idx_work_day_notes_lookup',
    'DROP TABLE IF EXISTS work_day_notes',
  ],
};
