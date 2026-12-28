# ShiftWallet — Phases 5–8 Implementation Plan (Planning Only)

> **CRITICAL SCOPE GUARD:** This document is a **planning artifact only** prepared during the GitHub Actions quota pause per owner instruction. **Zero Phase 5–8 application code has been written**, and **no real Money Manager data has been touched or imported**. Execution of every phase requires explicit owner approval after Phase 4.1 final Android sign-off.

**Reference Specifications:**
- Functional Master Spec: `ShiftWallet_Master_Spec_and_Build_Prompt_V1_AR_(1)-jbjz1b.md` (§5–§10, T21–T22, T41, T43–T44, T52–T55)
- Engineering & QA Rules: `ShiftWallet_Engineering_Lessons_and_QA_Rules_AR-bpuxhr.md`

---

## Overview & Phase Gates

| Phase | Name | Primary Goal | Schema Impact | Key Spec Tests | Owner Approval Gate |
|---|---|---|---|---|---|
| **Phase 5** | Advanced Power Features | Multi-books, bulk edit/rules, encrypted attachments, PDF/Excel/CSV export, `.ics` & shareable schedule, 10k+ scale benchmark | Schema `v4 → v5` | `T41`, `T43`, `T54` | Approve after Phase 4.1 ARM64 review |
| **Phase 6** | Migration & Preview (`.mmbak`) | Read-only Money Manager inspection, dry-run diff, atomic idempotent import + reconciliation + Preview APK | Schema `v5 → v6` (import provenance) | `T21`, `T22` | Explicit approval before touching ANY copy of real `.mmbak` |
| **Phase 7** | Optional Connected Features | Opt-in Drive encrypted backup, Google Calendar sync, desktop/multi-device sync conflict engine, Smart Inbox/OCR (explicit paste, OTP-safe), deep-link hardening | Schema `v6 → v7` (sync watermarks & outbox) | `T44`, `T52`, `T55` | Explicit opt-in per integration & OAuth scope |
| **Phase 8** | Optional AI & Distribution | Opt-in local/redacted AI insights, production signing key migration, Play Store / distribution compliance | Optional metadata only | Privacy & release gate | Explicit approval before any release/publication |

---

## Phase 5 — Advanced Power Features

### 5.1 Functional Scope
1. **Multi-Book Support (Personal / Work / Side-Hustle / Family):**
   - Create, switch, rename, and archive independent `books` (already modeled in schema v1 `books.id`!), each with its own reporting currency, accounts, categories, budgets, and reports.
   - Strict isolation guarantee: queries, totals, and reports never leak rows across books.
2. **Bulk Edit & Auto-Categorization Rules Engine:**
   - Multi-select transactions in Finance Monthly Register to bulk-assign category, tags, or review status (append-only audit log for every bulk mutation; never mutates immutable journal amounts without reversal).
   - Offline deterministic rules (`match note / payee / account / amount range → suggest or assign category & tags`), with preview before applying retroactively.
3. **Encrypted Attachments (Receipts, Invoices, Payslips) + Backup Inclusion:**
   - Attach camera/gallery/PDF files to transactions or pay periods.
   - Encrypt attachment blobs at rest using a dedicated per-file AES-256-GCM key derived from the device Keystore master secret (stored under app-private encrypted vault, never world-readable cache).
   - Extend `.swbak` format (`formatVersion: 2`, backward-compatible with `v1` reader!) to package encrypted attachments + SHA-256 manifest checksums so fresh-install restore recovers receipts intact.
4. **Rich Export Suite (CSV, Excel `.xlsx`, Printable PDF Statements):**
   - Monthly/Yearly financial statement PDF (RTL Arabic + LTR English support) with summary KPIs, category breakdown, and transaction table.
   - Multi-sheet `.xlsx` export (Transactions, Accounts, Budgets, Shifts, Payroll) exported cleanly via Android SAF (`Directory.pickDirectoryAsync`).
5. **Calendar Interoperability & Privacy-Filtered Sharing (`T41`, `T43`):**
   - `.ics` export of work shifts (with DST-safe `TZID=Africa/Cairo` / UTC timestamps, overnight spans preserved) and idempotent `.ics` import (`UID` deduplication — `T41`).
   - Privacy-filtered shareable schedule card/image/text (`T43`): strips ALL wage rates, salary totals, overtime payouts, and personal financial data; shares strictly shift dates/times/labels!
6. **Home-Screen Widgets (Android AppWidget, Read-Only Safe):**
   - Optional compact summary widget ("Next Shift" & optional masked balance toggle respecting App Lock privacy).
7. **Performance Benchmark at Scale (`T54`):**
   - Synthetic 10,000+ transaction + 1,000+ shift generator (strictly in test suite, never bundled in prod).
   - Verify SQLite indexes (`idx_ft_book_date`, `idx_jp_entry_account`, `idx_shifts_book_date`), register pagination (`< 50ms` query), and reports aggregation (`< 150ms`).

### 5.2 Database Migration (`v4 → v5`)
- New tables:
  - `categorization_rules` (`id`, `book_id`, `priority`, `match_field`, `match_pattern`, `target_category_id`, `target_tag_ids_json`, `is_active`, `created_at_utc`)
  - `attachments` (`id`, `book_id`, `owner_type`, `owner_id`, `file_name`, `mime_type`, `size_bytes`, `sha256`, `nonce_hex`, `storage_rel_path`, `created_at_utc`)
  - `ics_sync_links` (`id`, `book_id`, `shift_id`, `ics_uid`, `last_etag`, `updated_at_utc`)
- Additional composite indexes verified against `EXPLAIN QUERY PLAN` for 10k+ rows.
- Mandatory real migration test: populate `v4` DB → migrate to `v5` → verify 100% row preservation, foreign keys, and balanced journals.

### 5.3 Risks, Decisions & CI Budget
- **Decisions Needed Before Starting Phase 5:**
  - Confirm priority order inside Phase 5 (e.g., Multi-books + Attachments + Export + `.ics` first, Android native HomeWidget optional or deferred to Phase 7).
  - Confirm max attachment size limit (recommended: `10 MB` per file, compressed image option on mobile to keep `.swbak` fast).
- **Estimated GitHub Actions Budget:** ~35–45 min (1 grouped Android E2E run + 1 `arm64-v8a` preview build).

---

## Phase 6 — Money Manager Migration (`.mmbak`) & Personal Preview

> **STRICT PRIVACY & DATA SAFETY RULE:** Real user `.mmbak` backups must NEVER be committed to git, uploaded to CI artifacts, or modified in-place. All parsing development uses synthetic `.mmbak` fixtures first; real data inspection occurs only after explicit owner consent on an isolated copy.

### 6.1 Functional Scope (`T21`, `T22`)
1. **Stage 1 — Read-Only Inspector (Zero Writes):**
   - Parse Money Manager SQLite/archive backup structure (accounts, groups, parent/child categories, transactions, transfers, fees, currencies, payees/notes, soft-deleted records).
   - Produce a **Pre-Import Audit Report**:
     - Total accounts, categories, transactions, transfers, date range, currencies.
     - Explicit list of **unmapped, ambiguous, or unsupported items** (e.g., deleted accounts referenced by old rows, negative adjustments, missing transfer pairs, multi-currency mismatches).
2. **Stage 2 — Interactive Mapping & Dry-Run Preview:**
   - Map Money Manager account types to ShiftWallet non-overlapping classes (`LIQUID`, `SAVINGS`, `RECEIVABLE`, `CUSTODY`, `LIABILITY`) — preventing receivables or custody funds from inflating liquid cash!
   - Dry-run in an in-memory / temporary SQLite database and display exact **Before vs After Balance Reconciliation Table** per account + total net worth delta.
3. **Stage 3 — Atomic Idempotent Import (`T21`, `T22`):**
   - Assign deterministic `external_key` (`mm:<source_uid>`) + `source = 'IMPORT'` to every imported transaction, plus an `import_batches` provenance table (`batch_id`, `source_sha256`, `imported_count`, `skipped_count`, `status`).
   - Run the entire import inside a single atomic SQLite transaction (`BEGIN IMMEDIATE ... COMMIT`); any validation or double-entry balance failure rolls back 100%.
   - Re-importing the same `.mmbak` file (or an overlapping newer export) skips already-imported `external_key` rows deterministically (**zero duplicates — `T22`**).
   - Provide one-tap **Rollback Import Batch** (safe reversal/removal of uncommitted or isolated import book) + automatic pre-import `.swbak` safety snapshot.
4. **Stage 4 — Reconciliation & Personal Preview APK:**
   - Automated reconciliation comparing every imported account's derived ShiftWallet balance against Money Manager's expected closing balance (tolerance strictly `0.00`).
   - Build a clean `arm64-v8a` Preview APK (`test_diagnostics_enabled=0`) for owner testing on-device.

### 6.2 Database Migration (`v5 → v6`)
- New tables:
  - `import_batches` (`id`, `book_id`, `provider`, `file_name`, `file_sha256`, `status`, `imported_rows`, `skipped_rows`, `unmapped_json`, `created_at_utc`)
  - `import_entity_map` (`batch_id`, `entity_type`, `external_id`, `local_id`)

### 6.3 Risks, Decisions & CI Budget
- **Key Risks:** Money Manager uses single-entry rows with optional linked transfer IDs, soft-deleted accounts, and occasional balance-adjustment rows that do not map 1:1 to standard expense/income. Unpaired transfer legs must be flagged explicitly in the Dry-Run report rather than silently dropped or turned into fake expenses.
- **Decisions Needed Before Starting Phase 6:**
  - Whether imported Money Manager history goes into the default Personal book or a dedicated preview book first (recommended: dedicated preview book with option to promote to default after verifying `0.00` reconciliation diff!).
  - Exact `.mmbak` schema version exported from owner's Money Manager app (to be verified on an approved local copy only when Phase 6 starts).
- **Estimated GitHub Actions Budget:** ~35–45 min (synthetic `.mmbak` Android E2E + `arm64-v8a` APK).

---

## Phase 7 — Optional Connected Features (Strictly Opt-In)

### 7.1 Functional Scope (`T44`, `T52`, `T55`)
1. **Opt-In Google Drive Encrypted Backup Sync:**
   - Uses app-scoped `drive.appdata` or user-picked Drive folder to upload ONLY client-side encrypted `.swbak` packages (Google Drive never sees plaintext financial data).
   - Explicit manual sync + optional Wi-Fi-only scheduled reminder; offline-first remains 100% functional if never connected.
2. **Opt-In Google Calendar Shift Sync:**
   - One-way or explicit two-way shift publishing to a dedicated `ShiftWallet Shifts` calendar (privacy-filtered by default: no wage or salary fields ever leave the device).
3. **Desktop / Multi-Device Encrypted Sync & Conflict Resolution (`T44`):**
   - End-to-end encrypted change log / snapshot sync with vector clock / revision tracking.
   - Deterministic conflict handling (`T44`): append-only journal entries never silently overwrite each other; conflicting edits to mutable metadata (e.g., shift times or category names) surface an explicit **Conflict Resolution Queue** showing both versions with user choice — zero silent data loss.
4. **Smart Inbox / OCR Draft Parser (`T52`):**
   - Strictly opt-in, user-initiated paste or share-sheet text/receipt OCR → creates **Unposted Drafts** in a Review Inbox (NEVER auto-posts to the ledger without user confirmation!).
   - Hard security filter (`T52`): automatically detects and redacts/ignores OTPs, verification codes, CVV/PIN patterns, and non-transaction bank alerts; never requests invasive background `READ_SMS` permissions unless explicitly approved and justified.
5. **Deep-Link & External Input Hardening (`T55`):**
   - Strict allowlist schema validation for all `shiftwallet://` URIs and shared files; rejects malformed payloads, path traversal (`../`), oversized imports, and unsigned/tampered backup manifests before touching the database.

### 7.2 Risks, Decisions & CI Budget
- **Decisions Needed Before Starting Phase 7:**
  - Which connected features are actually desired by the owner (Drive backup vs Calendar sync vs Multi-device vs Smart Inbox) — each is modular and strictly opt-in.
  - OAuth client setup (requires Google Cloud OAuth consent configuration — zero paid services needed for personal testing mode, subject to Google's testing-user rules).
- **Estimated GitHub Actions Budget:** ~40–55 min (offline mocked integration tests locally + grouped Android E2E).

---

## Phase 8 — Optional AI Insights & Production Distribution

### 8.1 Functional Scope
1. **Opt-In AI Financial & Work Insights (Privacy-First):**
   - Default tier: 100% on-device deterministic analytics (anomaly detection, recurring cost creep, overtime-vs-fatigue efficiency, cashflow runway warnings — zero network calls).
   - Optional cloud AI mode (strictly opt-in per prompt): sends ONLY aggregated, anonymized category/period summaries with PII, account numbers, notes, and person names stripped after explicit user preview & consent.
2. **Production Signing Key Migration (CRITICAL):**
   - Preview APKs (`v0.4.0`, `v0.4.1`) use the repository's reproducible CI debug keystore (`fac61745dc...`) for frictionless updates during development.
   - Before any public Play Store / external distribution: generate an owner-held production upload keystore (stored strictly offline by owner + encrypted CI secret, NEVER committed to git).
   - Because Android forbids changing signing certificates in-place, provide a documented `.swbak` migration walkthrough: Backup in Preview APK → Install Production APK → Restore `.swbak` → Verify `0.00` balance diff.
3. **Release Hardening & Store Compliance:**
   - Verify `test_diagnostics_enabled=0`, `android:allowBackup="false"`, ProGuard/R8 release shrink verification with SQLCipher keep rules, Play Store Data Safety & Privacy Policy declarations (honest offline-first disclosure), crash-free smoke test across arm64-v8a & x86_64.

### 8.2 Decisions Needed Before Starting Phase 8
- Personal sideload-only distribution vs Google Play closed/production track.
- Whether cloud AI insights are wanted at all, or strictly 100% local deterministic insights.

---

## Cross-Phase Guardrails (Binding for Phases 5–8)
- **Zero paid services & zero EAS** without explicit owner approval.
- **GitHub Actions shared ceiling (`1,600` min/month):** always verify locally (`tsc`, `jest`, `expo-doctor`, `expo export`, `maestroFlowIds.test.ts`) first, batch compatible Android flows into single emulator boots, and reuse APK artifacts when only Maestro flows change.
- **Rollback safety:** tag every verified phase checkpoint (`phase-5-verified`, `phase-6-verified`, etc.) and never run destructive migrations without an automated `vN → v(N+1)` test on populated synthetic data.
