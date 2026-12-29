# ShiftWallet — Acceptance Test Matrix Status (TEST_MATRIX.md)

Status as of **Phase 4 Ready for Owner Sign-Off (2026-12-28)**. Clearly separates **LOCAL PASS** (Node/Jest/real `better-sqlite3`, 25/25 suites, 118/118 tests), **ANDROID E2E PASS** (real KVM Android 36 + SQLCipher Release APK `b0d6b98a3f...` in run `52239413452`, plus Phase 2/3 runs `52197382543`, `52203864111`, `52225377953`, and ARM64 Release APK `00ca41e867...`), **Local only**, and **NOT IMPLEMENTED** (Phase 5+).

| Test ID | Feature IDs | Scope | Local Status | Android E2E Status | Test File |
|---|---|---|---|---|---|
| **T01** | F01, F02 | Opening Cash 1000 → no income, liquidity 1000 | **PASS** | **PASS** (runs `52197382543`, `52239413452`) | `tests/db/ledgerPersistence.test.ts`, `.maestro/phase2-sqlcipher-smoke.yaml` |
| **T02** | F01 | Expense 120 → cash 880, expense 120, postings balanced | **PASS** | **PASS** (runs `52197382543`, `52239413452`) | `tests/db/ledgerPersistence.test.ts`, `.maestro/phase2-sqlcipher-smoke.yaml` |
| **T03** | F01 | Transfer 100 bank→cash, fee 5 → liquid falls 5, income unchanged | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T04** | F05 | Purchase 600 split 300/200/100 → cash credited once, 599 rejected | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T05** | F06 | Lend 100, recover 40 → receivable 60, no income/expense | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T06** | F06 | Borrow 30, repay 12 → liability 18, no income/expense | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T07** | F06 | Explicit same-person mutual offset 18 → receivable/liability reduced, cash unchanged; cross-person & no-consent refused | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`; cross-person refusal local) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T08** | F05, F06 | Shared bill 200 (120 personal + 80 receivable) | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T09** | F09 | 100 refund on 300 expense → net 200; duplicate/excess refund rejected | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T10** | F09 | Pending hold 500 lowers available without altering posted; release restores | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T11** | F16 | Egyptian Gameya 50K (10×5K): 3 paid → right 15K; at payout right 0 & liability 35K; zero fake income/expense | **PASS** | **PASS** (run `52239413452`, `phase4-integrated`: 3 turns → payout → Receivable `0.00`, Liability `35,000.00`, Liquid `54,000.00`; full 10-turn close local) | `tests/db/phase4IntegratedServices.test.ts`, `.maestro/phase4-integrated.yaml` |
| **T12** | F08 | Multi-currency exchange with captured FX & fee | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts`, `tests/domain/money.test.ts` |
| **T13** | F08 | 2603.81 vs 2605 paid → exact 1.19 difference | **PASS** | Local only | `tests/domain/money.test.ts` |
| **T14** | F07 | Reconciliation investigates first, posts adjustment to `ADJUSTMENT_EQUITY` (not income) | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`, 958→980 + cold restart) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T15** | F02, F11 | Archived account retains history, excluded from new writes | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T16** | F03, F04 | Rename category/tag → stable IDs, old totals unchanged | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T17–T18, T48** | F13 | Recurring bills: cold-restart dedup, single posting, skip + template edit preserves history | **PASS** | **PASS** (`T17/T18` run `52239413452`, `phase4-integrated`: Rent posted once, zero duplicates after cold restart; `T48` skip+edit local) | `tests/db/phase4IntegratedServices.test.ts`, `.maestro/phase4-integrated.yaml` |
| **T19** | S02, S04 | Corrupted/tampered/wrong-password `.swbak`, `REAL`/`SYNTHETIC` mismatch, & **mid-swap file-swap rollback** refused; live data untouched | **PASS** | **PASS** (runs `52197382543`, `52225377953`, & **`52239413452` on-device `SWAP ROLLBACK OK (RESTORE_SWAP_FAILED)`**!) | `tests/security/backupRestoreAndLock.test.ts`, `src/platform/native/bootstrap.ts`, `.maestro/phase4-integrated.yaml` |
| **T20** | S03, S04 | Atomic `.swbak` restore of **full integrated DB** (Finance+Work+Payroll+Gameya+Bills+Forecast+Reminders) onto same install & fresh install + distinct `Key FP` | **PASS** | **PASS** (run `52239413452`, `phase4-integrated` + `phase4-fresh-install-restore`: Install A `Key FP: 34670e002ea660a5` ≠ Install B `Key FP: 92b4c842ae3bc7be`, `55,000.00` + 7 txns + Work + Gameya + Reminders survived cold restart!) | `tests/db/phase4IntegratedServices.test.ts`, `.maestro/phase4-integrated.yaml`, `.maestro/phase4-fresh-install-restore.yaml` |
| **T21–T22** | Sec 9 | Import deduplication & quarantine | **NOT IMPLEMENTED** (Phase 6) | — | — |
| **T23** | W07 | Overnight shift `15:00–07:00` next day + `60m` unpaid break = `900m` paid | **PASS** | **PASS** (runs `52225377953`, `52239413452`) | `tests/domain/workTimeAndRotation.test.ts`, `tests/db/phase3WorkAndPayroll.test.ts`, `.maestro/phase3-work-payroll.yaml` |
| **T24** | W06, W08 | Overlapping/out-of-bounds breaks rejected; missing clock-out refused on completion | **PASS** | Local only (DB CHECK active in Android APK) | `tests/domain/workTimeAndRotation.test.ts`, `tests/db/phase3WorkAndPayroll.test.ts` |
| **T25** | W07 | DST spring-forward gap & fall-back repeated hour ambiguity | **PASS** | Local only | `tests/domain/workTimeAndRotation.test.ts` |
| **T26** | W05 | Rotation regeneration preserves user exceptions & completed actual hours | **PASS** | Local only | `tests/db/phase3WorkAndPayroll.test.ts` |
| **T27** | W05 | Temporary override pattern keeps prior data and resumes base rotation | **PASS** | Local only | `tests/domain/workTimeAndRotation.test.ts`, `tests/db/phase3WorkAndPayroll.test.ts` |
| **T28** | W12, W13 | 10h shift (8h base + 2h OT @ `25 × 1.5`) = `275.00` | **PASS** | Local only | `tests/domain/payrollEngine.test.ts` |
| **T29** | W13 | Daily + Weekly OT conflict deterministic, no double pay | **PASS** | Local only | `tests/domain/payrollEngine.test.ts` |
| **T30** | W13 | Effective-dated rate version protects finalized periods | **PASS** | Local only | `tests/db/phase3WorkAndPayroll.test.ts` |
| **T31** | W12 | Fixed monthly salary job: no double base from shift hours | **PASS** | **PASS** (runs `52225377953`, `52239413452`) | `tests/domain/payrollEngine.test.ts`, `.maestro/phase3-work-payroll.yaml` |
| **T32** | W06, X02 | Completed shift updates Earned view only — zero cash balance change | **PASS** | **PASS** (runs `52225377953`, `52239413452`) | `tests/db/phase3WorkAndPayroll.test.ts`, `.maestro/phase3-work-payroll.yaml` |
| **T33** | W14, X02 | Approved `6,000`, advance `1,000`, partial `3,000` → cash `4,000`, outstanding `2,000` | **PASS** | **PASS** (runs `52225377953`, `52239413452`) | `tests/db/phase3WorkAndPayroll.test.ts`, `.maestro/phase3-work-payroll.yaml` |
| **T34** | X02 | Confirm paycheck twice with same idempotency key → strictly ONE journal | **PASS** | **PASS** (run `52225377953`) | `tests/db/phase3WorkAndPayroll.test.ts`, `.maestro/phase3-work-payroll.yaml` |
| **T35** | X03 | Work expense link prevents double-counting; refund lowers net work cost once without touching earnings | **PASS** | Local only | `tests/db/phase4IntegratedServices.test.ts` |
| **T36, T37** | X06 | Effective net hourly rate `(375-65)/15h = 20.67`; zero-hour returns `null` (`N/A`) | **PASS** | **PASS** (run `52239413452`, `phase4-integrated` displays `400.00 EGP/hr` on Home & Work Profit report; `T37` 0h `N/A` local) | `tests/domain/payrollEngine.test.ts`, `tests/db/phase4IntegratedServices.test.ts` |
| **T38** | X05 | Cashflow forecast & What-If scenarios create ZERO ledger postings | **PASS** | **PASS** (run `52239413452`, `phase4-integrated`: What-If scenario `Laptop` created, posted txn count remained exact `7`) | `tests/db/phase4IntegratedServices.test.ts`, `tests/ui/phase4Screens.test.tsx`, `.maestro/phase4-integrated.yaml` |
| **T39** | F04 | Multi-tag OR/AND filter does not duplicate transaction totals | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T40** | W09 | Honest reminders disclose `PERMISSION_DENIED` instead of fake `SCHEDULED` | **PASS** | **PASS** (run `52239413452`, `phase4-integrated` verified `PERMISSION_DENIED` reminder saved & survived restore) | `tests/db/phase4IntegratedServices.test.ts`, `.maestro/phase4-integrated.yaml` |
| **T45** | F08 | Invalid money amount / float / overflow rejected | **PASS** | Local only | `tests/domain/money.test.ts` |
| **T46** | F01 | Atomic journal rollback & serialized single-keyed connection (`B-003`) | **PASS** | **PASS** (runs `52197382543`, `52203864111`, `52225377953`, `52239413452`) | `tests/db/ledgerPersistence.test.ts`, `tests/platform/expoSqliteDriver.test.ts` |
| **T47** | F11, W13 | Append-only reversal + audit trail + double-tap mutex + 23 append-only triggers | **PASS** | Local only (23 append-only triggers verified on Android DB before swap) | `tests/db/ledgerPersistence.test.ts`, `tests/db/phase3WorkAndPayroll.test.ts`, `tests/db/phase4IntegratedServices.test.ts` |
| **T50** | W14 | Payroll overpayment discloses `overpaymentCreditMinor`; received cash untouched | **PASS** | Local only | `tests/domain/payrollEngine.test.ts`, `tests/db/phase3WorkAndPayroll.test.ts` |
| **T56** | F01, F05, F06 | Mixed bill 30 paid 20 cash + 10 borrowed → single 30 expense | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T57** | F12 | Monthly/custom budgets exclude transfers/loans & subtract refunds | **PASS** | **PASS** (run `52203864111`) | `tests/db/phase2FinanceServices.test.ts` |
| **T62** | F22 | CSV (UTF-8 BOM) & JSON exports match exact ledger balances | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T63** | Lesson 42 | Every `liquidity_class` enum value actively honored without leakage | **PASS** | Local only | `tests/db/enumEnforcement.test.ts` |
| **T64** | QA Rules / S01–S04 / v2→v4 | SQLCipher ciphertext (`753,664` B), test-gated `Key FP`, wrong-key refusal, `REAL`/`SYNTHETIC` isolation, SafeArea tabs, `0` app ANRs, 23 append-only triggers, `v2 → v3 → v4` upgrade, & on-device swap rollback | **PASS** | **PASS** (run `52239413452` x86_64 E2E + `52227318852` Phase 3 `arm64-v8a` APK; `v2→v3→v4` upgrade & `showTestDiagnostics=false` hiding verified locally) | `tests/db/schemaUpgradeV2ToV4.test.ts`, `tests/ui/phase4Screens.test.tsx`, `.ci/check-encrypted-db.py`, `.ci/verify-artifacts.sh` |

## v0.4.2 Acceptance (R01–R15)

Local: 29 suites / 142 tests PASS, typecheck 0 errors. Android runs: `v042` = `52462494906`, upgrade v0.4.1→v0.4.2 = `52464780710`, `phase41` = `52476783681`, `phase4` = `52478412791` (see `docs/PHASE_REPORTS/PHASE_4_1_FIXES.md`).

| ID | Local | Android emulator | Physical phone |
|---|---|---|---|
| R01–R10 | PASS (`tests/db/v042BugfixAndGroups.test.ts`, `tests/ui/*`) | PASS (`52462494906`) | NOT RUN |
| R11 Phase 4.1 regression | PASS | PASS (`52476783681`) | NOT RUN |
| R12 v0.4.1→v0.4.2 upgrade | PASS (`schemaUpgradeV2ToV4`) | PASS (`52464780710`, versionCode 5→6, ciphertext) | NOT RUN |
| R13 Phase 4 regression, swap rollback, fresh-install restore | PASS | see PHASE_4_1_FIXES.md (`52478412791`) | NOT RUN |
| R14 PIN/biometric, SAF picker, notification delivery, third-party keyboards | n/a | NOT RUN | NOT RUN |
| R15 ARM64 release build, diagnostics off, signing | n/a | see PHASE_4_1_FIXES.md | NOT RUN |
