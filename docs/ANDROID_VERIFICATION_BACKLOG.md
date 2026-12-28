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

## 2. Phase 2 Conditional-Approval Security & Reliability Proofs (Required Before Release)

1. **Failed / Interrupted Restore Mid-File-Swap Recovery (`restoreToNewFile`):**
   - Prove via deterministic fault injection that an error during swap (`move` live→`.previous`, `move` staging→live, or post-swap verification failure) rolls `.previous` back cleanly to the live path and leaves original user data intact with zero empty-DB overwrite.
   - Verify locally AND include a safe fault-recovery check in Android E2E / diagnostics.
2. **Direct, Safe Proof of Distinct SQLCipher Keys Across Fresh Installs (Zero Key Leak):**
   - Never log, export, or display raw SQLCipher keys.
   - Compute a one-way, domain-separated, non-reversible key fingerprint (`SHA-256("shiftwallet-key-fp-v1:" || keyHex).slice(0, 16)`) exposed in Diagnostics/test evidence AND verify across `pm clear` fresh install that:
     - `install_a_key_fp != install_b_key_fp`
     - `install_a_db_sha256 != install_b_db_sha256`
     - Opening Install A's encrypted DB with Install B's key fails closed with `SQLCIPHER_WRONG_KEY`.
3. **Strict ANR Root-Cause Audit (Requirement #4):**
   - `hide_error_dialogs 1` in `.github/workflows/android-e2e.yml` only prevents Android 36 headless emulator's `Pixel Launcher` background ANR modal from occluding Maestro. It is **never** treated as a fix for any ANR.
   - Add an automated logcat assertion that fails the E2E run if `ANR in com.shiftwallet.app` or `Application Not Responding.*com.shiftwallet.app` ever occurs.
4. **ARM64 (`arm64-v8a`) Release APK Verification (Requirement #7):**
   - The emulator E2E builds `x86_64` for KVM speed. Before preparing any installable build for the owner's physical phone, compile and verify a real `arm64-v8a` Release APK (`lib/arm64-v8a/libexpo-sqlite.so`, Hermes bundle, V2 signature, manifest security flags).

---

## 3. Phase 3 (Work Core) Android E2E Targets

To be batched into a single-boot Android E2E run after all Phase 3 local tests pass:
- Multi-job creation, shift templates, repeating rotation pattern generation, overnight shift (`15:00–07:00` + `60m` unpaid break = `900m` paid), planned vs actual edit, overtime (`8h base + 2h @ 1.5x`), effective-dated rate version isolation, leave/absence handling, payroll period breakdown (`Expected` vs `Earned` vs `Received`), salary advance + partial receipt (`6000` approved / `1000` advance / `3000` partial → `4000` cash income, `2000` outstanding), idempotent double-confirm prevention (no duplicate ledger journal), cold-restart persistence, and SQLCipher DB inspection.
