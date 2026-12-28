# ShiftWallet — Acceptance Test Matrix Status (TEST_MATRIX.md)

Status as of **Phase 2 Ready for Owner Sign-Off (2026-12-28)**. Clearly separates **LOCAL PASS** (Node/Jest/real `better-sqlite3`), **ANDROID E2E PASS** (real KVM Android 36 + SQLCipher Release APK `43c3e03ce2...`), **Local only**, and **NOT IMPLEMENTED** (Phase 3+).

| Test ID | Feature IDs | Scope | Local Status | Android E2E Status | Test File |
|---|---|---|---|---|---|
| **T01** | F01, F02 | Opening Cash 1000 → no income, liquidity 1000 | **PASS** | **PASS** (run `52197382543`, `phase2-sqlcipher-smoke`, cold restart + SQLCipher DB) | `tests/db/ledgerPersistence.test.ts`, `.maestro/phase2-sqlcipher-smoke.yaml` |
| **T02** | F01 | Expense 120 → cash 880, expense 120, postings balanced | **PASS** | **PASS** (run `52197382543`, `phase2-sqlcipher-smoke`, cold restart + SQLCipher DB) | `tests/db/ledgerPersistence.test.ts`, `.maestro/phase2-sqlcipher-smoke.yaml` |
| **T03** | F01 | Transfer 100 bank→cash, fee 5 → liquid falls 5, income unchanged | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T04** | F05 | Purchase 600 split 300/200/100 → cash credited once, 599 rejected | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T05** | F06 | Lend 100, recover 40 → receivable 60, no income/expense | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T06** | F06 | Borrow 30, repay 12 → liability 18, no income/expense | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T07** | F06 | Explicit same-person mutual offset 18 → receivable/liability reduced, cash unchanged; cross-person & no-consent refused | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`; cross-person refusal local) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T08** | F05, F06 | Shared bill 200 (120 personal + 80 receivable) | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T09** | F09 | 100 refund on 300 expense → net 200; duplicate/excess refund rejected | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T10** | F09 | Pending hold 500 lowers available without altering posted; release restores | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T11** | F16 | Gameya savings circle | **NOT IMPLEMENTED** (Phase 4) | — | — |
| **T12** | F08 | Multi-currency exchange with captured FX & fee | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts`, `tests/domain/money.test.ts` |
| **T13** | F08 | 2603.81 vs 2605 paid → exact 1.19 difference | **PASS** | Local only | `tests/domain/money.test.ts` |
| **T14** | F07 | Reconciliation investigates first, posts adjustment to `ADJUSTMENT_EQUITY` (not income) | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`, 958→980 + cold restart) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T15** | F02, F11 | Archived account retains history, excluded from new writes | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T16** | F03, F04 | Rename category/tag → stable IDs, old totals unchanged | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T17–T18, T48** | F13 | Scheduled/recurring bills | **NOT IMPLEMENTED** (Phase 4) | — | — |
| **T19** | S02, S04 | Corrupted/tampered/wrong-password `.swbak` & `REAL`/`SYNTHETIC` mismatch refused; live data untouched | **PASS** | **PASS** (run `52197382543`, `phase2-backup-restore`, wrong password refused keeping 680.00; tamper/cross-class verified locally) | `tests/security/backupRestoreAndLock.test.ts`, `.maestro/phase2-backup-restore.yaml` |
| **T20** | S03, S04 | Atomic `.swbak` restore onto same install AND fresh install (new Keystore key) → exact units/counts/invariants | **PASS** | **PASS** (run `52197382543`, `phase2-backup-restore` + `phase2-fresh-install-restore`, `install_a_db_sha256 != install_b_db_sha256`, `.previous` swap verified) | `tests/security/backupRestoreAndLock.test.ts`, `.maestro/phase2-backup-restore.yaml`, `.maestro/phase2-fresh-install-restore.yaml` |
| **T21–T22** | Sec 9 | Import deduplication & quarantine | **NOT IMPLEMENTED** (Phase 6) | — | — |
| **T23–T38, T50–T51** | W01–W20, X01–X08 | Work shifts, overnight/DST, payroll engine, pay receipts, forecast | **NOT IMPLEMENTED** (Phase 3–4) | — | — |
| **T39** | F04 | Multi-tag OR/AND filter does not duplicate transaction totals | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T45** | F08 | Invalid money amount / float / overflow rejected | **PASS** | Local only | `tests/domain/money.test.ts` |
| **T46** | F01 | Atomic journal rollback & serialized single-keyed connection (`B-003`) | **PASS** | **PASS** (runs `52197382543` & `52203864111`, SQLCipher keyed writes/migrations + local concurrency/rollback unit proofs) | `tests/db/ledgerPersistence.test.ts`, `tests/platform/expoSqliteDriver.test.ts` |
| **T47** | F11 | Append-only reversal + audit trail + double-tap mutex | **PASS** | Local only (double-tap lock & reversal tested in Jest/RTL; append-only triggers enforced on Android DB) | `tests/db/ledgerPersistence.test.ts`, `tests/ui/financeAndDiagnosticsRoute.test.tsx` |
| **T56** | F01, F05, F06 | Mixed bill 30 paid 20 cash + 10 borrowed → single 30 expense | **PASS** | Local only | `tests/db/ledgerPersistence.test.ts` |
| **T57** | F12 | Monthly/custom budgets exclude transfers/loans & subtract refunds | **PASS** | **PASS** (run `52203864111`, `phase2-finance-people-budgets`, 500.00 Monthly budget persisted) | `tests/db/phase2FinanceServices.test.ts`, `.maestro/phase2-finance-people-budgets.yaml` |
| **T62** | F22 | CSV (UTF-8 BOM) & JSON exports match exact ledger balances | **PASS** | Local only | `tests/db/phase2FinanceServices.test.ts` |
| **T63** | Lesson 42 | Every `liquidity_class` enum value actively honored without leakage | **PASS** | Local only | `tests/db/enumEnforcement.test.ts` |
| **T64** | QA Rules / S01–S04 | SQLCipher ciphertext on disk, key loss refusal, wrong-key refusal, REAL/SYNTHETIC isolation, SafeArea tabs (B-007), append-only triggers, App Lock PIN | **PASS** | **PASS** (runs `52197382543` & `52203864111` — all 4 flows `CIPHERTEXT` + `plain_sqlite3_refusal=REFUSED` + `Wrong Key: REFUSED` + `REAL/SYNTHETIC Isolation: ENFORCED` + `Integrity: OK` + SafeArea tabs; key-loss & PIN lock tested locally) | `tests/security/*`, `tests/platform/*`, `tests/ui/*`, `.ci/check-encrypted-db.py` |
