# ShiftWallet — Agent Handoff Document (`AGENT_HANDOFF.md`)

**Last Updated:** 2027-01-02  
**Active Phase:** **Phase 5.1** — Export Quality, Advanced Payroll, Custom Overtime, Work Calendar & Data Integrity (`v0.5.0` → `v0.5.1`, `versionCode: 8 → 9`, `schema v7 → v8`)  
**Branch:** `main`  
**Baseline Tag:** `phase-5-v0.5.0-verified` (`baa9d2d` docs commit; `5764ca92f6aa49fdadfb021bb0dfa3f8edf846c4` `v0.5.0` APK code commit)  
**Latest Saved Checkpoint Commit:** `db5ee8f` (W2–W4) → next commit saves W5 (`LOCAL_PASS`)

---

## 1. Current State Summary

### Completed & Verified (Baseline `v0.5.0`)
- Phases 0–5 verified locally (`34/34` Jest suites, `160/160` tests, `T54` benchmark) and across 5 Android 36 + SQLCipher E2E suites (`phase5` `52625991665`, `upgrade-041-to-042` `52628597775`, `v042` `52634761778`, `phase4` `52640989005`, `phase41` `52644712065`) + clean `v0.5.0` `arm64-v8a` APK (`52646296391`, Artifact `18196809210`, SHA-256 `5539a384...60cfc16`, V2 cert `fac61745...033b9c`, archived locally at `/home/antigravity/shiftwallet-private-archive/apks/v0.5.0-arm64/ShiftWallet-v0.5.0-arm64.apk`).

### Completed in Phase 5.1 So Far
- **W1 (Audit & Planning — DONE, commit `1b839ed`):** Audited all 5 real v0.5.0 exports and codebase; established `PHASE_5_1_PROGRESS.md`, `AGENT_HANDOFF.md`, and `PROGRESS.md`.
- **W2 (Arabic Unicode PDF Engine — LOCAL_PASS, commit `db5ee8f`):** Built pure-TS Type0 CIDFontType2 PDF-1.4 engine with embedded Noto Sans + Noto Sans Arabic (`SIL OFL-1.1`, `THIRD_PARTY_NOTICES.md`), Arabic contextual shaping, Lam-Alef ligatures, BiDi reordering, `/ToUnicode` searchable extraction, A4 KPI cards, vector category charts, repeating headers, historical period-end balance snapshots (`asOfDate` in `LedgerService`), and verified visually with `pdftoppm` + `pdftotext` + `pypdf`.
- **W3 (Numeric Styled Excel — LOCAL_PASS, commit `db5ee8f`):** Built `xlsxBuilder.ts` with real numeric `<v>` cells, Excel 1900 serial dates, valid `Normal` default style (0 `openpyxl` warnings), EGP/USD/KWD/JPY number formats, AutoFilter, Freeze Panes, RTL, Formula Injection guard (`E15`), single-row `Transactions` + separate `Transaction Details`, live `PayrollService` summaries (`B-033` fixed), and full optional sheets.
- **W4 (Unified Export Center — LOCAL_PASS, commit `db5ee8f`):** Built `ExportCenterModal.tsx` (XLSX/PDF/CSV/JSON/HTML/ICS, period presets + custom `DatePickerField`, Book/All-Books/Account/Job filters, selectable sections, AR/EN/Bilingual, privacy toggles, unencrypted warning, SAF & Share) and wired into Settings (`DiagnosticsScreenRoute`), Reports (`ReportsScreenRoute`), and Work (`WorkScreenRoute`).
- **W5 (Schema v8 + Advanced Payroll Engine + Custom Overtime — LOCAL_PASS):** Added strictly additive `008_phase51_payroll_and_overtime.ts` (`LATEST_SCHEMA_VERSION = 8`, `overtime_entries`, `comp_off_ledger`, `shifts.day_classification`/`comp_off_earned_min`, `pay_rate_versions` v8 columns), exact BigInt rational OT math in `payrollEngine.ts` (zero early rounding drift across `×1..×4`, `FIXED_HOURLY`, `FIXED_TASK`, multi-entry override/reset, independent OT vs absence divisor, `FIXED_MONTHLY` vs `ATTENDANCE_MONTHLY`, `1/15/30` min rounding `NEAREST`/`DOWN`/`UP`, holiday/rest-day policies incl. comp-off & `STACK`/`NO_STACK_USE_HIGHER`), full CRUD + overlap rejection in `WorkCoreService`, snapshot + comp-off finalization & cross-book guards in `PayrollService`, Excel `modPay` reconciliation, and verified with `tsc --noEmit` (0 errors) + `8/8` Jest suites (`31/31` tests).

### Remaining Work (In Order)
1. **W6:** Work Calendar (`OT`/`×2`/custom multiplier badges + legend + rich day breakdown), Day Note UX (`Keyboard.dismiss()`, read card with Edit/Cancel/Delete, draft preservation & date-switch guard), organized collapsible Job Settings, shift overlap/duplication guard (remove hardcoded `allowOverlap: true`), rotation idempotency, clear `selectedPeriodIdRef` on job switch, `OvertimeEntryModal.tsx`, and Advanced Work Reports.
2. **W7:** Full local test suite (`E01–E20`, `P01–P35`, `C01–C18`, `T54` 10k export perf, `v2→v8` upgrade, `.swbak` v1/v2 compatibility, `openpyxl` + `pypdf` + `pdftoppm` visual verification).
3. **W8:** Bump to `v0.5.1` (`versionCode: 9`), Android 36 + SQLCipher E2E (`phase51`, real `v0.5.0 → v0.5.1` in-place upgrade, `phase5`, `v042`, `phase4` + cross-Keystore restore, `phase41`), clean `arm64-v8a` APK (`test_diagnostics_enabled=0`), full docs update, tag `phase-5.1-v0.5.1-verified`, and final Arabic delivery report.

---

## 2. Root-Cause Findings from Audit (Sections 1, 2, 4, 7, 16, 18, 19)

1. **PDF Arabic Stripping (`B-031` — P0 — FIXED locally in W2):** Replaced `/Helvetica` + `sanitizePdfAscii` with embedded Noto Sans + Noto Sans Arabic CIDFontType2 + `/ToUnicode` + Arabic shaping/BiDi.
2. **Excel String Numbers & Missing Default Style (`B-032` — P0 — FIXED locally in W3):** Replaced `inlineStr` amounts with real numeric `<v>` cells + Excel serial dates + `<cellStyles>` `Normal` default style + Formula Injection guard.
3. **Open Pay Periods Showing `0.00` in Excel Payroll Sheet (`B-033` — FIXED locally in W3):** `RichExportService` now computes live summaries via `PayrollService.calculatePayPeriodSummary()`.
4. **Hardcoded `allowOverlap: true` Allowing Silent Duplicate Shifts (`B-034` — P0 — FIXING in W6):** `WorkScreenRoute.tsx` lines 819 & 930 passed `allowOverlap: true` unconditionally; also `handleApplyFourOnFourOff` created a new rotation pattern on every tap.
5. **Payroll-Job & Cross-Book Guards (`B-035` — Service layer FIXED locally in W5; UI ref guard in W6):** Cross-book/job ownership enforced in `WorkCoreService` and `PayrollService`; still clear `selectedPeriodIdRef.current` on job switch in `WorkScreenRoute.tsx`.
6. **Monthly Overtime Zeroed Out (`B-036` — P0 — FIXED locally in W5):** Fixed in `payrollEngine.ts` via `monthlyOvertimeEnabled` and explicit `overtime_entries` using exact BigInt rational arithmetic.
7. **Day Note Keyboard & Edit UX (`B-037` — FIXING in W6):** `handleSaveDayNote` never called `Keyboard.dismiss()` and kept `TextInput` always expanded.

---

## 3. Active CI Runs / Blockers
- **Active CI Runs:** None pending for Phase 5.1 yet.
- **Blockers:** None.

---

## 4. Exact First Step for Next Agent (if resumed mid-phase)
- Begin **W6**: Build `src/features/work/OvertimeEntryModal.tsx`, wire calendar OT/holiday badges & legend, fix Day Note UX (`B-037`), fix shift `allowOverlap` & rotation idempotency (`B-034`), clear `selectedPeriodIdRef.current` on job switch (`B-035` UI), and organize collapsible Job Settings in `src/features/work/WorkScreenRoute.tsx`.

---

## 5. Muse W6/W7 Checkpoint (2027-01-02)

Branch `experiment/muse-w6-day-note` (Draft PR #1, not merged). W6 Day Note + Custom Overtime UI + calendar OT/holiday badges + B-034 overlap guard + job-settings policy editors are implemented locally with UI tests 9/9 PASS and `tsc --strict` clean at checkpoint. W7: `phase5UiAcceptance` fixed at root (date-sensitive seed) 3/3 PASS twice; payroll P0 (C01–C05) and export (D-08/D-09/D-10) fixes in parallel groups pending integration + full gates. Android/APK (W8) NOT RUN. Phase 5.2 items (FX rate, reconciliation sign, reversal side-effects, .swbak atomicity) intentionally untouched. Next: integrate parallel groups, run full Jest + check:sdk + expo-doctor, record actual numbers in PHASE_5_1_PROGRESS.md, then W8 only on owner instruction.

## 6. W6/W7 Integrated (2027-01-02)

W6 and W7 are `LOCAL_PASS`: full Jest 41/41 suites, 196/196 tests; `tsc --strict` clean; `expo-doctor` 20/20; `check:sdk` timed out on network (retry). Local commits `d70a164`, `3159908`, `1c22b45`, `b097f87` on `experiment/muse-w6-day-note` await owner-approved push (PR #1). Next is W8 only: version bump v0.5.1/versionCode 9, Android 36 + SQLCipher E2E, v0.5.0 upgrade test, arm64 APK on free GitHub runners. Do not merge to `main` without owner approval; do not start Phase 5.2/6.


## 7. W8 Prepared (2027-01-02) — Android/APK NOT_RUN

On `experiment/muse-w6-day-note`: identity bumped to v0.5.1 / versionCode 9 (`1991e40`, incl. `SWBAK_APP_VERSION`); new Maestro flows `.maestro/phase51-overtime-daynote.yaml`, `.maestro/upgrade-050-seed.yaml`, `.maestro/upgrade-050-verify.yaml` + `.ci/run-upgrade-050-to-051.sh` (`7558ab3`); `android-e2e.yml` gained allowlisted `phase51` and `upgrade-050-to-051` flows, a v0.5.0 baseline build from tag `phase-5-v0.5.0-verified` (APK code `5764ca9`, asserted versionCode 8), baseline artifact download, upgrade install exclusion, and a hard versionCode=9 gate on the built APK (`858edb7`). Triggers, least-privilege permissions, SHA-pinned actions, artifact guard, and arm64 diagnostics=0 are unchanged. Local gates after the bump: `tsc --strict` 0 errors, Jest 41/41 suites 196/196, YAML syntax valid (workflow + flows), `bash -n` OK. **No Android run and no APK build have happened yet (NOT_RUN).** Coordinator next steps, in order (full runbook + APK acceptance criteria in `PHASE_5_1_PROGRESS.md` §3): push branch → dispatch full-e2e/phase51/x86_64 → dispatch full-e2e/upgrade-050-to-051/x86_64 → only if both PASS, dispatch build-only/phase51/arm64-v8a and deliver artifact link + SHA-256 + build commit. Do not merge to `main` without owner approval; do not start Phase 5.2/6; experimental preview only, no real Money Manager data.

## 8. W8 Regression Runs 83–84 (2027-01-02) — FAIL, fixes pending rerun

Two `w8-regression` dispatches on `experiment/muse-w6-day-note` (runs 83 `53265510835`/`fccfc93`, 84 `53272404703`/`1825c8c`): build + APK identity/signer gates PASS both times; `phase51` + `phase4-integrated` PASS; `phase5`, `v042`, `phase41`, `phase2-backup-restore`, `phase4-fresh-install-restore` FAIL both times (failure points moved — see comparison table in `PHASE_5_1_PROGRESS.md`). No ANR/crash. Root causes: `ActionSheetModal` ScrollView missing `flexShrink: 1` (RN default 0) overflowing behind keyboard on API 36; run-83 `hideKeyboard` additions closing the transaction modal via Back; fast centered Maestro scrolls overshooting in Settings. Fixes applied locally (app flexShrink, hideKeyboard removals, `speed: 40` on three Settings scrolls, v042 input assertion). Next: rerun individually in order `phase5` → `phase41` → `v042` → `phase2-backup-restore` → `phase4`, then full `w8-regression`; only after PASS proceed to `upgrade-050-to-051` and arm64 build-only. Workflow file edits remain owner-uploaded (connector lacks workflows permission). Do not merge to main, do not start Phase 5.2/6.
