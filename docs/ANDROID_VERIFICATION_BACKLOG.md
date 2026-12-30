# ShiftWallet — Android Device Verification Backlog

> **Policy:** Local Jest / `better-sqlite3` tests prove logic and SQLite invariants, **never** real Android device execution. Every item below stays explicitly tracked here until verified on a real Android emulator or physical Android device (with real SQLCipher, Android Keystore, and inspected artifacts).

---

## 1. Remaining Phase 2 Items (Verified Locally Only — Not Yet Driven on Android)

| Test / Requirement | Local Status | Planned Android Verification Batch |
|---|---|---|
| **T03** Transfer with fee (Bank → Cash, fee 5) | PASS (`tests/db/ledgerPersistence.test.ts`) | Batched Finance/Work Android E2E (Phase 3 run) |
| **T04** Multi-category split purchase (600 = 300+200+100, reject 599) | PASS (`tests/db/ledgerPersistence.test.ts`) | Batched Finance/Work Android E2E |
| **T08** Shared bill split (200 = 120 personal + 80 receivable) | PASS (`tests/db/phase2FinanceServices.test.ts`) | Batched Finance/Work Android E2E |
| **T09** Expense refund & duplicate/excess refund refusal | PASS (`tests/db/phase2FinanceServices.test.ts`) | Batched Finance/Work Android E2E |
| **T10** Pending hold lowers available without altering posted; release restores | PASS (`tests/db/phase2FinanceServices.test.ts`) | Batched Finance/Work Android E2E |
| **T12 / T13 / T45** Multi-currency FX, exact 1.19 rounding diff, float/overflow refusal | PASS (`tests/domain/money.test.ts`, `tests/db/ledgerPersistence.test.ts`) | Local domain proof; spot-check multi-currency on Android in Phase 4 |
| **T15 / T16 / T39 / T63** Archived account refusal, stable rename, multi-tag OR/AND, liquidity_class enum | PASS (`tests/db/ledgerPersistence.test.ts`, `tests/db/enumEnforcement.test.ts`) | Batched Phase 4 Finance/Reports E2E |
| **T47** Append-only reversal UI + double-tap duplicate prevention on device | PASS (`tests/ui/financeAndDiagnosticsRoute.test.tsx`) | Batched Phase 3 Android E2E |
| **T56** Mixed bill (20 cash + 10 borrowed = single 30 expense) | PASS (`tests/db/ledgerPersistence.test.ts`) | Batched Phase 4 E2E |
| **T62** CSV (UTF-8 BOM) & JSON export file read-back on Android filesystem | PASS (`tests/db/phase2FinanceServices.test.ts`) | Batched Phase 3 Android E2E |
| **S01** App Lock PIN + Biometric prompt on Android | PASS (`tests/security/backupRestoreAndLock.test.ts`) | Phase 4 Android E2E / physical device |

---

## 2. Phase 2 Conditional-Approval Security & Reliability Proofs

1. **Failed / Interrupted Restore Mid-File-Swap Recovery (`restoreToNewFile` + `backupFiles`):**
   - **ANDROID 36 VERIFIED** in runs [52234231514](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52234231514) & [52239413452](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52239413452): On-device isolated scratch SQLCipher self-test (`runSwapRollbackSelfTest` via `diag-run-swap-selftest-btn`) intentionally threw mid-swap after moving `active → .previous` and deleting `active`, caught `RESTORE_SWAP_FAILED`, rolled `.previous` back automatically, and verified original encrypted sentinel rows survived intact (`SWAP ROLLBACK OK (RESTORE_SWAP_FAILED)`). Also verified locally (`tests/security/backupRestoreAndLock.test.ts`).
2. **Direct, Safe Proof of Distinct SQLCipher Keys Across Fresh Installs (Zero Key Leak, Test-Gated):**
   - **ANDROID 36 VERIFIED** in runs [52225377953](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52225377953) & [52239413452](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52239413452): one-way domain-separated `SHA-256` fingerprint (`computeKeyFingerprint`) is now strictly gated behind `isTestDiagnosticsEnabled()` (`EXPO_PUBLIC_ENABLE_TEST_DIAGNOSTICS=1` on `x86_64` test APKs, `0` on `arm64-v8a` personal builds):
     - Phase 4 Install A (`phase4-integrated`): `Key FP: 34670e002ea660a5`
     - Phase 4 Install B (`phase4-fresh-install-restore` after `pm clear`): `Key FP: 92b4c842ae3bc7be` (`install_b_db_sha256=576876c32e...` ≠ `install_a_db_sha256=ff914c7f0a...`)
3. **Strict ANR Root-Cause Audit (Requirement #4):**
   - **ENFORCED IN CI** (`.ci/verify-artifacts.sh` fails any run whose `logcat.txt` contains `ANR in com.shiftwallet.app`). Verified `0` app ANRs in runs `52225377953` and `52239413452`.
4. **ARM64 (`arm64-v8a`) Release APK Verification (Requirement #7):**
   - **BUILD & BINARY VERIFIED** in run [52227318852](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52227318852) (Phase 3 checkpoint; Phase 4 `arm64-v8a` build uses `EXPO_PUBLIC_ENABLE_TEST_DIAGNOSTICS=0` and can be dispatched on owner request once ready to sideload onto a physical phone, keeping shared CI quota safely under 1,600 min).

---

## 3. Phase 3 & Phase 4 Android Status vs Remaining Local-Only Items

- **PHASE 3 — ANDROID 36 VERIFIED** in run [52225377953](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52225377953) (`.maestro/phase3-work-payroll.yaml`).
- **PHASE 4 — ANDROID 36 VERIFIED** in run [52239413452](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52239413452) (`.maestro/phase4-integrated.yaml` + `.maestro/phase4-fresh-install-restore.yaml`):
  - Recurring bill (`Rent`, `1,000`) create + materialize + post once + cold-restart deduplication (`T17/T18`).
  - Egyptian Gameya `50,000` (`10×5,000`), 3 turns paid → payout → Receivable `0.00`, Liability `35,000.00`, Liquid `54,000.00` (`T11`).
  - Work job + overnight shift (`900m`) + honest `PERMISSION_DENIED` shift reminder (`T40`) + finalized payroll + `1,000` partial receipt (unreceived `5,000` excluded from liquid).
  - Unified Home Dashboard (`55,000.00`, Net Worth `20,000.00`, Work Profit `6,000.00`, Net/hr `400.00`, Active Gameya `1`, Reminders `1`, Posted Txns `7`) & Live Reports (Overview Savings Rate, Work Profit, Non-Posting Forecast Scenario `T38`).
  - On-device SQLCipher security check + **On-Device Mid-Swap Rollback Self-Test (`SWAP ROLLBACK OK`)**.
  - **Full Integrated DB encrypted `.swbak` backup (`36,107` B) & atomic restore** on BOTH same install (rolling back decoy `500` expense) AND fresh `pm clear` install (new Keystore key `92b4c842ae3bc7be`).
- **LOCAL-ONLY (Not Yet Driven Separately Through Android Maestro UI):**
  - Phase 3 edge UI flows: `T24` overlapping breaks UI, `T25` DST ambiguity UI, `T26/T27` rotation override UI, `T28/T29` daily+weekly OT conflict UI, `T30` effective-dated rate version UI, `T50` overpayment credit UI.
  - Phase 4 edge UI flows: `T48` skip + template edit UI, Installment plan & Savings Goal (`ALLOCATED_SAVINGS`) UI taps, `T35` work-expense refund UI & double-link refusal UI, `T37` zero-hour `N/A` hourly UI, `X08` multi-day work-vs-off-day spend comparison UI, `v2 → v3 → v4` on-device upgrade from an older installed APK.
  - **Real OS Notification Delivery (`W09 / T40` Granted-Permission Path):** Currently `honestDeniedNotificationPort` discloses `PERMISSION_DENIED` honestly (no fake `SCHEDULED` success). End-to-end delivery of real local Android notifications **after granting OS notification permission** (via `expo-notifications` native module integration & real device trigger verification) remains tracked here for a future phase.
  - **Physical ARM64 Phone Verification:** Runtime installation, UX review, and future in-place update compatibility on the owner's physical ARM64 Android phone.

---

## 4. v0.4.2 (`Phase 4.1` Consolidated Fixes) Android Verification & Honest `R14` Backlog

- **ANDROID 36 + SQLCIPHER VERIFIED (All on identical app code `2d1a3d8` = `8acb0e0`, `0` app ANRs across all runs):**
  - **`v042-bugfix-acceptance` (run [52462494906](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52462494906), `6m 50s`):** `R01–R10` end-to-end including SafeArea modal buttons, Account Groups (`F02`, schema `v5`), duplicate-name (`Cash` CASH vs `Cash` BANK) disambiguation by `account_id`, 40-currency searchable picker + exact 3-decimal `10.500 KWD` isolated from EGP totals (`home-foreign-balances`) after cold restart, People/Work selection stability across 3 entities, effective-dated salary history (`6,000 → 7,000`), overnight `15:00–07:00` template (`15.0h`), parent/subcategory cascade unarchive, `DatePickerField`, Arabic localization, and search with open keyboard.
  - **Real `v0.4.1 → v0.4.2` In-Place Upgrade (`R12`, run [52464780710](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52464780710)):** Installed real `v0.4.1` baseline APK (`versionCode=5`, tag `phase-4.1-v0.4.1-baseline`), seeded synthetic data, upgraded via `adb install -r` to `v0.4.2` (`versionCode=6`), verified zero data loss, schema `v4 → v5` migration, cold-restart survival, and `CIPHERTEXT` DB refusal by plain `sqlite3`.
  - **Phase 4.1 UX Regression (`R11`, run [52476783681](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52476783681)):** `phase41-ux-acceptance` PASS (`823,296 B` ciphertext, `0` ANRs).
  - **Phase 4 Integrated Regression + Cross-Keystore Fresh-Install Restore (`R11/R13`, run [52481297134](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52481297134)):** `phase4-integrated` (`4m 43s`, `SWAP ROLLBACK OK`) + `phase4-fresh-install-restore` (`52s`, `86,812 B` `.swbak`, distinct DB SHA-256 `d62b273a...` → `a1298bd6...`, `Key FP: 04197e833b71cb32`, `0` ANRs).
  - **ARM64 Personal Release APK (`R15`, run [52492956101](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52492956101)):** `versionCode=6`, `versionName=0.4.2`, `arm64-v8a`, `test_diagnostics_enabled=0`, `allowBackup=false`, V2 cert `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` (compatible with `v0.4.1`), SHA-256 `7bf0b858a5f9a443eec810ceb6b06ac11d479e7936b65b317655d08fd17e6273`.
- **EXPLICITLY `NOT RUN` ON PHYSICAL DEVICE (`R14` — Never Claimed PASS):**
  1. **App Lock PIN + Real Biometric Hardware (`S01`):** Verified locally (`tests/security/backupRestoreAndLock.test.ts`, `tests/ui/phase41UxUpgrade.test.tsx`); physical phone fingerprint/face unlock is `NOT RUN`.
  2. **Android SAF External Folder/File Picker (`.swbak` export & import):** Verified via unit mocks & typecheck; real OS DocumentsUI picker interaction is `NOT RUN`.
  3. **Real OS Notification Delivery (`W09 / T40` Granted-Permission Path):** Honest `PERMISSION_DENIED` path is verified on Android 36; real OS notification firing after granting permission requires native notification integration + physical device verification (`NOT RUN`).
  4. **3-Button vs. Gesture Navigation & Third-Party Keyboards on Real Phone:** Gesture-navigation emulator SafeArea & Gboard behavior are verified in `52462494906`; physical-phone 3-button nav bar SafeArea was confirmed visually on the owner's Samsung device running `v0.4.2`; third-party IMEs (SwiftKey / Samsung Keyboard edge cases) remain tracked here.

---

## 5. v0.4.3 (Consolidated UX, Shift Time/Breaks & Monthly Payroll Rules) Android Verification

- **ANDROID 36 + SQLCIPHER VERIFIED (`0` app ANRs across all runs):**
  - **`v042` + `v0.4.3` Acceptance (run [52542813926](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52542813926), `6m 58s`):** Verified collapsible grouped `AccountPickerField`, Paid/Unpaid `BreakManagementFields` 4-metric preview (`15:00→07:00` `16.0h/15.0h` & `07:00→19:00` `12.0h/11.0h` + `720m` saved shift), Native 24h `TimePickerField` controls, monthly rest days & absence divisor UI, Account Groups, 3-decimal `KWD` isolation, cold restart, and `CIPHERTEXT` DB (`835,584 B`).
  - **Real `v0.4.1 → v0.4.3` In-Place Upgrade (run [52557499051](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52557499051)):** Upgraded `versionCode 5 → 7` (`schema v4 → v6`) via `adb install -r` without `pm clear`; preserved `2,780.00 EGP`, `PreUpgradeMeal`, `SaraLegacy`, `OpsEng` payroll, dynamic `0.4.3` version display, cold restart, and `CIPHERTEXT` DB (`823,296 B`).
  - **Phase 4.1 Regression (run [52560925050](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52560925050)):** `phase41-ux-acceptance rc=0`, `823,296 B` `CIPHERTEXT`, `0` ANRs.
  - **Phase 4 Integrated + Cross-Keystore Fresh-Install Restore (run [52564756243](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52564756243)):** `phase4-integrated rc=0` (`SWAP ROLLBACK OK`) + `phase4-fresh-install-restore rc=0` (`831,488 B` `CIPHERTEXT`, distinct DB SHA-256 `575d5958...` → `ec83e0f4...`, `0` ANRs).
  - **ARM64 Personal Release APK (run [52566919576](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52566919576), Artifact `18165161337`):** `versionCode=7`, `versionName=0.4.3`, `arm64-v8a`, `test_diagnostics_enabled=0`, `allowBackup=false`, V2 cert `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`, SHA-256 `1618cf01f4eb9a32bf8cd1d20370bedceccdb51658fc4762133059d4c1defa22`.
- **EXPLICITLY `NOT RUN` ON PHYSICAL DEVICE (Never Claimed PASS):**
  - Native Android 24-hour clock dialog ergonomics on physical Samsung OneUI (`TimePickerField` native trigger verified mounted/rendered on emulator; physical clock dialog interaction awaiting owner test).
  - Physical-phone `v0.4.2 → v0.4.3` in-place sideload upgrade, App Lock real biometrics (`S01`), Android SAF external picker, and GRANTED OS notification delivery (`W09 / T40`).

---

## 6. v0.5.0 (Phase 5 Power Features + Work Calendar Badges/Notes) Android Verification

- **ANDROID 36 + SQLCIPHER VERIFIED (`5/5` E2E suites PASS, `0` app ANRs across all runs, `CIPHERTEXT` DB verified):**
  - **`phase5` Acceptance (run [52625991665](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52625991665)):** Verified Auto-Categorization Rules create/preview/apply, AES-256-GCM Encrypted Attachment Vault, Work daily notes + Privacy-Safe Shareable Schedule (`OpsTeamP5`, zero salary leakage), Multi-Book `SideBookP5` USD isolation + cold restart, `.swbak` v2 backup, SQLCipher ciphertext, and balanced ledger.
  - **Real `v0.4.1 → v0.5.0` In-Place Upgrade (run [52628597775](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52628597775)):** Upgraded `versionCode 5 → 8` (`schema v4 → v7`) via `adb install -r` without `pm clear`; preserved `2,780.00 EGP`, `PreUpgradeMeal`, `SaraLegacy`, `OpsEng`, dynamic `0.5.0` About version, and SQLCipher ciphertext.
  - **`v042` + `v0.4.3` Regression (run [52634761778](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52634761778)):** `R01–R10`, Native 24h `TimePickerField`, Paid/Unpaid Breaks, Account Groups, and 3-decimal `KWD` isolation all PASS.
  - **`phase4` Integrated + Swap-Rollback + Cross-Keystore `.swbak` v2 Fresh-Install Restore (run [52640989005](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52640989005)):** `SWAP ROLLBACK OK` + `pm clear` fresh-install cross-Keystore `.swbak` v2 restore (`55,000.00` restored under new device key).
  - **`phase41` UX Regression (run [52644712065](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52644712065)):** `U01–U23`, keyboard-open search, Reports bar chart drill-down, and cold restart PASS.
  - **ARM64 Personal Release APK (run [52646296391](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52646296391), Artifact `18196809210`):** `versionCode=8`, `versionName=0.5.0`, `arm64-v8a`, `38,535,102 B`, `test_diagnostics_enabled=0`, `allowBackup=false`, V2 cert `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` (100% compatible with `v0.4.0–v0.4.3`), SHA-256 `5539a384f5cd6496fb2184cfc8484d5a1e1002f58d4f6436937962d9060cfc16`.
- **DEFERRED / EXPLICITLY `NOT RUN` ON PHYSICAL DEVICE (Never Claimed PASS):**
  - Android Native Home-Screen `AppWidgetProvider` (optional §5.3) — deferred to **Phase 7**.
  - Physical-phone `R14` hardware checks: real App Lock biometrics (`S01`), GRANTED OS notification delivery (`W09 / T40`), Android SAF external folder picker, physical-phone `v0.4.3 → v0.5.0` in-place sideload upgrade & cold start, and Samsung OneUI native TimePicker/keyboard ergonomics.

