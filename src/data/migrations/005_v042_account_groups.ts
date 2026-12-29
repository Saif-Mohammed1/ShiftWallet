import type { Migration } from '../db/migrator';

/**
 * Migration 005 — v0.4.2 Account Groups (F02) & Account Organizational Metadata.
 *
 * Strictly additive DDL (zero row inserts so fresh scratch databases remain empty for
 * `restoreToNewFile`, and older v0.4.0/v0.4.1 `.swbak` backups restore cleanly into v5).
 *
 * Architectural separation preserved:
 * - `account_groups` is strictly organizational (user-defined names, ordering, collapse state,
 *   color/icon, and optional `legacy_alias` reserved for Phase 6 Money Manager mapping).
 * - Moving an account between groups never mutates `account_class`, `sub_type`,
 *   `liquidity_class`, `currency_code`, `include_in_net_worth`, or any journal entry.
 */
export const migration005AccountGroups: Migration = {
  version: 5,
  name: '005_v042_account_groups',
  up: [
    `CREATE TABLE account_groups (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books (id) ON DELETE RESTRICT,
      name_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_collapsed INTEGER NOT NULL DEFAULT 0 CHECK (is_collapsed IN (0, 1)),
      color TEXT,
      icon TEXT,
      legacy_alias TEXT,
      created_at_utc TEXT NOT NULL,
      archived_at_utc TEXT
    )`,
    `CREATE INDEX idx_account_groups_book ON account_groups (book_id, archived_at_utc, sort_order)`,

    `ALTER TABLE accounts ADD COLUMN group_id TEXT REFERENCES account_groups (id) ON DELETE RESTRICT`,
    `ALTER TABLE accounts ADD COLUMN color TEXT`,
    `ALTER TABLE accounts ADD COLUMN icon TEXT`,
    `CREATE INDEX idx_accounts_group ON accounts (book_id, group_id, archived_at_utc, sort_order)`,
  ],
  down: [
    'DROP INDEX IF EXISTS idx_accounts_group',
    'DROP INDEX IF EXISTS idx_account_groups_book',
    'DROP TABLE IF EXISTS account_groups',
  ],
};
