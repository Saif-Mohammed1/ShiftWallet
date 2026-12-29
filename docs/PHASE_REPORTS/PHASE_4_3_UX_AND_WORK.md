# ShiftWallet — v0.4.3 Consolidated UX, Shift Time/Breaks & Monthly Payroll Rules Report

**Release:** `v0.4.3` (`versionCode: 7`, `schema v6`)  
**Release Commit (APK):** `61c4399a0afe61c63524b988dfd3adf644fbce39`  
**Status:** Verified locally (`31/31` Jest suites, `150/150` tests, `tsc --strict` 0 errors, `expo-doctor` 20/20, `check:sdk` OK) and on real Android 36 + SQLCipher KVM emulator (`0` app ANRs across all 4 suites) — **awaiting owner physical-phone review before Phase 5**.

---

## 1. Consolidated Scope Implemented in `v0.4.3`

1. **Inline `+ مجموعة جديدة` Shortcut Inside Account Modals (`FinanceScreenRoute.tsx`):**
   - Users can create a new Account Group inline while adding or editing an account without leaving the modal; the newly created group is immediately auto-selected.
2. **Grouped, Collapsible, Searchable Account Picker (`src/ui/components/AccountPickerField.tsx`):**
   - Mirrors the grouped Category Picker UX: Group → Account hierarchy with account counts, live native balances, instant bilingual search, and strict `account.id` disambiguation (never name-based).
   - Wired across `TransactionFormModal` (primary account, transfer destination, mixed-funding second account), `FinanceScreenRoute` (People lend/borrow/repay), and `WorkScreenRoute` (Payroll receipt deposit account).
3. **Collapsible / Expandable Parent Categories with Branch Counts (`src/features/finance/CategoryTagManagerModal.tsx`):**
   - Parent category headers collapse/expand with live branch counts (`طعام ومشروبات (8)`), global **فتح الكل / طي الكل** toggle, and automatic expansion on search or tapping `+ فرعي`.
4. **Unified Native 24-Hour Time Picker + Manual Input (`src/ui/components/TimePickerField.tsx`):**
   - Powered by official Expo SDK 58 `@react-native-community/datetimepicker` (MIT license recorded in `THIRD_PARTY_NOTICES.md`) alongside direct `HH:MM` manual entry.
   - Unified across Shift Templates (create & edit) and Calendar Individual Shifts with automatic overnight detection and explicit next-day end date display.
5. **Unified Break Management & 4-Metric Live Preview (`src/ui/components/BreakManagementFields.tsx`, `src/core/domain/work/shiftTime.ts`, `src/services/work/workCoreService.ts`):**
   - Replaces "Unpaid Break" with **"مدة الاستراحة (ضمن الوردية)"** + **Paid / Unpaid** toggle (`مدفوعة` / `غير مدفوعة`), quick presets (`0, 15, 30, 45, 60` min), and custom input.
   - Enforces break inclusion inside shift duration (`unpaid + paid < duration`, never added on top).
   - Displays 4 separate metrics live: **Total Shift Duration**, **Break Duration (Paid/Unpaid)**, **Actual Work Hours (`total - break`)**, and **Paid Hours (`total` if paid break, `total - break` if unpaid)**.
   - Example verified locally and on Android 36: `07:00 → 19:00` + `60m` break → Paid break = `12.0h total / 1.0h break / 11.0h actual work / 12.0h paid`; Unpaid break = `12.0h total / 1.0h break / 11.0h actual work / 11.0h paid`.
   - Individual shift break overrides (`updateShiftBreak`) mark `is_exception = 1` without mutating the source template; templates and repeating rotations preserve paid/unpaid breaks end-to-end.
6. **Monthly Fixed Salary + Paid Monthly Rest Days + Configurable Unpaid Absence Divisor (`src/data/migrations/006_v043_monthly_rules.ts`, `src/core/domain/work/payrollEngine.ts`, `src/services/phase4/workExpenseService.ts`):**
   - Fixed monthly salary stays full across `28 / 30 / 31`-day calendar months (`prorateFixedSalary = false`).
   - Configurable `monthlyRestDaysQuota` (default `4` days/month) + seeded `Monthly Rest / Paid Off Day` (`راحة / إجازة شهرية مدفوعة`, `isPaid = true` → `0` EGP deduction, monthly counter `X / 4`).
   - 1-tap reclassification (`reclassifyLeaveEvent` / `cancelLeaveEvent`) on the Calendar day panel switches an absence between **Paid Leave (0 deduction)** and **Unpaid Absence (deducted)** without deleting history.
   - Configurable unpaid-absence daily rate divisor (`monthlyAbsenceDivisorMode`):
     - `FIXED_30`: `salary / 30` (default for new monthly jobs)
     - `CALENDAR_MONTH_DAYS`: `salary / 28..31`
     - `REQUIRED_WORK_DAYS`: `salary / (monthDays - restQuota)`
     - `EXPECTED_WORK_DAYS`: legacy default preserved on pre-v6 migrated rows for 100% backward compatibility.
7. **Dynamic App Version Display (`src/features/settings/DiagnosticsScreenRoute.tsx`):**
   - Settings About card now reads `app.json` (`expo.version`) dynamically (`0.4.3`) instead of a hardcoded string.

---

## 2. Verification Matrix (Local vs. Android 36 Emulator vs. Physical Phone)

| Check / Suite | Local (Jest / SQLite / `tsc`) | Android 36 + SQLCipher KVM Emulator | Physical Phone |
|---|---|---|---|
| TypeScript `--strict` + SDK + Doctor | **PASS** (`0` errors, `expo-doctor` 20/20, `check:sdk` OK) | N/A | N/A |
| Jest Suite (`31/31` suites, `150/150` tests) | **PASS** (includes `v043WorkAndPickers.test.ts`, `v043UiAcceptance.test.tsx`, `schemaUpgradeV2ToV4.test.ts` v2→v6) | N/A | N/A |
| Fast CI (GitHub Actions) | N/A | **PASS** (`52515411619` + post-commit runs) | N/A |
| `v042` + `v0.4.3` Acceptance (`AccountPickerField`, Paid/Unpaid Breaks `15:00→07:00` & `07:00→19:00`, Native TimePicker, Monthly Rules, Groups, KWD 3-dec, Cold Restart) | **PASS** | **PASS** (run [`52542813926`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52542813926), `6m 58s`, `835,584 B` `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| Real In-Place Upgrade (`v0.4.1` `versionCode=5` schema `v4` → `v0.4.3` `versionCode=7` schema `v6` via `adb install -r`) | **PASS** (`schemaUpgradeV2ToV4.test.ts`) | **PASS** (run [`52557499051`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52557499051), `versionCode 5 → 7`, `2,780.00 EGP` + `0.4.3` verified, `823,296 B` `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| Phase 4.1 Regression (`phase41-ux-acceptance`) | **PASS** | **PASS** (run [`52560925050`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52560925050), `823,296 B` `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| Phase 4 Integrated + Swap-Rollback + Cross-Keystore `.swbak` Fresh-Install Restore (`phase4`) | **PASS** | **PASS** (run [`52564756243`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52564756243), `phase4-integrated` + `phase4-fresh-install-restore` rc=0, distinct DB SHA-256 `575d5958...` → `ec83e0f4...`, `831,488 B` `CIPHERTEXT`, `0` ANRs) | **NOT RUN** |
| `arm64-v8a` Personal Release APK (`versionCode=7`, `test_diagnostics_enabled=0`) | **PASS** (`workflowRules.test.ts`) | **PASS** (run [`52566919576`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52566919576), Artifact `18165161337`, `38,397,054 B`, V2 cert `fac61745...3b9c`, SHA-256 `1618cf01f4eb9a32bf8cd1d20370bedceccdb51658fc4762133059d4c1defa22`) | **NOT RUN** (ready for sideload over `v0.4.2`) |
| Hardware-Only Items (`R14`: Native TimePicker dialog on Samsung/OneUI, App Lock biometrics, Android SAF picker, GRANTED OS notification delivery, third-party keyboards) | Unit/Mock only | **NOT RUN** | **NOT RUN** |
