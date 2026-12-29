# ShiftWallet

**Offline-first personal finance & shift/payroll application for Android**, built with **Expo SDK 58**, **React Native 0.88**, **strict TypeScript**, **immutable double-entry accounting**, and **SQLCipher at-rest encryption**.

> **License & Status Notice:** ShiftWallet is **Source-Available (All Rights Reserved)** — *not* open source. See [`LICENSE`](./LICENSE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).  
> **Active Engineering Preview (`v0.4.3`):** Phases 0–4.3 are verified locally (`31` Jest suites / `150` tests) and on Android 36 + SQLCipher (including `R01–R15` + `v0.4.3` UX/Work upgrades: schema `v6`, custom Account Groups with inline `+ New Group`, grouped collapsible `AccountPickerField`, collapsible categories with branch counts, unified native 24h `TimePickerField`, Paid/Unpaid `BreakManagementFields` with 4-metric live preview, monthly fixed-salary rest days & configurable absence divisor, real in-place `v0.4.1 → v0.4.3` upgrade without data loss, Phase 4.1 & Phase 4 regression, cross-Keystore `.swbak` fresh-install restore, and `arm64-v8a` APK build with `0` app ANRs); Phases 5–8 are planned and not yet started.

---

## Why ShiftWallet?

Most personal finance apps treat income as a simple number, and most shift trackers ignore real-world work costs (commute, meals, advances, partial salary payouts). ShiftWallet bridges both domains inside one **offline-first, encrypted ledger** while enforcing strict accounting boundaries:

- **Double-entry integrity:** Every financial event posts balanced debit/credit rows (`SUM(book_amount_minor) = 0`) using integer minor units (never floating-point currency math).
- **Strict cash vs. receivable separation:** Expected and earned wages live in a dedicated **Work & Payroll subledger** and never inflate available cash until an actual cash receipt is posted (with idempotency keys preventing double-counting).
- **Zero-telemetry, encryption-first storage:** Shipped code makes zero network calls (`tests/domain/noNetwork.test.ts`), stores the database encrypted with **SQLCipher**, and supports password-encrypted `.swbak` backups portable across fresh installs.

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
 ├── data/                   Forward-only SQLite migrations (v1 -> v6), official non-financial category/tag seed pack
 ├── platform/               Single-sourced DB paths, serialized SQLCipher driver (ExpoSqliteDriver), Android Keystore wrapper, SAF backup I/O
 ├── services/               Ledger, People/IOUs, Budgets, Refunds/Holds, Reconciliation, Work Core, Payroll,
 │                           Recurring Bills, Egyptian Gameya, Installments/Goals, Work Expenses, Forecast, Integrated Reports,
 │                           Encrypted .swbak Backup & Atomic Restore-to-New-File, App Lock
 ├── i18n/                   Explicit Arabic RTL / English LTR directionality & BiDi-isolated currency/date formatters
 └── features/ & ui/         Testable ScreenRoute modules, ActionSheetModal (SafeArea), AccountPickerField, TimePickerField,
                             BreakManagementFields, DatePickerField, CurrencyPickerModal, LabeledField, ScreenShell, ErrorBoundary
```

### Key Implemented Features (`Phases 0–4.3`)
- **Finance Core, Account Groups (`F02`) & Multi-Currency Ledger:** Custom collapsible Account Groups with inline `+ New Group` creation inside Add/Edit Account modals, grouped/collapsible/searchable `AccountPickerField` across transactions, people, and payroll (`account_id`-disambiguated), multi-account types (`Cash`, `Bank`, `E-Wallet`, `Savings`, `Card`), searchable 40-currency picker with exact minor units (including 3-decimal `KWD` strictly isolated from book-currency totals), FX exchange (`postFxExchange`), expense/income/transfer + transfer fees, split categories, mixed-funding expenses, shared bills (`personal expense + receivable`), linked refunds, pending holds, append-only reversals (`Undo`), day-grouped monthly register with `DatePickerField` and search/filters, and collapsible bilingual parent/subcategory + tag management (`16` expense + `8` income parent trees) with branch counts, Expand/Collapse All, and cascade unarchive.
- **People, IOUs & Mutual Offset:** Per-person statements separating receivables and payables, race-free selection stability across multiple people, plus explicit-consent mutual debt offset.
- **Obligations, Budgets & Egyptian Gameya:** Parent-category budget rollup (counting subcategories once), balance reconciliation sessions, idempotent recurring bills/subscriptions, savings goals, installment plans, and **Egyptian Gameya** (correctly modeling contributions as receivable before payout and remaining turns as liability after payout — never fake income/expense).
- **Work Shifts, Breaks & Payroll Subledger:** Multi-job employers with stable selection across jobs, unified native 24-hour `TimePickerField` + manual entry, Paid/Unpaid `BreakManagementFields` (0/15/30/45/60m quick presets + custom, included in shift duration, 4-metric live preview, single-shift exception override without mutating templates), automatic overnight shifts crossing midnight with explicit next-day end date, repeating shift rotations, monthly fixed salary preserved across 28/30/31-day months, configurable paid monthly rest days (`4/mo` default) + 1-tap Paid/Unpaid absence reclassification, configurable unpaid-absence daily divisor (`FIXED_30`, `CALENDAR_MONTH_DAYS`, `REQUIRED_WORK_DAYS`, legacy `EXPECTED_WORK_DAYS`), effective-dated pay rules, payroll finalization, advances/partial payouts with idempotent ledger linking, and a true 7-column weekday-aligned calendar with configurable week start (`Sat`/`Sun`/`Mon`).
- **Integrated Reports & Non-Posting Cashflow Forecast:** Monthly/Yearly spending breakdown with horizontal bar charts, expandable subcategories, ledger drill-down, calendar-aware previous-period comparison, true net work profit & effective net hourly rate (flagging incomplete fixed-salary months transparently), and What-If cashflow scenarios that write zero ledger entries.

---

## Security & Privacy Highlights

- **SQLCipher At-Rest Encryption:** Fail-closed startup verifies `PRAGMA cipher_version`; plain `sqlite3` refuses the file (`CIPHERTEXT`), and wrong keys are rejected (`SQLCIPHER_WRONG_KEY`) without creating a decoy empty database.
- **OS Keystore & App Lock:** 256-bit DB key and PIN hashes live strictly in Android Keystore (`expo-secure-store`), never inside SQLite `app_settings`. `android.allowBackup = false` disables silent cloud DB copies.
- **Encrypted Portable Backups (`.swbak`):** `PBKDF2-HMAC-SHA256` + `AES-256-GCM` (`@noble/hashes`, `@noble/ciphers`) with SHA-256 manifest verification, Android SAF external folder export/import, and atomic restore-to-new-file with automatic `.previous` rollback on swap failure.
- **Strict Real vs. Synthetic Isolation:** Separate `shiftwallet_real.db` (`REAL`) and `shiftwallet_demo.db` (`SYNTHETIC`) databases protected by immutable `database_identity` checks.
- **Preview Signing Notice:** Preview APKs built in Phases 1–4.3 use the standard Android debug keystore for reproducible synthetic testing only — **do not store real financial data in debug-signed preview APKs** (see [`SECURITY.md`](./SECURITY.md)).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Expo SDK `58.1.5`, React `19.3.0`, React Native `0.88.2`, Expo Router, `@react-native-community/datetimepicker` |
| Language & Validation | TypeScript `6.0.3` (`--strict`), Zod `4.6.7`, `decimal.js` `10.6.0` |
| Encrypted Storage | `expo-sqlite` `58.0.20` (SQLCipher Community Edition), `expo-secure-store`, `expo-local-authentication` |
| Backup Cryptography | `@noble/ciphers` `2.5.0` (AES-256-GCM), `@noble/hashes` `2.5.1` (PBKDF2-HMAC-SHA256), `fflate` `0.8.4` |
| Automated Verification | Jest `30.5.2`, `better-sqlite3` `12.4.1`, `react-test-renderer`, Maestro `2.14.0` (SHA-256 pinned), Android 36 KVM Emulator |

---

## Verification & Testing Strategy

ShiftWallet enforces **real-database verification** (never shallow mocks of the accounting engine):

- **Local Suite (`31` test suites / `150` tests):**
  - Domain math, double-entry invariants, shift/break/overnight/rotation & monthly payroll engines
  - Real SQLite persistence, forward migrations (`v1 → v2 → v3 → v4 → v5 → v6`), enum/FK enforcement, Account Groups, multi-currency isolation, shared bills, FX, Gameya, recurring dedup, & mid-swap restore rollback fault injection
  - UI route integration tests wired to real in-memory SQLite (`ScreenRoute` pattern), RTL/BiDi, SafeArea modal, grouped pickers, collapsible categories, break preview, & keyboard regression tests
  - Static guards (`noNetwork.test.ts`, `maestroFlowIds.test.ts`, `workflowRules.test.ts`)
- **Android Native + SQLCipher E2E (GitHub Actions Standard `ubuntu-latest` + KVM):**
  - Release APK build with R8 minification (`x86_64` for emulator, `arm64-v8a` for physical device verification), `apksigner` + `aapt2` + `libexpo-sqlite.so` checks
  - Isolated Maestro E2E flows with cold-restart persistence, real in-place APK upgrade testing (`v0.4.1 → v0.4.3`), fresh-install cross-Keystore `.swbak` restore, on-device SQLCipher ciphertext verification (`check-encrypted-db.py`), and strict `logcat` ANR auditing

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
| **Phase 4.2 (`v0.4.2`)** | Consolidated Bugfix & UX (`R01–R15`, Schema v5 Account Groups `F02`, SafeArea Modals, Stable People/Work Selection, 40 Currencies & 3-Decimal KWD Isolation, Cascade Unarchive, `DatePickerField`, `B-023`–`B-030`) | **PASS (`142/142`)** | **PASS** (`R01–R13/R15`, real `v0.4.1 → v0.4.2` upgrade, `phase41` + `phase4` + fresh restore, `v0.4.2` ARM64 APK, `0` ANRs) | Superseded by `v0.4.3` (`phase-4.2-v0.4.2-verified`) |
| **Phase 4.3 (`v0.4.3`)** | Consolidated UX, Shift Time/Breaks & Monthly Payroll Rules (`Schema v6`, Inline `+ New Group`, Grouped `AccountPickerField`, Collapsible Categories, Native 24h `TimePickerField`, Paid/Unpaid Breaks + 4-Metric Preview, Monthly Rest Days + 1-Tap Reclassification + Absence Divisor) | **PASS (`150/150`)** | **PASS** (`v042+v043` `52542813926`, real `v0.4.1 → v0.4.3` upgrade `52557499051`, `phase41` `52560925050`, `phase4` + fresh restore `52564756243`, `v0.4.3` ARM64 APK `52566919576`, `0` ANRs; hardware-only items tracked as `NOT RUN`) | Verified (`phase-4.3-v0.4.3-verified`, awaiting owner approval for Phase 5) |
| **Phase 5** | Multi-Books, Bulk Edit/Rules, Encrypted Attachments, PDF/XLSX Export, `.ics`, 10k+ Perf | Not started | Not started | Planned ([`PHASE_5_TO_8_PLAN.md`](./docs/PHASE_5_TO_8_PLAN.md)) |
| **Phase 6** | Money Manager `.mmbak` Read-Only Inspector, Dry-Run & Atomic Idempotent Importer | Not started | Not started | Planned (gated on owner approval) |
| **Phase 7** | Optional Opt-In Cloud Backup, Calendar Sync, Conflict Queue, Smart Inbox/OCR | Not started | Not started | Planned |
| **Phase 8** | Optional Local/Privacy-First Insights & Production Keystore Distribution | Not started | Not started | Planned |

---

## Documentation Index
- [`SECURITY.md`](./SECURITY.md) — Threat model, cryptography, debug-keystore notice, vulnerability reporting
- [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) — Open-source dependency licenses (including SQLCipher BSD-3-Clause)
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) & [`docs/DATABASE_SCHEMA.md`](./docs/DATABASE_SCHEMA.md) — System architecture and schema
- [`docs/ENGINEERING_LESSONS.md`](./docs/ENGINEERING_LESSONS.md) & [`docs/BUGS.md`](./docs/BUGS.md) — Root-cause engineering log (`B-001`–`B-030`)
- [`docs/PHASE_REPORTS/PHASE_4_1_FIXES.md`](./docs/PHASE_REPORTS/PHASE_4_1_FIXES.md) — `v0.4.2` consolidated bugfix & UX report (`R01–R15`)
- [`docs/PHASE_REPORTS/PHASE_4_3_UX_AND_WORK.md`](./docs/PHASE_REPORTS/PHASE_4_3_UX_AND_WORK.md) — `v0.4.3` UX, shift time/breaks & monthly payroll rules report
- [`docs/UPGRADE_TEST_PLAN_0_4_0_TO_0_4_1.md`](./docs/UPGRADE_TEST_PLAN_0_4_0_TO_0_4_1.md) — Zero-data-loss upgrade verification plan
- [`docs/PHASE_5_TO_8_PLAN.md`](./docs/PHASE_5_TO_8_PLAN.md) — Future phases planning roadmap

---

## License

**Copyright (c) 2026 Saif Mohammed. All Rights Reserved.**  
This repository is **Source-Available** for portfolio evaluation and code review only; it is **not** licensed under an open-source license. Please see [`LICENSE`](./LICENSE) for full terms.
