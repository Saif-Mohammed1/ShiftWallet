# ShiftWallet — Testing Strategy (TESTING_STRATEGY.md)

Adapted from proven Language Notebook QA rules (42 engineering lessons) for ShiftWallet's financial & payroll domain.

## 4-Tier Economic Verification Pyramid
1. **Tier 1 — Fast CI (Local + `.github/workflows/ci.yml`):**
   - `npm ci` → `npx expo install --check` → `npx expo-doctor` → `npx tsc --noEmit --strict` → `npx jest --runInBand`
   - Real SQLite persistence via `better-sqlite3` (`BetterSqlite3Driver`) against temporary files with restart (close/reopen) assertions.
   - Static guards: single-sourced DB paths (`databasePathsAreSingleSourced.test.ts`), offline-by-construction (`noNetwork.test.ts`), and enum enforcement (`T63`).
2. **Tier 2 — Targeted Android E2E (Phase 2+, opt-in `workflow_dispatch` / `ci-*` tags only):**
   - Release APK (minified with R8, containing `index.android.bundle`, signed with non-production test keystore) built locally on GitHub Actions runner — **0 EAS build credits**.
   - Single-boot multi-flow Maestro harness with `testID` on wrapper `View`s, `scrollUntilVisible`, and pulled-database verification (with SQLCipher verification if enabled).
3. **Tier 3 — Full E2E Gate (Before Phase 2/3/4 sign-off):**
   - Clean install, upgrade, restore over live data, failed restore rollback, REAL/SYNTHETIC isolation, RTL/LTR screenshots, progressive artifact publishing.
4. **Tier 4 — Physical Android Device Acceptance (Before Phase 4/6 real data):**
   - Real-device pass for fonts, keyboard, battery/alarms (`W09`), and backup/restore round-trip on synthetic data first.

## Anti-False-Green Rules (Mandatory)
- Every trigger/refusal test MUST prove the target row exists first and directly `await` inside `try/catch` (never trust `expect().rejects.toThrow()` alone).
- Every UI test MUST render the actual route component wired to a real SQLite file (never a standalone service mock) and refuse pressing `disabled === true` controls.
- Every fixture build uses an injected `FixedClock` for byte-reproducible diffs.
- No real owner `.mmbak` or personal financial records may ever enter fixtures, tests, logs, or CI.
