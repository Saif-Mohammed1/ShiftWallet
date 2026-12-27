# ShiftWallet — Database Schema (DATABASE_SCHEMA.md)

- **Current Schema Version:** `1` (`src/data/migrations/001_foundation_ledger.ts`)
- **Pragmas Enforced on Open:** `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, plus `PRAGMA cipher_version` verification when SQLCipher key is provided.
- **Monetary Precision:** All amounts stored as `INTEGER` minor units with `CHECK (ABS(amount) <= 9007199254740991)`. FX rates stored as exact decimal strings (`rate_decimal TEXT`).

## Tables in Schema v1
1. **Governance:** `database_identity` (singleton immutable `REAL`/`SYNTHETIC`), `schema_migration` (append-only checksummed ledger), `app_settings` (non-secret preferences).
2. **Books & Currencies:** `books`, `currencies`, `fx_rates`.
3. **Dimensions:** `accounts` (with `system_role`, `account_class`, `sub_type`, `liquidity_class`, `include_in_net_worth`, `archived_at_utc`), `categories`, `tags`, `people`, `merchants`, `projects`.
4. **Double-Entry Ledger:** `financial_transactions` (with `UNIQUE(book_id, source, external_key)` idempotency), `journal_entries`, `journal_postings` (signed `native_amount_minor` + `book_amount_minor`), `transaction_splits`, `transaction_tags`.
5. **Audit:** `audit_events` (append-only, excludes secrets).

## Triggers Enforced at Database Layer
- `prevent_database_identity_update` / `prevent_database_identity_delete`
- `prevent_schema_migration_update` / `prevent_schema_migration_delete`
- `prevent_journal_postings_update` / `prevent_journal_postings_delete`
- `prevent_journal_entries_delete` / `prevent_journal_entries_core_update` (allows ONLY `POSTED -> REVERSED`)
- `prevent_audit_events_update` / `prevent_audit_events_delete`
