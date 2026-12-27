# ShiftWallet — Acceptance Test Matrix Status (TEST_MATRIX.md)

Status as of **Phase 1 (2026-12-27)**. Only automated tests executed and passing in this repository are marked `PASS`; all unimplemented later-phase tests are honestly marked `NOT IMPLEMENTED` or `NOT RUN`.

| Test ID | Feature IDs | Scope | Status (Phase 1) | Test File |
|---|---|---|---|---|
| **T01** | F01, F02 | Opening Cash 1000 → no income, liquidity 1000 | **PASS** | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T02** | F01 | Expense 120 → cash 880, expense 120, postings balanced | **PASS** | `tests/db/ledgerPersistence.test.ts` |
| **T03** | F01 | Transfer 100 bank→cash, fee 5 → liquid falls 5, income unchanged | **PASS** | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T04** | F05 | Purchase 600 split 300/200/100 → cash credited once, 599 rejected | **PASS** | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T05–T10** | F06, F09 | People/IOUs, mutual offset, shared bill, refunds, holds | **NOT IMPLEMENTED** (Phase 2) | — |
| **T11** | F16 | Gameya savings circle | **NOT IMPLEMENTED** (Phase 4) | — |
| **T12** | F08 | Multi-currency exchange with captured FX & fee; balanced & native preserved | **PASS** | `tests/db/ledgerPersistence.test.ts`, `tests/domain/money.test.ts`, `tests/domain/ledger.test.ts` |
| **T13** | F08 | 2603.81 vs 2605 paid → exact 1.19 difference | **PASS** | `tests/domain/money.test.ts` |
| **T14** | F07 | Reconciliation session & adjustment | **NOT IMPLEMENTED** (Phase 2) | — |
| **T15** | F02, F11 | Archived account retains history, excluded from selection, blocks new writes/delete | **PASS** | `tests/db/ledgerPersistence.test.ts` |
| **T16** | F03, F04 | Rename category/tag → stable IDs, old totals unchanged | **PASS** | `tests/db/ledgerPersistence.test.ts` |
| **T17–T18, T48** | F13 | Scheduled/recurring bills | **NOT IMPLEMENTED** (Phase 4) | — |
| **T19–T22** | S02–S04, Sec 9 | Encrypted backup/restore & safe import | **NOT IMPLEMENTED** (Phase 2/5/6) | — |
| **T23–T38, T50–T51** | W01–W20, X01–X08 | Work shifts, overnight/DST, payroll engine, pay receipts, forecast | **NOT IMPLEMENTED** (Phase 3–4) | — |
| **T39** | F04 | Multi-tag OR/AND filter does not duplicate transaction totals | **PASS** | `tests/db/ledgerPersistence.test.ts` |
| **T40–T44, T49, T52–T55** | UI/Calendar/Sync/Bench | Device permissions, ICS, RTL phone pass, sync, 10k benchmark | **NOT IMPLEMENTED / NOT RUN** (Phase 2–7) | Partial RTL/error unit checks in `tests/ui/i18nAndErrors.test.tsx` |
| **T45** | F08 | Invalid money amount / float / overflow / precision error rejected | **PASS** | `tests/domain/money.test.ts` |
| **T46** | F01 | Atomic journal rollback on error / duplicate external key | **PASS** | `tests/db/ledgerPersistence.test.ts` |
| **T47** | F11 | Append-only reversal + audit trail retained; double reversal refused | **PASS** | `tests/db/ledgerPersistence.test.ts` |
| **T56** | F01, F05, F06 | Mixed bill 30 paid 20 cash + 10 borrowed → single 30 expense | **PASS** | `tests/db/ledgerPersistence.test.ts`, `tests/domain/ledger.test.ts` |
| **T63** | QA Rule (Lesson 42) | Every `liquidity_class` enum value actively honored without leakage | **PASS** | `tests/db/enumEnforcement.test.ts` |
| **T64** | QA Rules (B-110/131/144/147) | Single-sourced DB paths, fail-closed SQLCipher guard, reproducible migrations, append-only triggers on real rows, raw-SQL sanitizer & ErrorBoundary | **PASS** (Software/Unit; Android native binary SQLCipher check pending Phase 1/2 CI build) | `tests/platform/databasePathsAreSingleSourced.test.ts`, `tests/platform/openDatabaseAt.test.ts`, `tests/db/migrations.test.ts`, `tests/db/ledgerPersistence.test.ts`, `tests/ui/i18nAndErrors.test.tsx` |
