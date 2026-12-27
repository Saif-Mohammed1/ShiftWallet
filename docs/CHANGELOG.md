# Changelog

All notable changes to ShiftWallet are recorded here.

## [0.2.0-phase2-wip] — 2026-12-27
### Added
- **Fail-Closed SQLCipher & Key Lifecycle:** `encryptionKeyManager.ts`, `secureStoreKeyStore.ts`, hardened `openDatabaseAt.ts` (`PRAGMA cipher_version` + page-1 decryption check for `SQLCIPHER_WRONG_KEY`), and `bootstrap.ts` with ciphertext header & wrong-key self-verification.
- **Real-SQLite Finance & Diagnostics Routes:** `FinanceScreenRoute.tsx`, `DiagnosticsScreenRoute.tsx`, and `AppBootstrapProvider` wired into `app/(tabs)/` with stable `testID`s.
- **Android E2E Harness (ported from Language Notebook):** `.github/workflows/android-e2e.yml` (with immediate verified `apk-pointer` reuse), fixed single-boot `.ci/run-one-flow.sh`, `.ci/publish.sh`, `.ci/verify-artifacts.sh`, `.ci/check-encrypted-db.py` (with negative plaintext refusal test), and `.maestro/phase2-sqlcipher-smoke.yaml`.
### Fixed
- **B-001:** Pinned transitive `react-native-reanimated@4.8.1` and `react-native-worklets@0.14.2` in `package.json` `overrides` to resolve Android C++ `WORKLETS_STABLE_API_TARGET` build error with `expo-modules-core@58.2.4` (verified `:expo-sqlite` SQLCipher CMake build succeeded cleanly).

## [0.1.0-phase1] — 2026-12-27
### Added
- **Phase 0 Approved Specification & Audit:** Archived `docs/MASTER_SPEC.md`, `docs/ENGINEERING_LESSONS.md`, `docs/PHASE_REPORTS/PHASE_0.md`, and `docs/DECISIONS.md`.
- **Expo SDK 58 Foundation:** Pinned exact dependencies (`save-exact=true`, `expo@58.1.5`, `react-native@0.88.2`, `react@19.3.0`, `expo-sqlite@58.0.20`, `expo-router@58.1.2`), `android.allowBackup = false`, `useSQLCipher: true`, `enableFTS: true`, and Fast CI workflow (`.github/workflows/ci.yml`).
- **Single-Sourced Database Layer:** `databasePaths.ts`, `databaseNames.ts`, `databaseLocation.ts`, `openDatabaseAt.ts` (with `PRAGMA database_list` + fail-closed `PRAGMA cipher_version`), `ExpoSqliteDriver`, `BetterSqlite3Driver`, and checksummed `migrator.ts` with injected `Clock`.
- **Migration 001 (`001_foundation_ledger`):** Full Phase 1 schema with append-only triggers (`database_identity`, `schema_migration`, `journal_postings`, `journal_entries`, `audit_events`) and strict integer minor-unit safe bounds.
- **Exact Money & Balanced Double-Entry Ledger:** `money.ts` (`decimal.js` FX, overflow guards, Largest Remainder splits), `normalizeText.ts` (Arabic/English search index), pure posting builders (opening, expense, split, multi-funding cash+borrowed, income, transfer+fee, FX exchange, append-only reversal), `moneyManagerSeed.ts` (zero financial transactions), and transactional `LedgerService`.
- **UI Foundation:** Design tokens (`tokens.ts`), RTL/LTR helpers (`direction.ts`, `formatDate.ts`, `formatMoney.ts`), bilingual `strings.ts`, raw-SQL error sanitizer (`errorSentence.ts`), `AppErrorBoundary`, and honest 5-tab Expo Router shell.
- **Automated Verification Suite:** Static guards (`databasePathsAreSingleSourced`, `noNetwork`) and full real-SQLite acceptance tests covering `T01–T04`, `T12–T13`, `T15–T16`, `T39`, `T45–T47`, `T56`, `T64`.
