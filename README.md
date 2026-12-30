# ShiftWallet

**Offline-first personal finance & shift/payroll application for Android**, built with **Expo SDK 58**, **React Native 0.88**, **strict TypeScript**, **immutable double-entry accounting**, and **SQLCipher at-rest encryption**.

> **License & Status Notice:** ShiftWallet is **Source-Available (All Rights Reserved)** — *not* open source. See [`LICENSE`](./LICENSE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).  
> **Active Engineering Preview (`v0.5.0`):** Phases 0–5 are verified locally (`34` Jest suites / `160` tests, `T54` 10,001-txn scale benchmark `8.78 ms` / `6.11 ms`, zero new npm deps) and on Android 36 + SQLCipher across `5/5` E2E suites (`phase5`, real in-place `v0.4.1 → v0.5.0` upgrade `schema v4 → v7`, `v042` + `v0.4.3` regression, `phase4` + cross-Keystore `.swbak` v2 restore, `phase41` UX regression, and clean `v0.5.0` `arm64-v8a` APK with `0` app ANRs); Phases 6–8 (plus optional Home-Screen Widget deferred to Phase 7) are planned and not yet started.

---

## Why ShiftWallet?

Most personal finance apps treat income as a simple number, and most shift trackers ignore real-world work costs (commute, meals, advances, partial salary payouts). ShiftWallet bridges both domains inside one **offline-first, encrypted ledger** while enforcing strict accounting boundaries:

- **Double-entry integrity:** Every financial event posts balanced debit/credit rows (`SUM(book_amount_minor) = 0`) using integer minor units (never floating-point currency math).
- **Strict cash vs. receivable separation:** Expected and earned wages live in a dedicated **Work & Payroll subledger** and never inflate available cash until an actual cash receipt is posted (with idempotency keys preventing double-counting).
- **Zero-telemetry, encryption-first storage:** Shipped code makes zero network calls (`tests/domain/noNetwork.test.ts`), stores the database encrypted with **SQLCipher**, encrypts receipts/attachments per-file with **AES-256-GCM**, and supports password-encrypted `.swbak` v2 backups portable across fresh installs.

---

## Real Android 36 Screenshots (Synthetic Test Data Only)

> *All screenshots below were captured directly from automated Android 36 KVM emulator runs using **100% synthetic test fixtures** (`Cash`, `Bank`, synthetic balances & shifts) — zero personal or real financial data.*

| Phase 4.1 RTL Monthly Ledger (`v0.4.1`) | Integrated Home Dashboard (`v0.4.0` E2E) | On-Device SQLCipher Verification (Synthetic CI) |
| :---: | :---: | :---: |
| ![ShiftWallet Finance Monthly Register RTL](./docs/screenshots/finance-register-v041-synthetic.png) | ![ShiftWallet Integrated Home Dashboard](./docs/screenshots/home-integrated-v040-synthetic.png) | ![ShiftWallet SQLCipher Verification](./docs/screenshots/sqlcipher-verification-synthetic.png) |
| True RTL Arabic layout & BiDi-isolated currency (`1,300.00 EGP`), period totals (`500` in / `200` out / `300` net), search & filters | Liquid cash (`55,000`) separated from Gameya liability (`35,000`), net worth (`20,000`), and unreceived payroll (`5,000`) | Real `SQLCipher 4.17.0 community`, `CIPHERTEXT` header, wrong-key refusal (`SQLCIPHER_WRONG_KEY`), & balanced ledger check |

---

## Core Architecture

```text
app/                         Thin Expo Router tab wrappers (Home, Finance, Work, Reports, Settings)
src/
 ├── core/                   Clock, deterministic IDs, single-flight concurrency, shift/break/payroll/rotation engines
 ├── domain/                 Integer minor-unit money math, balanced double-entry builders, invariants, Arabic/Latin search normalization
 ├── data/                   Forward-only SQLite migrations (v1 -> v7), official non-financial category/tag seed pack
 ├── platform/               Single-sourced DB paths, serialized SQLCipher driver (ExpoSqliteDriver), Android Keystore wrapper, SAF backup & attachment I/O
 ├── services/               Ledger, People/IOUs, Budgets, Refunds/Holds, Reconciliation, Work Core, Payroll,
 │                           Recurring Bills, Egyptian Gameya, Installments/Goals, Work Expenses, Forecast, Integrated Reports,
 │                           Phase 5 (Multi-Book, Auto-Categorization Rules & Audited Bulk Edit, AES-256-GCM Attachment Vault,
 │                           Pure-TS 5-Sheet .xlsx & %PDF-1.4/RTL HTML Exports, .ics T41 & Privacy-Filtered Share T43),
 │                           Encrypted .swbak v2/v1 Backup & Atomic Restore-to-New-File, App Lock
 ├── i18n/                   Explicit Arabic RTL / English LTR directionality & BiDi-isolated currency/date formatters
 └── features/ & ui/         Testable ScreenRoute modules, RulesManagerModal, ActionSheetModal (SafeArea), AccountPickerField,
                             TimePickerField, BreakManagementFields, DatePickerField, CurrencyPickerModal, LabeledField, ScreenShell, ErrorBoundary
```

### Key Implemented Features (`Phases 0–5`)
- **Finance Core, Multi-Book, Account Groups (`F02`) & Multi-Currency Ledger:** Isolated Multi-Book workspaces with book-scoped seeded bilingual category/tag trees (persisted across cold restarts), custom collapsible Account Groups with inline `+ New Group` creation, grouped/collapsible/searchable `AccountPickerField` (`account_id`-disambiguated), searchable 40-currency picker with exact minor units (including 3-decimal `KWD` strictly isolated from book-currency totals), FX exchange, split categories, mixed-funding expenses, shared bills, linked refunds, pending holds, append-only reversals (`Undo`), day-grouped monthly register with `DatePickerField` and search/filters, and offline **Auto-Categorization Rules + Audited Append-Only Bulk Edit** (dry-run preview, reverse+repost reclassification, `audit_events` trail).
- **People, IOUs & Mutual Offset:** Per-person statements separating receivables and payables, race-free selection stability across multiple people, plus explicit-consent mutual debt offset.
- **Obligations, Budgets & Egyptian Gameya:** Parent-category budget rollup (counting subcategories once), balance reconciliation sessions, idempotent recurring bills/subscriptions, savings goals, installment plans, and **Egyptian Gameya** (correctly modeling contributions as receivable before payout and remaining turns as liability after payout — never fake income/expense).
- **Work Shifts, Breaks, Calendar Badges/Notes & Payroll Subledger:** Multi-job employers, unified native 24-hour `TimePickerField`, Paid/Unpaid `BreakManagementFields` with 4-metric live preview and single-shift overrides, overnight shifts, repeating shift rotations, monthly fixed salary preserved across 28/30/31-day months with paid rest days (`4/mo` default) & configurable unpaid-absence divisor, true 7-column calendar with **color-coded badges (`W`, `✓`, `إ/L`, `م/S`, `غ/A`, `•`)**, **1-tap 4-way leave reclassification**, **per-day freeform notes (`work_day_notes`)** & optional shift/leave notes, effective-dated pay rules, payroll finalization, advances/partial payouts, **RFC 5545 `.ics` export/idempotent import (`T41`)**, and **privacy-filtered shareable schedules (`T43`)** with zero salary/rate leakage.
- **Encrypted Attachments Vault, Rich Exports & Integrated Reports:** Per-file `AES-256-GCM` Encrypted Attachments Vault (10 MB cap, path-traversal guard, cross-Keystore re-encryption inside `.swbak` v2), pure-TypeScript 5-sheet OpenXML `.xlsx` & multi-page `%PDF-1.4` / RTL HTML exports (zero new dependencies), Monthly/Yearly spending charts with drill-down, true net work profit & effective net hourly rate, and non-posting What-If cashflow forecast scenarios.

---

## Security & Privacy Highlights

- **SQLCipher At-Rest Encryption:** Fail-closed startup verifies `PRAGMA cipher_version`; plain `sqlite3` refuses the file (`CIPHERTEXT`), and wrong keys are rejected (`SQLCIPHER_WRONG_KEY`) without creating a decoy empty database.
- **OS Keystore, Encrypted Attachment Vault & App Lock:** 256-bit DB key and PIN hashes live strictly in Android Keystore (`expo-secure-store`), never inside SQLite `app_settings`. Attachments use per-file `AES-256-GCM` keys derived from the device master key + salt/nonce. `android.allowBackup = false` disables silent cloud DB copies.
- **Encrypted Portable Backups (`.swbak` v2 & v1 compatible):** `PBKDF2-HMAC-SHA256` + `AES-256-GCM` (`@noble/hashes`, `@noble/ciphers`) with SHA-256 manifest verification, attachment re-encryption across Keystores, Android SAF external folder export/import, and atomic restore-to-new-file with automatic `.previous` rollback on swap failure.
- **Strict Real vs. Synthetic Isolation:** Separate `shiftwallet_real.db` (`REAL`) and `shiftwallet_demo.db` (`SYNTHETIC`) databases protected by immutable `database_identity` checks.
- **Preview Signing Notice:** Preview APKs built in Phases 1–5 use the standard Android debug keystore for reproducible synthetic testing only — **do not store real financial data in debug-signed preview APKs** (see [`SECURITY.md`](./SECURITY.md)).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Expo SDK `58.1.5`, React `19.3.0`, React Native `0.88.2`, Expo Router, `@react-native-community/datetimepicker` |
| Language & Validation | TypeScript `6.0.3` (`--strict`), Zod `4.6.7`, `decimal.js` `10.6.0` |
| Encrypted Storage | `expo-sqlite` `58.0.20` (SQLCipher Community Edition), `expo-secure-store`, `expo-local-authentication` |
| Backup & Export | `@noble/ciphers` `2.5.0` (AES-256-GCM), `@noble/hashes` `2.5.1` (PBKDF2-HMAC-SHA256), `fflate` `0.8.4` (ZIP/OpenXML `.xlsx`) |
| Automated Verification | Jest `30.5.2`, `better-sqlite3` `12.4.1`, `react-test-renderer`, Maestro `2.14.0` (SHA-256 pinned), Android 36 KVM Emulator |

---

## Verification & Testing Strategy

ShiftWallet enforces **real-database verification** (never shallow mocks of the accounting engine):

- **Local Suite (`34` test suites / `160` tests):**
  - Domain math, double-entry invariants, shift/break/overnight/rotation & monthly payroll engines
  - Real SQLite persistence, forward migrations (`v1 → v2 → v3 → v4 → v5 → v6 → v7`), Multi-Book isolation, Rules & Audited Bulk Edit, Encrypted Attachment Vault + `.swbak` v2/v1 cross-Keystore restore, 5-sheet `.xlsx` & `%PDF-1.4`/RTL HTML export, `.ics` (`T41`) & Privacy Share (`T43`), Account Groups, multi-currency isolation, shared bills, FX, Gameya, recurring dedup, & mid-swap restore rollback fault injection
  - **`T54` Scale Benchmark (`tests/perf/scaleBenchmark.test.ts`):** `10,001` transactions + `1,000` shifts — 50-row monthly register `8.78 ms` (`< 50 ms`), monthly analytics `6.11 ms` (`< 150 ms`), `EXPLAIN QUERY PLAN` `USING INDEX` verified, balanced ledger confirmed
  - UI route integration tests wired to real in-memory SQLite (`ScreenRoute` pattern) & static guards (`noNetwork.test.ts`, `maestroFlowIds.test.ts`, `workflowRules.test.ts`)
- **Android Native + SQLCipher E2E (GitHub Actions Standard `ubuntu-latest` + KVM):**
  - Release APK build with R8 minification (`x86_64` for emulator, `arm64-v8a` for physical device verification), `apksigner` + `aapt2` + `libexpo-sqlite.so` checks
  - `5` isolated Maestro E2E suites (`phase5`, real in-place `v0.4.1 → v0.5.0` upgrade, `v042` + `v0.4.3`, `phase4` + cross-Keystore `.swbak` v2 fresh-install restore, `phase41`) with cold-restart persistence, on-device SQLCipher ciphertext verification (`check-encrypted-db.py`), and strict `logcat` ANR auditing (`0` ANRs)

### Run Locally
```bash
npm ci
npm run check:sdk
npm run doctor
npm run typecheck
npm run test:ci
```

---

## Honest Project Roadmap & Current Status

| Phase | Scope | Local Tests | Android 36 + SQLCipher E2E | Status |
|---|---|---|---|---|
| **Phase 0** | Master Spec, Architecture ADRs, ERD, QA Rules | N/A (Docs) | N/A | Completed (`phase-0-approved`) |
| **Phase 1** | Foundation, Schema v1, Balanced Ledger Engine | PASS | Verified in Phase 2+ | Completed (`phase-1-foundation`) |
| **Phase 2** | Finance Core, People/IOUs, Budgets, SQLCipher, `.swbak` Backup & Fresh-Install Restore | PASS | **PASS** (4 isolated flows + cross-Keystore restore) | Completed (`phase-2-verified`) |
| **Phase 3** | Work Core, Overnight Shifts, Rotations, Payroll Subledger, `arm64-v8a` Build | PASS | **PASS** (Payroll + idempotency + ARM64 verified) | Completed (`phase-3-verified`) |
| **Phase 4** | Unified Home, Recurring Bills, Gameya, Work Profit, Forecast, Mid-Swap Rollback | PASS | **PASS** (Integrated + fresh restore + `v0.4.0` ARM64 APK) | Completed (`phase-4-verified`) |
| **Phase 4.1** | RTL/BiDi Polish, Monthly Register, Categories/Tags Manager, Spending Charts & Drill-Down, True Calendar, App Lock Gate, Keyboard & Accounting Fixes (`B-018`–`B-022`) | **PASS (`133/133`)** | **PASS** (`U01–U23`, `v0.4.0 → v0.4.1` upgrade, regression, `v0.4.1` ARM64 APK) | Baseline (`phase-4.1-v0.4.1-baseline`) |
| **Phase 4.2 (`v0.4.2`)** | Consolidated Bugfix & UX (`R01–R15`, Schema v5 Account Groups `F02`, SafeArea Modals, Stable People/Work Selection, 40 Currencies & 3-Decimal KWD Isolation, Cascade Unarchive, `DatePickerField`, `B-023`–`B-030`) | **PASS (`142/142`)** | **PASS** (`R01–R13/R15`, real `v0.4.1 → v0.4.2` upgrade, `phase41` + `phase4` + fresh restore, `v0.4.2` ARM64 APK, `0` ANRs) | Superseded (`phase-4.2-v0.4.2-verified`) |
| **Phase 4.3 (`v0.4.3`)** | Consolidated UX, Shift Time/Breaks & Monthly Payroll Rules (`Schema v6`, Inline `+ New Group`, Grouped `AccountPickerField`, Collapsible Categories, Native 24h `TimePickerField`, Paid/Unpaid Breaks + 4-Metric Preview, Monthly Rest Days + 1-Tap Reclassification + Absence Divisor) | **PASS (`150/150`)** | **PASS** (`v042+v043` `52542813926`, real `v0.4.1 → v0.4.3` upgrade `52557499051`, `phase41` `52560925050`, `phase4` + fresh restore `52564756243`, `v0.4.3` ARM64 APK `52566919576`, `0` ANRs) | Superseded (`phase-4.3-v0.4.3-verified`) |
| **Phase 5 (`v0.5.0`)** | Work Calendar Color Badges/4-Way Switch/Per-Day Notes, Multi-Book, Auto-Categorization Rules & Audited Bulk Edit, AES-256-GCM Attachment Vault + `.swbak` v2/v1, 5-Sheet `.xlsx` & `%PDF-1.4`/RTL HTML Exports, `.ics` (`T41`) & Privacy Share (`T43`), `T54` 10k+ Scale Benchmark *(Home-Screen Widget deferred to Phase 7)* | **PASS (`160/160` + `T54`)** | **PASS** (`phase5` `52625991665`, real `v0.4.1 → v0.5.0` upgrade `52628597775`, `v042` `52634761778`, `phase4` + cross-Keystore `.swbak` v2 restore `52640989005`, `phase41` `52644712065`, `v0.5.0` ARM64 APK `52646296391`, `0` ANRs; hardware-only `R14` tracked as `NOT RUN`) | Verified (`phase-5-v0.5.0-verified`, awaiting owner approval for Phase 6) |
| **Phase 6** | Money Manager `.mmbak` Read-Only Inspector, Dry-Run & Atomic Idempotent Importer | Not started | Not started | Planned (gated on owner approval) |
| **Phase 7** | Optional Opt-In Cloud Backup, Calendar Sync, Android Home-Screen Widget, Conflict Queue, Smart Inbox/OCR | Not started | Not started | Planned |
| **Phase 8** | Optional Local/Privacy-First Insights & Production Keystore Distribution | Not started | Not started | Planned |

---

## Documentation Index
- [`SECURITY.md`](./SECURITY.md) — Threat model, cryptography, debug-keystore notice, vulnerability reporting
- [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) — Open-source dependency licenses (including SQLCipher BSD-3-Clause)
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) & [`docs/DATABASE_SCHEMA.md`](./docs/DATABASE_SCHEMA.md) — System architecture and schema
- [`docs/ENGINEERING_LESSONS.md`](./docs/ENGINEERING_LESSONS.md) & [`docs/BUGS.md`](./docs/BUGS.md) — Root-cause engineering log (`B-001`–`B-030`)
- [`docs/PHASE_REPORTS/PHASE_4_1_FIXES.md`](./docs/PHASE_REPORTS/PHASE_4_1_FIXES.md) — `v0.4.2` consolidated bugfix & UX report (`R01–R15`)
- [`docs/PHASE_REPORTS/PHASE_4_3_UX_AND_WORK.md`](./docs/PHASE_REPORTS/PHASE_4_3_UX_AND_WORK.md) — `v0.4.3` UX, shift time/breaks & monthly payroll rules report
- [`docs/PHASE_REPORTS/PHASE_5.md`](./docs/PHASE_REPORTS/PHASE_5.md) — `v0.5.0` Phase 5 power features & Work calendar notes/badges report
- [`docs/UPGRADE_TEST_PLAN_0_4_0_TO_0_4_1.md`](./docs/UPGRADE_TEST_PLAN_0_4_0_TO_0_4_1.md) — Zero-data-loss upgrade verification plan
- [`docs/PHASE_5_TO_8_PLAN.md`](./docs/PHASE_5_TO_8_PLAN.md) — Future phases planning roadmap

---

## License

**Copyright (c) 2026 Saif Mohammed. All Rights Reserved.**  
This repository is **Source-Available** for portfolio evaluation and code review only; it is **not** licensed under an open-source license. Please see [`LICENSE`](./LICENSE) for full terms.
