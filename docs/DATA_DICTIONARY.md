# ShiftWallet — Data Dictionary (DATA_DICTIONARY.md)

Core fields and invariants implemented in Schema v1 (`src/data/migrations/001_foundation_ledger.ts`).

| Table | Column | Type | Meaning & Invariant |
|---|---|---|---|
| `database_identity` | `id` | `INTEGER PK` | Always `1` (`CHECK (id = 1)`) |
| `database_identity` | `kind` | `TEXT` | `'REAL'` or `'SYNTHETIC'`; immutable via triggers |
| `schema_migration` | `version`, `checksum` | `INTEGER PK`, `TEXT` | Monotonic migration version and deterministic SQL fingerprint; append-only |
| `books` | `reporting_currency`, `timezone` | `TEXT` | Default `'EGP'`, `'Africa/Cairo'`; `period_start_day` in `1..28` |
| `currencies` | `code`, `minor_unit` | `TEXT PK`, `INTEGER` | ISO-4217 code and decimal places (`0..4`, e.g., `EGP=2`, `KWD=3`, `JPY=0`) |
| `fx_rates` | `rate_decimal` | `TEXT` | Exact decimal string (`quote` per `1 base`); parsed via `decimal.js` |
| `accounts` | `system_role` | `TEXT NULL` | `NULL` for user accounts; control roles: `OPENING_EQUITY`, `EXPENSE_CONTROL`, `INCOME_CONTROL`, `FX_CLEARING`, `ADJUSTMENT_EQUITY` |
| `accounts` | `account_class` | `TEXT` | `ASSET`, `LIABILITY`, `EQUITY`, `INCOME`, `EXPENSE` |
| `accounts` | `liquidity_class` | `TEXT` | `LIQUID`, `ALLOCATED_SAVINGS`, `RECEIVABLE`, `LIABILITY`, `CUSTODY`, `RESTRICTED`, `SYSTEM` |
| `accounts` | `archived_at_utc` | `TEXT NULL` | Non-null blocks new postings (except reversals) and hides from active pickers |
| `categories` | `kind`, `name_en`, `name_ar`, `legacy_alias` | `TEXT` | `EXPENSE` or `INCOME`; stable UUIDs independent of display text |
| `tags` | `normalized_key` | `TEXT` | Arabic/English normalized search key (`UNIQUE(book_id, normalized_key)`) |
| `financial_transactions` | `kind`, `status`, `total_amount_minor` | `TEXT`, `INTEGER` | Non-negative minor units (`<= 9007199254740991`); `UNIQUE(book_id, source, external_key)` prevents duplicates |
| `journal_entries` | `status`, `reversal_of_entry_id` | `TEXT` | `POSTED` -> `REVERSED` only (enforced by trigger); never deleted |
| `journal_postings` | `native_amount_minor`, `book_amount_minor` | `INTEGER` | Signed (`+` Debit / `-` Credit), non-zero, append-only via triggers; `SUM(book_amount_minor) = 0` per `entry_id` |
| `transaction_splits` | `amount_minor` | `INTEGER` | Strictly positive; sum per `transaction_id` equals parent `total_amount_minor` |
| `transaction_tags` | `(transaction_id, tag_id)` | `COMPOSITE PK` | Prevents duplicate tag assignment on a transaction |
| `audit_events` | `entity_type`, `action`, `before_json`, `after_json` | `TEXT` | Append-only via triggers; excludes secrets |
