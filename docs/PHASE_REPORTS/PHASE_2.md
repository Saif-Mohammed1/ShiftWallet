# ShiftWallet — Phase 2 Completion & Verification Report

- **Date:** 2026-12-28
- **Status:** **READY FOR OWNER APPROVAL** (Phase 3 is NOT started until explicit owner sign-off)
- **Verified Release APK:**
  - `apk_sha256`: `43c3e03ce2c1fe27aa0355db69e17b6693e4e7431a553dc925239622ea27bbfc`
  - `apk_bytes`: `38,464,700` bytes
  - `apk_inputs_hash`: `04b3c913671c72516ad1ad6ff281d49a41000c06849bad11d0f3e3d82537e88e`
  - `applicationId`: `com.shiftwallet.app`, `minSdkVersion: 24`, `targetSdkVersion: 36`, V2 signed, `assets/index.android.bundle` (Hermes bytecode) + `lib/x86_64/libexpo-sqlite.so` (SQLCipher 4.17.0 community).
  - Reused byte-for-byte via `apk-pointer` across runs [52197382543](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52197382543) and [52203864111](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52203864111).

---

## 1. Compliance Matrix Against Owner's 10 Mandatory Requirements

| # | Owner Requirement | Status | Concrete Evidence |
|---|---|---|---|
| **1** | Fix bottom tabs & `SafeArea` at root cause for real Android 36 devices (not a Maestro workaround) | **VERIFIED ON ANDROID 36** | Built [`ShiftWalletTabBar`](../../src/features/shell/ShiftWalletTabBar.tsx) (`paddingBottom: Math.max(insets.bottom, 24) + 8`, `minHeight: 56dp` `Pressable` buttons, crisp glyphs `⌂ ◈ ◷ ▤ ⚙`, `initialWindowMetrics` on `SafeAreaProvider`). Verified visually in all 4 `after-flow.png` screenshots and interactively across every tab switch in runs `52197382543` & `52203864111`. |
| **2** | Audit B-003 (`ExpoSqliteDriver`): atomicity, concurrency serialization, keyed connection, full rollback, double-tap duplicate prevention | **VERIFIED (LOCAL + ANDROID)** | [`ExpoSqliteDriver`](../../src/platform/native/expoSqliteDriver.ts) serializes every op (`execute/run/get/all/transaction/close`) through one promise queue, executes `BEGIN IMMEDIATE / COMMIT / ROLLBACK` on the single keyed `this.db` handle (zero `withExclusiveTransactionAsync`), fails closed after `close()`. [`openDatabaseAtPath`](../../src/platform/native/openDatabaseAt.ts) defaults `{ useNewConnection: true }` + `PRAGMA foreign_keys = ON; journal_mode = WAL; busy_timeout = 5000;`. [`useActionLock`](../../src/ui/hooks/useActionLock.ts) prevents same-frame double-taps (`tests/platform/expoSqliteDriver.test.ts`, `tests/ui/financeAndDiagnosticsRoute.test.tsx`). |
| **3** | Complete all remaining Phase 2 requirements per Master Spec & Engineering Lessons | **VERIFIED (LOCAL + ANDROID)** | Migration 002 (`reconciliation_sessions`, `holds`, `debt_agreements`, append-only `debt_events`, `budgets`, `budget_allocations`, `import_batches`, `import_items`); [`PeopleDebtService`](../../src/services/peopleDebtService.ts), [`RefundHoldService`](../../src/services/refundHoldService.ts), [`ReconciliationService`](../../src/services/reconciliationService.ts), [`BudgetService`](../../src/services/budgetService.ts), [`ExportService`](../../src/services/exportService.ts), [`AppLockService`](../../src/services/security/appLockService.ts), [`HomeScreenRoute`](../../src/features/home/HomeScreenRoute.tsx), upgraded [`FinanceScreenRoute`](../../src/features/finance/FinanceScreenRoute.tsx) & [`DiagnosticsScreenRoute`](../../src/features/settings/DiagnosticsScreenRoute.tsx). |
| **4** | Test encryption, backup, restore, key management, key loss, wrong password without ever creating an empty DB over existing data | **VERIFIED (LOCAL + ANDROID)** | Encrypted `.swbak` (ZIP + AES-256-GCM with manifest AAD + PBKDF2-HMAC-SHA256 100k rounds + canonical SHA-256 table checksums). Atomic [`restoreToNewFile`](../../src/services/backup/restoreToNewFile.ts) stages into a new encrypted DB, checks all 12 exact append-only triggers, `integrity_check`, `foreign_key_check`, row counts, checksums, double-entry balance, and swaps via `.previous`. Wrong password refused on Android (`52197382543`, live balance `680.00` untouched); key loss (`SQLCIPHER_KEY_MISSING_FOR_EXISTING_DB`), 1-byte ciphertext tamper, manifest AAD tamper, and `REAL`/`SYNTHETIC` cross-restore refusal verified in `tests/security/backupRestoreAndLock.test.ts`. |
| **5** | Test restoring `.swbak` onto a **fresh install** (not only the originating install/device) | **VERIFIED ON ANDROID 36** | Run `52197382543` (`phase2-fresh-install-restore` + `.ci/run-fresh-install-restore.sh`): pulled Install A's `9,789`-byte `.swbak` (`sha256=06835258df...`), ran `pm clear com.shiftwallet.app` wiping DB + Android Keystore key, staged `.swbak` into Install B (`uid=10192`), verified Install B started at `0.00`, restored `.swbak` to `880.00` under a **brand-new SQLCipher key**, cold restarted, and proved `install_a_db_sha256` (`ea45c9ad75...`) `!=` `install_b_db_sha256` (`2178bd4f74...`), with external `check-encrypted-db.py` `PASS`. |
| **6** | Run comprehensive local tests before spending GitHub Actions minutes | **VERIFIED** | Clean `npm@10.9.9 ci`, `expo install --check`, `expo-doctor` (20/20), `tsc --noEmit --strict` (0 errors), `jest --runInBand` (**18/18 suites, 88/88 tests PASS**), and `expo export --platform android` (3.3 MB `.hbc`) passed locally before CI dispatch. |
| **7** | Group compatible Android tests in one emulator boot with isolated data and independent artifacts/verdicts | **VERIFIED** | `.github/workflows/android-e2e.yml` (`flow=all`) ran all 4 isolated flows (`pm clear` per flow) inside ONE emulator boot in run `52197382543`, saving independent `flows/<name>/` artifacts (`flow-verdict.txt`, `encrypted-db-verdict.txt`, `device-sqlite-ls.txt`, `maestro.log`, `maestro.xml`, `after-flow.png`). Flow #4's Maestro scroll/keyboard fixes were re-verified cleanly in run `52203864111` reusing the exact same APK via `apk-pointer`. |
| **8** | Execute all previously unrun Android proofs: SQLCipher, wrong-key refusal, balances, cold-restart persistence, `REAL`/`SYNTHETIC` isolation | **VERIFIED ON ANDROID 36** | All 4 flows confirmed on real Android 36: `SQLCipher 4.17.0 community`, `Header: CIPHERTEXT`, `Wrong Key: REFUSED (SQLCIPHER_WRONG_KEY)`, `REAL/SYNTHETIC Isolation: ENFORCED`, `Integrity: OK`, balanced postings, exact balances (`880.00`, `958.00` / `42.00` / `980.00`, `680.00`→`880.00`), cold-restart persistence, and external Python `check-encrypted-db.py` `plain_sqlite3_refusal=REFUSED`. |
| **9** | Never claim PASS on build or screen render alone; verify actual DB, balances, and balanced ledger invariants | **VERIFIED** | Every passing flow pulled `shiftwallet_real.db` (`372,736` bytes, `wal=0`), verified ciphertext header + `sqlite3` refusal externally, verified exact arithmetic across cold restarts, verified `diag-ledger-balanced-pass` in-app, verified `.previous` atomic swap file on disk, and confirmed zero JS/SQLite fatal errors in `logcat.txt`. |
| **10** | Document B-001..B-006 (plus B-007 & B-008) and new lessons in `ENGINEERING_LESSONS.md` | **VERIFIED** | Documented in [docs/BUGS.md](../BUGS.md) (B-001..B-008) and [docs/ENGINEERING_LESSONS.md](../ENGINEERING_LESSONS.md) (Section 15, Lessons 43–50) with regression tests in `tests/config/workflowRules.test.ts`, `tests/platform/expoSqliteDriver.test.ts`, `tests/platform/openDatabaseAt.test.ts`, `tests/ui/shellScreens.test.tsx`, and `tests/ui/financeAndDiagnosticsRoute.test.tsx`. |

---

## 2. Independent Android E2E Flow Evidence (All 4 Flows PASS on Identical Verified APK)

APK SHA-256 across all 4 flows: `43c3e03ce2c1fe27aa0355db69e17b6693e4e7431a553dc925239622ea27bbfc`

| Flow | Run ID | Duration | Maestro | Pulled DB Size (`wal`) | External `check-encrypted-db.py` | Key Verified Assertions |
|---|---|---|---|---|---|---|
| `phase2-sqlcipher-smoke` | [52197382543](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52197382543) | 2m 43s | **PASS** | `372,736` B (`0` B) | **PASS** (`CIPHERTEXT` `ff697b79...`, `REFUSED`) | SafeArea tabs, `SQLCipher 4.17.0`, `Wrong Key: REFUSED`, `REAL/SYNTHETIC Isolation: ENFORCED`, Cash `1,000.00` → Expense `120.00` → `880.00`, cold restart `880.00` + balanced ledger |
| `phase2-finance-people-budgets` | [52203864111](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52203864111) | 5m 54s | **PASS** | `372,736` B (`0` B) | **PASS** (`CIPHERTEXT` `b7352b89...`, `REFUSED`) | Cash `1,000.00` → Lend `100` → Recover `40` → Borrow `30` → Repay `12` → Consent + Mutual Offset `18` (`Cash 958.00`, `Rec 42.00`, `Net Worth 1,000.00`) → Monthly Budget `500.00` → Reconciliation `958→980` → cold restart `980.00` + balanced ledger |
| `phase2-backup-restore` | [52197382543](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52197382543) | 3m 39s | **PASS** | `372,736` B (`0` B) + `.previous` (`372,736` B) | **PASS** (`CIPHERTEXT` `1ba64f9d...`, `REFUSED`) | Create `.swbak` at `880.00` → mutate to `680.00` → wrong password refused (`680.00` untouched) → correct password atomic restore back to `880.00` → cold restart `880.00` + balanced ledger |
| `phase2-fresh-install-restore` | [52197382543](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52197382543) | 1m 10s | **PASS** | `372,736` B (`0` B) + `.previous` (`372,736` B) | **PASS** (`CIPHERTEXT` `7b26bebc...`, `REFUSED`) | Install A `.swbak` (`9,789` B, `sha256=06835258df...`) → `pm clear` wipes DB + Keystore key → Install B starts at `0.00` → restores to `880.00` under brand-new key (`install_a_db_sha256=ea45c9ad75...` `!=` `install_b_db_sha256=2178bd4f74...`) → cold restart `880.00` + balanced ledger |

---

## 3. Clear Separation: Android-Proven vs Local-Only vs Not Yet Implemented

### A. Verified on Real Android 36 + SQLCipher Release APK + Local Jest/SQLite
- SQLCipher 4.17.0 real file encryption on device (`372,736` B ciphertext, refused by plain `sqlite3`, zero plaintext fallback).
- Wrong-key probe refusal (`SQLCIPHER_WRONG_KEY`), `REAL`/`SYNTHETIC` isolation enforcement, `PRAGMA integrity_check` & `foreign_key_check`, balanced double-entry ledger invariant.
- Opening balance (`T01`), Expense (`T02`), People/IOUs Lend/Recover/Borrow/Repay/Consent Mutual Offset (`T05–T07`), Monthly Budgets (`T57`), Account Reconciliation (`T14`), Cold-Restart Persistence across all scenarios.
- Encrypted `.swbak` creation, wrong-password refusal leaving live data intact (`T19`), atomic `restoreToNewFile` with `.previous` swap (`T20`), and **Fresh-Install Restore onto wiped device with new Keystore key (`T20`)**.
- Android 36 Edge-to-Edge `ShiftWalletTabBar` with SafeArea bottom inset & crisp glyphs (`B-007`).

### B. Verified Locally on Real SQLite (`better-sqlite3`, 18/18 Suites, 88/88 Tests) — Not Separately Driven Through Android Maestro UI
- Transfer with fee (`T03`), multi-category split (`T04`), mixed bill cash+borrowed (`T56`), shared bill split (`T08`).
- Refunds & duplicate/excess refund guard (`T09`), pending holds & release (`T10`).
- Multi-currency exchange FX & precision difference (`T12`, `T13`), invalid money/float/overflow refusal (`T45`).
- Archived account write refusal (`T15`), stable category/tag rename (`T16`), multi-tag OR/AND non-duplication (`T39`), liquidity-class enum enforcement (`T63`).
- Reversal/undo audit trail & same-frame double-tap mutex (`T47`), concurrent `ExpoSqliteDriver` serialization & rollback (`T46`), key-loss fail-closed refusal (`SQLCIPHER_KEY_MISSING_FOR_EXISTING_DB`), 1-byte `.swbak` ciphertext tamper & manifest AAD tamper & `REAL`/`SYNTHETIC` cross-restore refusal (`T19`), CSV UTF-8 BOM & JSON export reconciliation (`T62`), and App Lock PIN hash/biometrics (`S01`).

### C. Explicitly Not Implemented Yet (Scheduled for Phase 3+)
- **Phase 3 (Work Core):** Jobs, Shift Templates, Rotation Patterns, Overnight/DST shifts, Payroll Engine, Pay Receipt ↔ Ledger link (`W01–W20`, `T23–T38`).
- **Phase 4+:** Gameya (`F16 / T11`), Recurring/Scheduled bills (`F13 / T17–T18 / T48`), Integrated Reports & Cashflow Forecast (`X01–X08`), Import Deduplication/Quarantine & `.mmbak` migration (`Sec 9 / T21–T22`).

---

## 4. GitHub Actions Resource Consumption & Constraints Check

- **Zero EAS, zero paid services, zero real user financial data or `.mmbak` files used.**
- **ShiftWallet cumulative usage (21 workflow runs total, Fast CI + Android E2E):**
  - Actual execution time: **`143m 21s`**
  - Estimated billed minutes (rounded up per job): **`~168 min`**
- **Estimated combined account usage (`language-notebook` ~1,225 min + `ShiftWallet` ~168 min):**
  - **`~1,393 min` / `1,600 min` hard stop** (`2,000 min` GitHub Free tier) — **~207 minutes remaining below the hard stop**.
  - *(Note: GitHub Account Billing page remains the authoritative source of truth for exact billed minutes.)*
