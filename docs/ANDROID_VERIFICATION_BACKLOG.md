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


