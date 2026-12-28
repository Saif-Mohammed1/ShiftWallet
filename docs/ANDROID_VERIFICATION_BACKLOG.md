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
   - **LOCAL FAULT-INJECTION PASS** (`tests/security/backupRestoreAndLock.test.ts` — both mid-swap I/O interruption after moving live → `.previous` AND post-swap `openDatabaseAt` corruption failure automatically roll `.previous` back to `activePath` preserving live data intact). Still tracked for on-device fault-simulation when physical-device testing begins.
2. **Direct, Safe Proof of Distinct SQLCipher Keys Across Fresh Installs (Zero Key Leak):**
   - **ANDROID 36 VERIFIED** in run [52225377953](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52225377953): one-way domain-separated `SHA-256` fingerprint (`computeKeyFingerprint`) displayed cleanly on Diagnostics without leaking raw key material:
     - Install 1 (`phase3-work-payroll`): `Key FP: 10584d92c0f813f9`
     - Install A (`phase2-backup-restore`): `Key FP: 0a48ea4e9d5d5db2` (`db_sha256=4ee3bfc7cdbc...`)
     - Install B (`phase2-fresh-install-restore` after `pm clear`): `Key FP: 72ba9de0d0357baa` (`db_sha256=a13400386eb1...`)
3. **Strict ANR Root-Cause Audit (Requirement #4):**
   - **ENFORCED IN CI** (`.ci/verify-artifacts.sh` fails any run whose `logcat.txt` contains `ANR in com.shiftwallet.app`). Verified zero app ANRs in run `52225377953`.
4. **ARM64 (`arm64-v8a`) Release APK Verification (Requirement #7):**
   - **BUILD & BINARY VERIFIED** in run [52227318852](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52227318852): `apk_abi=arm64-v8a`, `apk_sha256=00ca41e867f81ac972e4a0ae069f39b2a1cc7426d4f0b181b9f80308dae0fc67` (`37,703,894` B), `lib/arm64-v8a/libexpo-sqlite.so` (`1,793,528` B), `assets/index.android.bundle` (`2,834,320` B), V2 signed, `allowBackup=false`, `useSQLCipher=true`. *(Note: Runtime installation & launch on a physical ARM64 Android phone remains to be verified by the owner once ready to sideload.)*

---

## 3. Phase 3 (Work Core) Android Status vs Remaining Local-Only Items

- **ANDROID 36 VERIFIED** in run [52225377953](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52225377953) (`.maestro/phase3-work-payroll.yaml`):
  - Multi-job creation (Monthly `6,000`), overnight shift (`15:00–07:00` + `60m` unpaid break = `900m` paid, `T23`), completing shift without touching cash (`T32`), finalizing period at `6,000.00`, advance `1,000` + partial `3,000` → Cash `4,000.00` & Outstanding `2,000.00` (`T33`), duplicate idempotency-key prevention (`T34`), cold-restart persistence, balanced double-entry ledger, and `565,248` B SQLCipher ciphertext verification.
- **LOCAL-ONLY (Not Yet Driven Separately Through Android Maestro UI):**
  - `T24` overlapping breaks UI entry & incomplete clock-out refusal (service + DB CHECK enforced)
  - `T25` DST spring-forward gap & fall-back ambiguity UI prompt
  - `T26 / T27` 4-on-4-off rotation regeneration & temporary override UI flow
  - `T28 / T29` Hourly daily+weekly overtime conflict UI walkthrough
  - `T30` Effective-dated rate version UI walkthrough across finalized vs open periods
  - `T36 / T37 / T50` Effective net hourly rate display & payroll overpayment credit UI walkthrough

