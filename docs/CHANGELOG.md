# Changelog

All notable changes to ShiftWallet are recorded here.

## [0.1.0-phase1] — 2026-12-27
### Added
- **Phase 0 Approved Specification & Audit:** Archived `docs/MASTER_SPEC.md`, `docs/ENGINEERING_LESSONS.md`, `docs/PHASE_REPORTS/PHASE_0.md`, and `docs/DECISIONS.md`.
- **Expo SDK 58 Foundation:** Pinned exact dependencies (`save-exact=true`, `expo@58.1.5`, `react-native@0.88.2`, `react@19.3.0`, `expo-sqlite@58.0.20`, `expo-router@58.1.2`), `android.allowBackup = false`, `useSQLCipher: true`, `enableFTS: true`, and Fast CI workflow (`.github/workflows/ci.yml`).
- **Single-Sourced Database Layer:** `databasePaths.ts`, `databaseNames.ts`, `databaseLocation.ts`, `openDatabaseAt.ts` (with `PRAGMA database_list` + fail-closed `PRAGMA cipher_version`), `ExpoSqliteDriver`, `BetterSqlite3Driver`, and checksummed `migrator.ts` with injected `Clock`.
- **Migration 001 (`001_foundation_ledger`):** Full Phase 1 schema with append-only triggers (`database_identity`, `schema_migration`, `journal_postings`, `journal_entries`, `audit_events`) and strict integer minor-unit safe bounds.
- **Exact Money & Balanced Double-Entry Ledger:** `money.ts` (`decimal.js` FX, overflow guards, Largest Remainder splits), `normalizeText.ts` (Arabic/English search index), pure posting builders (opening, expense, split, multi-funding cash+borrowed, income, transfer+fee, FX exchange, append-only reversal), `moneyManagerSeed.ts` (zero financial transactions), and transactional `LedgerService`.
- **UI Foundation:** Design tokens (`tokens.ts`), RTL/LTR helpers (`direction.ts`, `formatDate.ts`, `formatMoney.ts`), bilingual `strings.ts`, raw-SQL error sanitizer (`errorSentence.ts`), `AppErrorBoundary`, and honest 5-tab Expo Router shell.
- **Automated Verification Suite:** Static guards (`databasePathsAreSingleSourced`, `noNetwork`) and full real-SQLite acceptance tests covering `T01–T04`, `T12–T13`, `T15–T16`, `T39`, `T45–T47`, `T56`, `T64`.
