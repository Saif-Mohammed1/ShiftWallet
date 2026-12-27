# ShiftWallet — Architecture Overview (ARCHITECTURE.md)

## Layered Structure
- `app/`: Thin Expo Router routes only (5 bottom tabs: Home, Finance, Work, Reports, Settings + Root `AppErrorBoundary`). Zero business logic or direct SQLite access.
- `src/features/`: Screen routes and presentational views (`*Route.tsx` / `*View.tsx`) directly testable in Jest against real SQLite files (Engineering Lesson 17).
- `src/services/`: Transactional application services (`LedgerService`) enforcing concurrency guards (`createSingleFlight`), atomic DB transactions, and audit trails.
- `src/domain/`: Pure TypeScript domain engines independent of UI & SQLite:
  - `money/`: Exact integer minor-unit arithmetic, `decimal.js` FX conversion, overflow guards, deterministic Largest Remainder splits.
  - `ledger/`: Double-entry balance invariants (`SUM(book_amount_minor) = 0`), split-sum validation, posting builders (opening, expense, split, multi-funding, income, transfer+fee, FX exchange, reversal).
  - `search/`: Arabic/English normalization without mutating stored text.
- `src/data/`: SQLite migrations (`migrations/001_foundation_ledger.ts`), checksummed `migrator.ts` with injected `Clock`, non-financial bilingual `seed/moneyManagerSeed.ts`.
- `src/platform/`:
  - `native/`: Single-sourced `databaseNames.ts`, `databaseLocation.ts`, `openDatabaseAt.ts` (B-131 split + `PRAGMA database_list` + fail-closed `PRAGMA cipher_version`), `ExpoSqliteDriver`.
  - `testing/`: `BetterSqlite3Driver` (Node test driver only, never bundled).
- `src/ui/` & `src/i18n/`: Light/Dark Teal+Purple design tokens, RTL/LTR safe alignment (`direction.ts`), Western-digit date & money formatters, raw-SQL error sanitizer (`errorSentence.ts`), and `AppErrorBoundary`.

Full ADRs (ADR-001 to ADR-010) are documented in [PHASE_0.md](./PHASE_REPORTS/PHASE_0.md).
