# Bugs & Defects Log (BUGS.md)

Every defect discovered in ShiftWallet is recorded with: description, impact, reproduction, verified root cause (or labeled hypothesis), fix, regression test, evidence, status, commit, and lesson learned.

---

### B-001 (verified fixed in run 52107163965) Android Release C++ build failed on `react-native-worklets@0.15.0` (`WORKLETS_STABLE_API_TARGET`)
- **Date:** 2026-12-27
- **Impact:** Blocked Android Release APK compilation (`assembleRelease`) in run [52105377714](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52105377714) at 8m 54s (`:expo-modules-core:buildCMakeRelWithDebInfo[x86_64]`). Emulator job was skipped automatically.
- **Reproduction:** `npm install` on `expo-router@58.1.2` + `expo@58.1.5` resolved transitive peer dependencies `react-native-reanimated@4.9.0` and `react-native-worklets@0.15.0`, then `./gradlew assembleRelease -PreactNativeArchitectures=x86_64`.
- **Verified Root Cause:** `react-native-worklets@0.15.0` added a mandatory `#error "Define WORKLETS_STABLE_API_TARGET as a SemVer string in your native build settings to use the Worklets C++ API."` in `Common/cpp/worklets/Compat/StableApi.h`, which `expo-modules-core@58.2.4` does not define when compiling `WorkletJSCallInvoker.cpp`. By contrast, `language-notebook`'s verified Android builds locked `react-native-reanimated@4.8.1` and `react-native-worklets@0.14.2`.
- **Fix:** Added explicit `overrides` in `package.json` pinning `react-native-reanimated: "4.8.1"` and `react-native-worklets: "0.14.2"`, regenerated `package-lock.json`, and verified clean `rm -rf node_modules && npm ci && npx expo install --check && npx expo-doctor`.
- **Evidence:** Run [52107163965](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52107163965) built `app-release.apk` (`38,033,091` bytes, SHA-256 `243d01f34bee8854684dde78608a44fd082a666cfc2c3fb75e994453089917f4`, `assets/index.android.bundle` + `lib/x86_64/libexpo-sqlite.so` with SQLCipher) in 23m 54s.
- **Regression Test:** Added lockfile + `package.json` guard in `tests/config/workflowRules.test.ts` refusing `react-native-worklets@0.15.x` until `expo-modules-core` defines `WORKLETS_STABLE_API_TARGET`.
- **Lesson Learned:** Even with `save-exact=true` on direct dependencies, transitive wildcard peer deps (`react-native-worklets: "*"`) can pull breaking native C++ releases; always verify native compilation early (Mandate #1) and pin breaking transitive C++ peers in `overrides`.

---

### B-002 (verified fixed in run 52110495051) Emulator step aborted on `yes | sdkmanager` SIGPIPE (exit 141) and `publish.sh` unbound `$work`
- **Date:** 2026-12-27
- **Impact:** Aborted emulator step in run [52107163965](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52107163965) at 2m 18s immediately after `sdkmanager` reached 100% unzip, leaving a 0-byte `logcat.txt` and crashing `.ci/publish.sh:37` with `work: unbound variable`.
- **Verified Root Cause:** Under GitHub runner's `bash -eo pipefail`, piping `yes | timeout 900 sdkmanager ...` without `|| true` causes exit code 141 (`SIGPIPE`) when `sdkmanager` completes and closes stdin. In `cleanup()`, `adb logcat -d` created an empty `logcat.txt`, causing `verify-artifacts.sh` to fail before `$work` was initialized in `.ci/publish.sh`.
- **Fix:** Wrapped `yes | timeout 900 sdkmanager ...` with `|| true` (verified via subsequent `create_avd` + `emulator -list-avds`), removed empty `logcat.txt` when capture is empty, and guarded `[ -n "${work:-}" ]` in `.ci/publish.sh`.
- **Evidence:** Run [52110495051](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52110495051) reused the verified APK in 2m 53s, booted KVM Android 36 cleanly (`device_seen=yes`, `boot_completed=yes`), installed the APK (`Success`), captured 1.5 MB `logcat.txt` and 56 KB screenshot, pulled `shiftwallet_real.db`, and published all artifacts cleanly to `ci-results` in 15s.
- **Regression Test:** Added guards in `tests/config/workflowRules.test.ts` checking `sdkmanager` SIGPIPE handling and `${work:-}` guard in `.ci/publish.sh`.

---

### B-003 (verified fixed in run 52112742212) `ExpoSqliteDriver.transaction()` used `withExclusiveTransactionAsync`, which opens an unkeyed connection on SQLCipher
- **Date:** 2026-12-27
- **Impact:** In run [52110495051](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52110495051), `openDatabaseAtPath` succeeded and wrote the encrypted SQLCipher page 1 (`shiftwallet_real.db` = 4,096 bytes, ciphertext header `857e1533c5a89c2bc3ad84df0b1761f0`, plain `sqlite3` refused with `file is not a database`), but `runMigrations()` immediately failed on the first `driver.transaction(...)`, preventing schema creation and app boot.
- **Verified Root Cause:** In `node_modules/expo-sqlite/build/SQLiteDatabase.js` (`Transaction.createAsync`), `db.withExclusiveTransactionAsync()` spawns a brand-new `NativeDatabase(db.databasePath, { ...db.options, useNewConnection: true })` **without** `PRAGMA key` and **without** `PRAGMA foreign_keys = ON`. Executing `BEGIN` / DDL on that unkeyed handle against a SQLCipher-encrypted file fails immediately.
- **Fix:** Updated `src/platform/native/expoSqliteDriver.ts` to serialize EVERY operation (`execute`, `run`, `get`, `all`, `transaction`, `close`) through a single promise queue and run `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` directly on the already-keyed `this.db` handle, removing all calls to `withExclusiveTransactionAsync`.
- **Evidence:** In run [52112742212](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52112742212), `shiftwallet_real.db` migrated and bootstrapped cleanly to **266,240 bytes** (`-wal` truncated to 0 bytes, ciphertext header `c1866b154ad3ff15480e294648c1dd88`, plain `sqlite3` refused with `file is not a database`), and all 5 Arabic tabs rendered cleanly with zero JS/native errors in logcat.
- **Regression Test:** Added `tests/platform/expoSqliteDriver.test.ts` and static guard in `tests/config/workflowRules.test.ts`.
- **Lesson Learned:** Testing SQLCipher on a real Android binary early (Mandate #1) immediately caught a native `expo-sqlite` + SQLCipher interaction that desktop `better-sqlite3` unit tests cannot reproduce.

---

### B-004 (verified fixed in run 52112742212) `openDatabaseAtPath` omitted `{ useNewConnection: true }`, risking cached-handle reuse on wrong-key probes and restore swaps
- **Date:** 2026-12-27
- **Impact:** In `expo-sqlite/android/.../SQLiteModule.kt:154`, `openConnection()` reuses an existing cached `DatabaseConnection` whenever `!options.useNewConnection`. A wrong-key probe (`verifyEncryptionAtRest`) or restore verification open without `useNewConnection: true` would share the already-decrypted live connection instead of testing true decryption isolation.
- **Verified Root Cause:** `openDatabaseAtPath` passed `undefined` as `options` to `SQLite.openDatabaseAsync`, leaving `useNewConnection = false` by default.
- **Fix:** Defaulted `useNewConnection: true` in `src/platform/native/openDatabaseAt.ts` and passed `useNewConnection: true` explicitly in `src/platform/native/bootstrap.ts`.
- **Regression Test:** Updated `tests/platform/openDatabaseAt.test.ts` to assert `{ useNewConnection: true }` is passed to `SQLite.openDatabaseAsync`.

---

### B-005 (verified fixed in run 52112742212) `AppBootstrapProvider` infinite re-bootstrap loop starved emulator CPU
- **Date:** 2026-12-27
- **Impact:** In run [52110495051](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52110495051), `com.shiftwallet.app` looped in continuous GC (~100K objects freed every 3s for 54s), never settled on either tabs (`tab-settings`) or the fail-closed error screen, and starved the emulator.
- **Verified Root Cause:** `AppBootstrapProvider` defaulted its prop inline as `bootstrap = () => bootstrapEncryptedDatabase('REAL')`, creating a new function reference on every render. `startBootstrap` depended on `[bootstrap]` and `useEffect` depended on `[startBootstrap]`, so every state update re-triggered `startBootstrap` -> infinite loop.
- **Fix:** Hoisted `defaultBootstrap` to module scope, stored `bootstrap` in a `useRef`, gave `startBootstrap` an empty `[]` dependency list with run-ID cancellation, closed the DB cleanly on unmount, and logged only `safeDiagnosticCode(error)` on failure.
- **Evidence:** In run [52112742212](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52112742212), the app booted cleanly on the first frame, rendered all 5 tabs (`الرئيسية`, `المال`, `العمل`, `التقارير`, `الإعدادات`), and emitted zero GC loops or errors in logcat.
- **Regression Test:** Added two tests in `tests/ui/financeAndDiagnosticsRoute.test.tsx`.

---

### B-006 (verified fixed in run 52115202624) Android 36 emulator `Pixel Launcher isn't responding` modal occluded app accessibility tree during Maestro start
- **Date:** 2026-12-27
- **Impact:** In run [52112742212](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52112742212), `com.shiftwallet.app` booted cleanly behind the modal, but Android's `Pixel Launcher isn't responding` ANR modal sat in foreground focus so Maestro could not see `tab-settings`.
- **Verified Root Cause:** On headless GitHub Actions Android API 36 `google_apis` emulators, `com.google.android.apps.nexuslauncher` triggers a background ANR modal on cold boot when `hide_error_dialogs` is not set.
- **Fix:** Set `adb shell settings put global hide_error_dialogs 1`, `adb shell settings put secure anr_show_background 0`, and broadcast `CLOSE_SYSTEM_DIALOGS` in `.github/workflows/android-e2e.yml` right after boot.
- **Evidence:** In run [52115202624](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52115202624), `after-flow.png` showed the clean Arabic app screen with zero system ANR popups.
- **Strict Policy Clarification:** Suppressing headless emulator dialogs (`hide_error_dialogs 1`) is **only** for the emulator OS's `com.google.android.apps.nexuslauncher` background modal and is **never** considered a fix for any ANR root cause. `logcat.txt` must still be audited for `ANR in com.shiftwallet.app` (zero app ANRs permitted).
- **Regression Test:** Guard in `tests/config/workflowRules.test.ts`.

---

### B-007 (verified fixed in runs 52197382543 and 52203864111) Default bottom tab bar sat inside Android 36 edge-to-edge gesture exclusion zone and rendered `MissingIcon` glyphs
- **Date:** 2026-12-27
- **Impact:** In run [52115202624](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52115202624), tapping `tab-settings` at `(972, 2273)` near the bottom gesture bar was logged by `TouchInteractionService` without switching tabs, and all 5 tabs showed `[X]` missing-icon glyphs flush against the gesture pill.
- **Verified Root Cause:** Default Expo Router `BottomTabBar` used `49dp` height with minimal bottom inset and `MissingIcon`, placing tab touch targets inside Android 36's bottom gesture navigation zone and making them unreliable on real devices.
- **Fix:** Built dedicated [`ShiftWalletTabBar`](../src/features/shell/ShiftWalletTabBar.tsx) passed via `<Tabs tabBar={...}>` with explicit `paddingBottom: Math.max(insets.bottom, 24) + 8`, `minHeight: 56dp` direct `Pressable` touch targets, `initialWindowMetrics` on `SafeAreaProvider`, and real crisp tab glyphs (`⌂`, `◈`, `◷`, `▤`, `⚙`).
- **Evidence:** Verified visually and interactively across ALL 4 Android E2E flows in runs [52197382543](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52197382543) and [52203864111](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52203864111): every tab switch (`tab-home`, `tab-finance`, `tab-settings`) succeeded cleanly on the first tap, and all `after-flow.png` screenshots show generous SafeArea spacing above the Android 36 gesture pill and crisp glyphs with zero `[X]` icons.
- **Regression Test:** Added `ShiftWalletTabBar` SafeArea & press navigation test in `tests/ui/shellScreens.test.tsx`.

---

### B-008 (verified fixed in run 52197236079) `npm 12.2.2` lockfile regeneration broke `npm ci` on GitHub Actions Node 22 runner (`npm 10.9.9`)
- **Date:** 2026-12-28
- **Impact:** Runs [52195980013](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52195980013), [52195981568](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52195981568), and [52196733309](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52196733309) failed at `Install from the lockfile` (`npm ci`) with `EUSAGE` (`@react-native/metro-config@0.89.1 does not satisfy @react-native/metro-config@0.88.2`) even though `npm ci` passed locally.
- **Verified Root Cause:** The dev VM had `npm 12.2.2` while GitHub Actions `actions/setup-node@v4` (`node-version: '22'`) installs `node v22.24.0` with `npm 10.9.9`. `npm 12` Arborist pruned nested `node_modules/react-native/node_modules/@react-native/*` entries that `npm 10.9.9`'s `npm ci` strictly expects.
- **Fix:** Regenerated `package-lock.json` using the exact CI runner version (`npx --yes npm@10.9.9 install && npx --yes npm@10.9.9 ci`) and verified `jest` + `expo install --check`.
- **Evidence:** Fast CI run [52197236079](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52197236079) passed all 5 steps in 49s, followed by green APK builds in [52197382543](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52197382543) and [52203864111](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52203864111).
- **Lesson Learned:** Always generate `package-lock.json` with the exact `npm` major/minor version bundled on the CI runner (`npm@10.9.9` for Node 22) and verify Fast CI before dispatching Android E2E.

---

### B-009 (verified fixed in run 52225377953) Updated GitHub `ubuntu-latest` runner omitted Android SDK `emulator` package
- **Date:** 2026-12-28
- **Impact:** In run [52223173178](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52223173178), the Phase 3 Release APK built cleanly (12m 57s) and saved `apk-pointer`, but the emulator step failed at 2m 40s with `Error: "emulator" package must be installed!`.
- **Verified Root Cause:** `.github/workflows/android-e2e.yml` invoked `sdkmanager` only for `system-images;android-34;google_apis;x86_64` assuming `emulator` was preinstalled on the runner image.
- **Fix:** Checked `[ ! -x "$SDK/emulator/emulator" ]` and installed `"emulator"` alongside the system image via `sdkmanager` (with SIGPIPE guard).
- **Evidence:** Run [52225377953](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52225377953) reused the verified Phase 3 APK in 2m 3s, booted KVM Android cleanly, and passed all 3 isolated flows (`phase3-work-payroll`, `phase2-backup-restore`, `phase2-fresh-install-restore`) in 12m 34s with zero app ANRs.

---

### B-010 (fixed locally in commit bc40e84) Cross-realm `better-sqlite3` `SqliteError` caused false negative with Jest `rejects.toThrow` after RN UI suite
- **Date:** 2026-12-28
- **Impact:** When `tests/ui/shellScreens.test.tsx` ran before `tests/db/phase3WorkAndPayroll.test.ts`, Jest's `expect(promise).rejects.toThrow(/append-only/i)` reported `"Received function did not throw"` even though SQLite's `BEFORE DELETE` trigger genuinely threw `SqliteError`.
- **Verified Root Cause:** Native C++ `better-sqlite3` constructs `SqliteError` in the host Node realm, which fails `instanceof Error` inside Jest's `jest-expo` VM realm after React Native UI tests load.
- **Fix:** Asserted native SQLite trigger errors via explicit `try { await driver.run(...); } catch (e) { ... }` checking `e.message`, matching `ledgerPersistence.test.ts` and `phase2FinanceServices.test.ts`.

---

### B-011 (fixed in commit 7e15f7d) Stale-closure scenario selection reset in `ReportsScreenRoute.loadAll`
- **Date:** 2026-12-28
- **Impact:** Creating a new What-If forecast scenario in `ReportsScreenRoute` immediately cleared `selectedScenarioId` back to `null` inside `loadAll()`, hiding the scenario event input controls until a subsequent re-render.
- **Verified Root Cause:** `handleCreateScenario` called `setSelectedScenarioId(sc.id)` followed by `await loadAll()`, where `loadAll` closed over the stale `selectedScenarioId === null` from before the state flush and reset it to `null`.
- **Fix:** Passed `overrideScenarioId?: string | null` explicitly into `loadAll(sc.id)` and fell back to `scList[0]?.id ?? null`.
- **Prevention:** Regression-tested in `tests/ui/phase4Screens.test.tsx` (creates a scenario and immediately adds a What-If outflow event, asserting zero ledger rows created) and verified end-to-end on Android 36 in run `52239413452`.

---

### B-012 (verified fixed on Android in run 52277247124) Transactions invisible in Finance UI (`UX-12`)
- **Date:** 2026-12-28
- **Impact:** In `v0.4.0`, users could post expenses and see their liquid balance update, but could not view, filter, or tap any transaction row.
- **Verified Root Cause:** `FinanceScreenRoute.tsx` fetched `recentTxns` via `ledger.searchTransactions(...)` and rendered ONLY the counter string `المعاملات المعروضة: ${recentTxns.length}` without mapping or rendering any list rows.
- **Fix:** Added single-source-of-truth [`LedgerService.queryLedgerRegister`](../src/services/ledgerService.ts) returning strictly 1 enriched row per transaction (with account(s), parent+subcategory, split badge, person, tags) and rebuilt [`FinanceScreenRoute.tsx`](../src/features/finance/FinanceScreenRoute.tsx) with a chronological day-grouped Monthly Transaction Register (`finance-txn-list`), month switcher, search/filters, and Transaction Detail modal (Refund + Reverse/Undo).
- **Evidence:** Verified locally in `tests/db/phase41RegisterAndAnalytics.test.ts` (exact §11 fixture) and visually on Android 36 in run [52277247124](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277247124) (`after-flow.png`: `1,300.00 EGP`, `Income 500`, `Expense 200`, `Net 300`, `المعاملات المعروضة: 5 من 5`, day header visible).

---

### B-013 (verified fixed on Android in run 52277247124) Arabic UI aligned left and tab bar ordered LTR on English-OS Android phones (`UX-01`)
- **Date:** 2026-12-28
- **Impact:** On Android phones whose system language is English (`I18nManager.isRTL === false`), Arabic screens aligned left and bottom tabs ordered LTR.
- **Verified Root Cause:** Screens used `arabicAlign(true)` (`'start'`), which resolves to physical left when `I18nManager.isRTL` is `false`, and `ShiftWalletTabBar` hardcoded `flexDirection: 'row'`.
- **Fix:** Added [`textAlignForLocale`](../src/i18n/direction.ts) (`'right'` for `ar`, `'left'` for `en`), [`rowDirectionForLocale`](../src/i18n/direction.ts) (`'row-reverse'` for `ar`, `'row'` for `en`), and [`writingDirectionForLocale`](../src/i18n/direction.ts) across all tabs, modals, and `ShiftWalletTabBar`.
- **Evidence:** Visually proven on English-OS Android 36 emulator in run [52277247124](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277247124) (`after-flow.png`): all Arabic labels align physically right and bottom tabs order RTL (`الرئيسية` rightmost -> `الإعدادات` leftmost).

---

### B-014 (verified fixed on Android in run 52277247124) BiDi money token flipped between `EGP 0.00` and `0.00 EGP` inside Arabic strings (`UX-02`)
- **Date:** 2026-12-28
- **Impact:** Inside Arabic prose, currency code `EGP` jumped to the opposite side of the number.
- **Verified Root Cause:** [`formatMoneyDisplay`](../src/i18n/formatMoney.ts) wrapped only `${signed}` in `\u2066...\u2069`, leaving ` ${currencyCode}` outside the LTR isolate.
- **Fix:** Wrapped the complete `${signed} ${currencyCode}` token inside `\u2066...\u2069` in Arabic mode.
- **Evidence:** Verified in `tests/ui/i18nAndErrors.test.tsx` and visually across all currency amounts in run [52277247124](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277247124) (`after-flow.png`).

---

### B-015 (verified fixed in run 52277247124 & locally) Official non-financial categories never seeded on bootstrap & parent-category budgets missed subcategories (`UX-13`)
- **Date:** 2026-12-28
- **Impact:** Users had no categories/tags UI and `BudgetService.computeStatus` only matched exact `jp.category_id = ?`, missing child subcategory spend under a parent category budget.
- **Verified Root Cause:** `bootstrap.ts` never invoked `ledger.applyMoneyManagerSeedPack(book.id, 'EGP', { includeStarterAccounts: false })`, and `budgetService.ts` did not include child categories in its category filter.
- **Fix:** Auto-seeded non-financial official categories/tags (16 Expense + 8 Income parents, zero accounts, zero transactions) in [`bootstrap.ts`](../src/platform/native/bootstrap.ts), built [`CategoryTagManagerModal.tsx`](../src/features/finance/CategoryTagManagerModal.tsx) and searchable category/tag pickers in [`TransactionFormModal.tsx`](../src/features/finance/TransactionFormModal.tsx), and updated [`BudgetService.computeStatus`](../src/services/budgetService.ts) to roll up `WHERE id = ? OR parent_id = ?`.
- **Evidence:** Verified locally in `tests/db/phase41RegisterAndAnalytics.test.ts` and on Android 36 in run [52277247124](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277247124) (seeded `طعام ومشروبات / إفطار` & `مواصلات وتنقل / تاكسي` selected and posted via live UI).

---

### B-016 (fixed locally in commit c22fdc2) Android SAF `content://` URIs corrupted by `fileUriOf()` and `jp.line_index` column typo in `queryLedgerRegister`
- **Date:** 2026-12-28
- **Impact:** (1) Passing Android Storage Access Framework `content://` URIs to `readSwbakFile` would have prefixed them with `file://`. (2) Initial `queryLedgerRegister` ordered postings by nonexistent `jp.line_index` instead of schema column `jp.ordinal`.
- **Fix:** Updated [`fileUriOf`](../src/platform/native/databaseLocation.ts) to pass `content://` URIs through unchanged and changed `ORDER BY jp.line_index` to `ORDER BY jp.ordinal` in [`ledgerService.ts`](../src/services/ledgerService.ts).
- **Regression Test:** `tests/db/phase41RegisterAndAnalytics.test.ts` and `tests/ui/phase41UxUpgrade.test.tsx`.

---

### B-017 (fixed in commit 7967e22) Maestro `scrollUntilVisible` on `finance-txn-list` stopped at top edge before row text entered viewport
- **Date:** 2026-12-28
- **Impact:** In run [52277247124](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277247124), after posting all 4 §11 transactions cleanly, `scrollUntilVisible` on container `id: finance-txn-list` stopped when only the top 10px of the day header (`الإثنين، 28 ديسمبر 2026`) entered the viewport, causing `assertVisible: ".*DecBreakfast.*"` to fail even though all 5 rows were rendered right below.
- **Fix:** Updated `.maestro/phase41-ux-acceptance.yaml` (commit `7967e22`) to `scrollUntilVisible` directly on row text (`".*DecBreakfast.*"`, `".*DecTaxi.*"`, `".*عرض معاملات.*"`) rather than a tall parent container ID.
- **Status:** Fixed in `7967e22`; re-run `52281737284` could not start because the GitHub Actions free-tier monthly account quota reached 0 remaining minutes at `2026-12-28T11:03:26Z`.

---

### B-018 (fixed & verified locally) Finance Period Summary strip diverged from Reports on Shared Bills (`T08`), Transfer Fees (`T03`), multi-currency accounts, and refund-heavy months
- **Date:** 2026-12-28
- **Impact:** [`FinanceScreenRoute.tsx`](../src/features/finance/FinanceScreenRoute.tsx) previously summed `item.totalAmountMinor` client-side across register items. As a result, a `200 EGP` shared bill (`120` personal expense + `80` receivable) displayed `200.00` expense in Finance while Reports correctly displayed `120.00`; transfer fees (`5 EGP`) were omitted (`0.00` instead of `5.00`); multi-currency items mixed raw currencies; and refund-heavy months were clamped at `0`.
- **Verified Root Cause:** Duplicated client-side aggregation instead of reading strictly from `EXPENSE_CONTROL` and `INCOME_CONTROL` `journal_postings.book_amount_minor`.
- **Fix:** Extended [`LedgerService.getPeriodIncomeExpenseSummary`](../src/services/ledgerService.ts) to support the exact register filters (`accountId`, `categoryId`, `tagId`, `kind`, `query`) directly over `EXPENSE_CONTROL`/`INCOME_CONTROL` in book reporting currency, and wired `FinanceScreenRoute.tsx` to read `periodTotals` directly from it.
- **Regression Test:** `tests/db/phase41RegisterAndAnalytics.test.ts` (`Shared Bills (T08), Transfer Fees (T03), Cross-Currency FX (T12)`) and `tests/ui/phase41UxUpgrade.test.tsx` (`125.00` strictly, never `200.00`).

---

### B-019 (fixed & verified locally) Android keyboard double-shrinking / stuck bottom gap from combining `adjustResize` with `KeyboardAvoidingView behavior="height"`
- **Date:** 2026-12-28
- **Impact:** [`app.json`](../app.json) sets `android.softwareKeyboardLayoutMode: "resize"` (`windowSoftInputMode="adjustResize"`), while [`ScreenShell.tsx`](../src/ui/components/ScreenShell.tsx) and [`ActionSheetModal.tsx`](../src/ui/components/ActionSheetModal.tsx) also set `KeyboardAvoidingView behavior="height"` on Android. On Android 12–14 this causes double-shrinking and can leave a stuck blank gap after keyboard dismissal; inside `<Modal statusBarTranslucent>`, `behavior="height"` can trap the sheet shrunk after dismissing the keyboard.
- **Fix:** In [`ScreenShell.tsx`](../src/ui/components/ScreenShell.tsx), use `behavior={Platform.OS === 'ios' ? 'padding' : undefined}` paired with `Keyboard.addListener('keyboardDidShow' / 'keyboardDidHide')` dynamic bottom scroll padding (cleanly resets to base `bottomPadding` on hide). In [`ActionSheetModal.tsx`](../src/ui/components/ActionSheetModal.tsx), use `behavior="padding"` on both platforms.
- **Regression Test:** `tests/ui/phase41UxUpgrade.test.tsx` (`avoids Android double-shrink in ScreenShell and adds reversible keyboard scroll padding on keyboardDidShow/Hide`).

---

### B-020 (fixed & verified locally) `getMonthlySpendingAnalytics` `topExpenses` ignored shared-bill personal split & filters, and previous-period math drifted on 28/29/30/31-day months
- **Date:** 2026-12-28
- **Impact:** (1) `topExpenses` queried `ft.total_amount_minor` without `EXPENSE_CONTROL` or active filters, listing a `200 EGP` shared bill (`120` personal) as `200.00`. (2) For March 1–31 (31 days), subtracting 31 days from March 1 pulled Jan 29–31 into February's comparison window. (3) Negative net categories in refund-heavy months still drew a 4% width bar.
- **Fix:** Updated [`IntegratedReportsService.getMonthlySpendingAnalytics`](../src/services/phase4/integratedReportsService.ts) to compute `topExpenses` strictly from `EXPENSE_CONTROL` `SUM(jp.book_amount_minor)` with active filters, added calendar-aware `computePreviousPeriodBounds` (exact previous calendar month / calendar year, leap-year safe), passed filters into `prevFlow`, and guarded negative bars (`widthPct = 0`) in [`ReportsScreenRoute.tsx`](../src/features/reports/ReportsScreenRoute.tsx).
- **Regression Test:** `tests/db/phase41RegisterAndAnalytics.test.ts` (Leap Feb 2024 vs March 2024, Jan 30 excluded, refund-heavy negative month, shared bill `topExpenses = 12,000`).

---

### B-021 (fixed & verified on Android 36) Legacy Maestro flows still targeted inline `finance-account-name-input` & top-of-Settings `diag-status-ready` after Phase 4.1 progressive disclosure
- **Date:** 2026-12-28
- **Impact:** `.maestro/phase2-finance-people-budgets.yaml`, `.maestro/phase3-work-payroll.yaml`, and `.maestro/phase4-integrated.yaml` did not tap `finance-add-account-btn` before typing into `finance-account-name-input`, and `.maestro/phase2-sqlcipher-smoke.yaml` / `.maestro/phase4-integrated.yaml` did not scroll down past Preferences in Settings before interacting with SQLCipher diagnostics.
- **Fix:** Updated all affected `.maestro/*.yaml` flows to open the Add Account modal via `finance-add-account-btn` and align scroll directions with the Phase 4.1 Settings layout (`backup` card above `security` card, `centerElement: true`, `extendedWaitUntil` during PBKDF2 backup creation), verified on Android 36 in runs [52430970249](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52430970249) and [52432564091](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52432564091).

---

### B-022 (fixed & verified on Android 36 in run 52423919936) Maestro regex `tapOn: ".*إفطار.*"` collided with Note input placeholder (`مثال: إفطار قبل الوردية`)
- **Date:** 2026-12-29
- **Impact:** In run [52419114011](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52419114011), `.maestro/phase41-ux-acceptance.yaml` ran `tapOn: ".*إفطار.*"` after filtering categories by `"Breakfast"`. Because `txn-note-input`'s Arabic placeholder (`مثال: إفطار قبل الوردية`) also contains `إفطار`, Maestro tapped the wrong element instead of the category chip, saving `DecBreakfast` uncategorized (`مصروف`).
- **Fix:** Updated `.maestro/phase41-ux-acceptance.yaml` (commits `4c4a33c`, `63d9da6`) to `scrollUntilVisible` + `tapOn` exact parent/child chip labels (`"طعام ومشروبات / إفطار"`, `"مواصلات وتنقل / تاكسي وتطبيقات توصيل"`, `"راتب / صرف راتب"`, `"طعام ومشروبات / عشاء"`) and scroll to `finance-available-liquid` before asserting post-mutation balances.
- **Evidence:** 100% PASS on Android 36 + SQLCipher in run [52423919936](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52423919936) (`1/1 Flow Passed in 5m 9s`, `encrypted-db-verdict=PASS`).







---

## v0.4.2 — Consolidated Bugfix & UX (R01–R15)

### B-023 (fixed & verified on Android 36, run 52462494906) Modals/ActionSheets overlapped the Android system navigation bar (R01)
- **Date:** 2026-12-29
- **Impact:** Save/close buttons in bottom-sheet modals could sit under the 3-button/gesture navigation bar.
- **Root cause:** `ActionSheetModal` rendered inside `Modal` outside the app `SafeAreaProvider` context, so insets were zero.
- **Fix:** `ActionSheetModal` wraps content in its own safe-area context with `FALLBACK_INSETS_CONTEXT` and bottom padding; commit `3599f5a`.
- **Regression:** `tests/ui/shellScreens.test.tsx`; Maestro `v042-bugfix-acceptance.yaml`.

### B-024 (fixed & verified on Android 36, run 52462494906) People / Work selection snapped back or acted on a stale entity after archive / create (R02, R03)
- **Impact:** After archiving a person/job or creating a new one the UI re-selected the previous entity; Work job layout forced awkward scrolling and manual 960-minute template entry.
- **Root cause:** Async callbacks captured stale `useState` closures (`personSelectionLost`, `jobSelectionLost`).
- **Fix:** Selection state tracked through `personSelectionLostRef`/`jobSelectionLostRef` (race-free refs); Work job/shift layout and duration entry reworked; commit `3599f5a`.
- **Regression:** `tests/ui/workScreenRoute.test.tsx`, `tests/db/v042BugfixAndGroups.test.ts`.

### B-025 (fixed & verified on Android 36, run 52462494906) Sub-categories: tiny × target and archived parent did not reactivate cascade-archived children (R06)
- **Root cause:** `unarchiveCategory(parent)` restored only the parent row; children archived by the cascade kept `archived_at`.
- **Fix:** Parent unarchive reactivates only children whose archive timestamp matches the cascade; larger touch target; commits `3599f5a`, `3275f58`.
- **Regression:** `tests/db/v042BugfixAndGroups.test.ts`.
- **Found by:** Android run `52451795738` (Maestro could not find the child chip).

### B-026 (fixed & verified on Android 36) Duplicate account names ambiguous & no Account Groups (R07, R08, F02)
- **Fix:** Schema `v5` / migration `005_account_groups` (`account_groups`, `accounts.group_id`), optional groups in the account modal, transactions identify accounts by `account_id`; 40 supported currencies with a searchable `CurrencyPickerModal`; `DatePickerField` replaces free-text dates; commit `3599f5a`.
- **Regression:** `tests/db/schemaUpgradeV2ToV4.test.ts`, `tests/db/v042BugfixAndGroups.test.ts`; real v0.4.1→v0.4.2 upgrade in run `52464780710`.

### B-027 (fixed & verified on Android 36, run 52462494906) Multi-currency: non-book-currency balances were raw-summed into EGP totals and KWD (3 decimals) shown with 2 decimals
- **Impact:** `10.500 KWD` appeared as `105.00 KWD`; EGP `allocatedSavings`/`netWorth` were polluted by foreign balances.
- **Root cause:** `getBookBalancesSummary` summed `balance_minor` of all accounts regardless of currency; screens hardcoded minor unit `2`.
- **Fix:** Per-currency `foreignBalances` (using `native_amount_minor` and the exact `getDefaultCurrencyMinorUnit`) kept out of book-currency totals; Home shows `home-foreign-balances`; commit `2d1a3d8`.
- **Regression:** `tests/db/v042BugfixAndGroups.test.ts`; Maestro asserts `10.500 KWD` after cold restart (run `52462494906`).
- **Found by:** Android screenshot of failed run `52455757130`.

### B-028 (fixed & verified on Android 36, run 52462494906) BiDi date reversal and untranslated "Opening balance" label (R09)
- **Fix:** Dates rendered through isolated LTR runs / `DatePickerField`; label localized; commit `3599f5a`.

### B-029 (fixed & verified on Android 36, run 52476783681) Legacy Maestro flows tapped the opening-balance field before it was scrolled into view
- **Impact:** Run `52475631404` (`phase41`) failed: `finance-opening-balance-input` hidden behind the keyboard/new Group and Currency sections of the account modal.
- **Fix:** Legacy flows now `hideKeyboard` + `scrollUntilVisible` first (commit `afeffb6`). App code unchanged.

### B-030 (fixed & verified on Android 36, run 52481297134) Phase 4 Maestro flow failed to scroll past input/button rows on longer v0.4.2 Work screen
- **Impact:** Runs `52478412791` (`work-receipt-key-input`) and `52479782974` (`work-reminder-item`) failed on `phase4-integrated` when Maestro `scrollUntilVisible` started its swipe gesture on an interactive field/button.
- **Fix:** Added explicit non-interactive swipe gestures (`50%,66% → 50%,30%` / `25%`) and matched visible `.*PERMISSION_DENIED.*` text in `.maestro/phase4-integrated.yaml` (commits `1d2fa85`, `8acb0e0`). App code unchanged.
- **Evidence:** Both `phase4-integrated` (`4m 43s`) and `phase4-fresh-install-restore` (`52s`) passed with `0` app ANRs in run `52481297134`.
