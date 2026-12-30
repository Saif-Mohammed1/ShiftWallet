# ShiftWallet — Phase 5 (`v0.5.0`) Advanced Power Features & Work Calendar Notes/Badges Report

**Release:** `v0.5.0` (`versionCode: 8`, `schema v7`)  
**Release Commit (APK):** `5764ca92f6aa49fdadfb021bb0dfa3f8edf846c4`  
**Checkpoint Tag:** `phase-5-v0.5.0-verified`  
**Status:** Verified locally (`34/34` Jest suites, `160/160` tests, `tsc --strict` 0 errors, `expo-doctor` 20/20, `check:sdk` OK, zero new npm dependencies) and on real Android 36 + SQLCipher KVM emulator (`5/5` E2E suites PASS, `0` app ANRs across all runs) — **awaiting owner physical-phone review and approval before Phase 6**.

---

## 1. Scope Implemented in `v0.5.0` (Work Calendar Enhancements + Phase 5 Power Features)

1. **Work Calendar Color-Coded Badges, 4-Way Leave Reclassification & Per-Day Notes (`src/data/migrations/007_phase5_power_features.ts`, `src/services/work/workCoreService.ts`, `src/features/work/WorkScreenRoute.tsx`):**
   - Visual color-coded calendar indicators per day:
     - `W` (purple) — Scheduled shift
     - `✓` (green) — Completed shift
     - `إ` / `L` (blue `#0284C7`) — Paid Monthly Rest / Annual Leave (`0` deduction)
     - `م` / `S` (amber `#D97706`) — Sick Leave
     - `غ` / `A` (red `#DC2626`) — Unpaid Absence (deducted)
     - `•` — Daily freeform note indicator
   - 1-tap 4-way leave reclassification directly on the Calendar day detail card (switching cleanly between Paid Rest, Annual, Sick, and Unpaid Absence while preserving audit history).
   - Per-day freeform notes (`work_day_notes` table, works on empty off-days as well as shift/leave days) plus optional notes on individual shifts and leave events.

2. **Multi-Book Support (`src/services/phase5/bookService.ts`, `src/features/settings/DiagnosticsScreenRoute.tsx`, `src/features/shell/AppContext.tsx`):**
   - Create isolated books (e.g., Personal EGP, Side Business USD) with automatic book-scoped seeded bilingual category/tag trees (`${bookId}_` IDs, zero PK collision).
   - Book switcher persisted across cold restarts, rename support, and safe archive guard preventing archiving the last active book.

3. **Offline Auto-Categorization Rules & Audited Bulk Edit (`src/services/phase5/rulesAndBulkService.ts`, `src/features/finance/RulesManagerModal.tsx`, `src/features/finance/FinanceScreenRoute.tsx`):**
   - Create deterministic offline keyword/pattern auto-categorization rules with dry-run preview before applying.
   - Retroactive bulk apply executes strict **append-only reverse + repost reclassification** (never mutating posted ledger rows) and writes `audit_events` entries while keeping every journal balanced (`SUM(book_amount_minor) = 0`).

4. **Encrypted Attachments Vault & `.swbak` `formatVersion: 2` (`src/services/phase5/attachmentVaultService.ts`, `src/platform/native/attachmentFiles.ts`, `src/services/backup/backupPackage.ts`):**
   - Per-file `AES-256-GCM` encryption with keys derived from the OS Keystore master key + unique salt/nonce, strict 10 MB file-size cap, and path-traversal protection.
   - Portable `.swbak` `formatVersion: 2` (`appVersion: 0.5.0`) bundles encrypted attachments alongside the SQLCipher database, re-encrypts vault files under the destination device's Keystore key during cross-Keystore fresh-install restores, and remains **100% backward-compatible with `.swbak` v1**.

5. **Rich Export Suite — Pure TypeScript `.xlsx` & `%PDF-1.4` / RTL HTML (`src/services/phase5/richExportService.ts`):**
   - Zero new npm dependencies (uses already-bundled `fflate`).
   - 5-sheet OpenXML Excel workbook (`.xlsx`: `Accounts`, `Transactions`, `Budgets`, `Shifts`, `Payroll`) verified by unzipping and validating XML worksheets.
   - Multi-page `%PDF-1.4` financial & payroll statement plus RTL Arabic/English HTML statement export.

6. **Calendar `.ics` Export / Idempotent Import (`T41`) & Privacy-Filtered Shareable Schedule (`T43`) (`src/services/phase5/calendarIcsService.ts`, `src/features/work/WorkScreenRoute.tsx`):**
   - RFC 5545 `VEVENT` export/import with `TZID` and overnight shift support; idempotent import deduplication via `ics_sync_links.ics_uid` (`T41`).
   - Privacy-filtered shareable schedule (`T43`) strips all wages, salaries, rates, currency amounts, and financial metadata before sharing.

7. **10,000+ Transaction & 1,000+ Shift Scale Benchmark (`T54`, `tests/perf/scaleBenchmark.test.ts`):**
   - Seeded **10,001 transactions** and **1,000 shifts** in real SQLite (`better-sqlite3`):
     - Paginated 50-row monthly register query: **`8.78 ms`** (budget `< 50 ms`).
     - Monthly spending analytics query: **`6.11 ms`** (budget `< 150 ms`).
     - `EXPLAIN QUERY PLAN` verified **`USING INDEX`** on both `financial_transactions` and `shifts`.
     - Full ledger invariant check: `verifyAllJournalsBalanced().ok === true`.

8. **Honest Scope Disclosure (Deferred Optional Item):**
   - **Android Native Home-Screen `AppWidgetProvider`** (marked optional in `docs/PHASE_5_TO_8_PLAN.md` §5.3) was intentionally deferred to **Phase 7** to avoid premature native widget-bridge maintenance overhead while keeping zero extra dependencies.

---

## 2. Verification Matrix (Local vs. Android 36 Emulator vs. Physical Phone)

| Check / Suite | Local (Jest / SQLite / `tsc`) | Android 36 + SQLCipher KVM Emulator | Physical Phone |
|---|---|---|---|
| TypeScript `--strict` + SDK + Doctor | **PASS** (`0` errors, `expo-doctor` `20/20`, `check:sdk` up to date, `0` new npm deps) | N/A | N/A |
| Jest Suite (`34/34` suites, `160/160` tests) | **PASS** (`phase5PowerFeatures.test.ts`, `phase5UiAcceptance.test.tsx`, `scaleBenchmark.test.ts`, `schemaUpgradeV2ToV4.test.ts` v2→v7) | N/A | N/A |
| `T54` Scale Benchmark (`10,001` txns + `1,000` shifts) | **PASS** (`register50Ms=8.78`, `monthlyAnalyticsMs=6.11`, `USING INDEX`, balanced ledger) | N/A | N/A |
| Fast CI (GitHub Actions) | N/A | **PASS** (run [`52644713749`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52644713749)) | N/A |
| `phase5` E2E (Rules create/preview/apply, AES-256-GCM Attachment Vault, Work day notes + Privacy Share `OpsTeamP5`, Multi-Book `SideBookP5` USD isolation + cold restart, `.swbak` v2, SQLCipher) | **PASS** | **PASS** (run [`52625991665`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52625991665), `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| Real In-Place Upgrade (`v0.4.1` `versionCode=5` schema `v4` → `v0.5.0` `versionCode=8` schema `v7` via `adb install -r`) | **PASS** (`schemaUpgradeV2ToV4.test.ts`) | **PASS** (run [`52628597775`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52628597775), `2,780.00 EGP` + `PreUpgradeMeal` + `SaraLegacy` + `OpsEng` + `0.5.0`, `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| `v042` + `v0.4.3` Regression (`R01–R10`, TimePicker, Paid/Unpaid Breaks, Monthly Rules, Groups, KWD) | **PASS** | **PASS** (run [`52634761778`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52634761778), `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| `phase4` Integrated + Swap-Rollback + Cross-Keystore `.swbak` v2 Fresh-Install Restore | **PASS** | **PASS** (run [`52640989005`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52640989005), `SWAP ROLLBACK OK`, `pm clear` cross-Keystore restore `55,000.00`, `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| `phase41` UX Regression (`U01–U23`, keyboard search, Reports bar chart drill-down, cold restart) | **PASS** | **PASS** (run [`52644712065`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52644712065), `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| Clean `arm64-v8a` Personal Release APK (`versionCode=8`, `test_diagnostics_enabled=0`) | **PASS** (`workflowRules.test.ts`) | **PASS** (run [`52646296391`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52646296391), Artifact `18196809210`, `38,535,102 B`, `allowBackup=false`, V2 cert `fac61745...033b9c`, SHA-256 `5539a384f5cd6496fb2184cfc8484d5a1e1002f58d4f6436937962d9060cfc16`) | **NOT RUN** (ready for in-place install over `v0.4.3`) |
| Hardware-Only Items (`R14`: App Lock real biometrics, GRANTED OS notification delivery, external SAF folder picker, physical device upgrade/cold-start, OneUI TimePicker ergonomics) | Unit/Mock only | **NOT RUN** | **NOT RUN** |
