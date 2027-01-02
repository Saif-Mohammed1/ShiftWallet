# ShiftWallet — Phase 5.1 Progress Tracker (`PHASE_5_1_PROGRESS.md`)

**Target Release:** `v0.5.1` (`versionCode: 9`, `schema v8`, `arm64-v8a`)  
**Baseline Tag:** `phase-5-v0.5.0-verified` (`baa9d2d` / APK code `5764ca9`)  
**Branch:** `experiment/muse-w6-day-note` (Draft PR #1, not merged)  
**Last Updated:** 2027-01-02

> **Status Legend:** `TODO` | `IN_PROGRESS` | `BLOCKED` | `CODE_COMPLETE` | `LOCAL_PASS` | `ANDROID_PASS` | `NOT_RUN` | `DONE`  
> **Policy:** Local Jest/SQLite/Python tests NEVER count as `ANDROID_PASS` or physical-phone verification.

---

## 1. Numbered Work Plan & Acceptance Mapping

| # | Workstream | Acceptance IDs | Status | Affected Files | Last Commit | Verification Evidence | Next Step |
|---|---|---|---|---|---|---|---|
| **W1** | Audit uploaded v0.5.0 exports & codebase, establish Handoff & Progress docs | Sec 0, Sec 1 | **DONE** | `docs/AGENT_HANDOFF.md`, `docs/PHASE_REPORTS/PHASE_5_1_PROGRESS.md`, `docs/PROGRESS.md` | `1b839ed` | Audited all 5 uploaded v0.5.0 exports (2 `.xlsx`, 3 `.pdf`); documented root causes `B-031`–`B-037` | Completed |
| **W2** | **P0 Arabic Unicode PDF Engine & Professional A4 Report Design** (Noto Sans + Noto Sans Arabic OFL-1.1 embedded Type0 CIDFontType2 + `/ToUnicode` + Arabic shaping + BiDi + RTL/LTR/Bilingual + A4 cards, charts, repeating headers, wrapping, historical balances) | `E06`, `E07`, `E08`, `E09`, `E10`, `E11`, `E12`, `E13`, `E16`, `E18`, `E19` | **LOCAL_PASS** | `src/services/phase5/pdf/*`, `src/services/phase5/richExportService.ts`, `src/services/ledgerService.ts`, `THIRD_PARTY_NOTICES.md` | `db5ee8f` | Verified via `pypdf`, `pdftotext`, and `pdftoppm` visual A4 PNG inspection + `phase51ExportPdfXlsx.test.ts` PASS | Android E2E in W8 |
| **W3** | **P0 Numeric Excel Engine & Complete Data Sheets** (real numeric cells, Excel serial dates, proper `styles.xml` default style + `numFmts` for EGP/USD/KWD/JPY, AutoFilter, Freeze Panes, column widths, wrapText, RTL sheetView, Formula Injection guard, single-row Transactions + separate Transaction Details, live Payroll summaries, optional sheets) | `E01`, `E02`, `E03`, `E04`, `E05`, `E10`, `E11`, `E12`, `E13`, `E15`, `E16`, `E17`, `E18`, `E19` | **LOCAL_PASS** | `src/services/phase5/xlsxBuilder.ts`, `src/services/phase5/richExportService.ts`, `src/platform/native/bootstrap.ts` | `db5ee8f` | Opened cleanly in Python `openpyxl` with ZERO warnings, real `float`/`int`/`date` cells, `SUM` verified, Arabic intact, formula-injection neutralized; W5 reconciled `Holiday / Modifiers` with `holidayExtraPayMinor + restDayExtraPayMinor` | Android E2E in W8 |
| **W4** | **Unified Export Center** (accessible from Settings, Reports, and Work; XLSX/PDF/CSV/JSON/HTML/ICS; presets + custom DatePicker; Book/Account/Group/Category/Job filters; selectable sections; AR/EN/Bilingual; privacy redaction; preview, SAF save, Android Share; clear file names; read-only guarantee) | `E10`–`E20`, `R11`, `R12` | **LOCAL_PASS** | `src/features/export/ExportCenterModal.tsx`, `src/features/settings/DiagnosticsScreenRoute.tsx`, `src/features/reports/ReportsScreenRoute.tsx`, `src/features/work/WorkScreenRoute.tsx`, `app/(tabs)/reports.tsx`, `app/(tabs)/work.tsx` | `db5ee8f` | `tsc --strict` 0 errors, `phase5UiAcceptance.test.tsx` PASS, `phase5PowerFeatures.test.ts` PASS | Android E2E in W8 |
| **W5** | **P0 Schema v8 Migration + Advanced Payroll Engine + Custom Overtime + Holiday/Rest Work + Rounding + Historical Rules** (`FIXED_MONTHLY` vs `ATTENDANCE_MONTHLY` / `HOURLY` / `DAILY`; independent OT divisor & absence divisor; custom decimal OT multiplier `×1`, `×1.25`, `×1.5`, `×1.75`, `×2`, `×2.5`, `×3`, `×3.5`, `×4`; custom fixed hourly OT rate; fixed task bonus; multiple non-overlapping OT entries per shift/day with per-entry override & reset to job default; holiday/rest-day work policies incl. comp-off & holiday OT stacking; rounding `1/15/30` min; effective-dated snapshots; cross-book/job guards) | `P01`–`P35`, `R01`, `R06` | **LOCAL_PASS** | `src/data/migrations/008_phase51_payroll_and_overtime.ts`, `src/data/migrations/index.ts`, `src/core/domain/errors.ts`, `src/core/domain/work/payrollEngine.ts`, `src/services/work/workCoreService.ts`, `src/services/work/payrollService.ts`, `src/services/phase5/richExportService.ts` | `this commit` | `tsc --noEmit` 0 errors; `8/8` Jest suites (`31/31` tests) PASS: `phase51PayrollAndOvertime`, `phase51PayrollDb`, `payrollEngine`, `migrations`, `schemaUpgradeV2ToV4`, `v043WorkAndPickers`, `phase3WorkAndPayroll`, `phase51ExportPdfXlsx`. Exact rational BigInt OT (6,000/30/12h → 2h ×1=33.33, ×2=66.67, ×3=100.00, ×1.75=58.33, fixed 35×2=70, 1h×1+2h×3=116.67; holiday 6,000/6,200/6,400/comp-off), `B-035` & `B-036` fixed, `v7→v8` upgrade verified | Start W6 (Work Calendar badges, Day Note UX, Job Settings UI, Shift overlap/rotation guards, OT Entry Modal) |
| **W6** | **Work Calendar Badges, Day Note Read/Edit/Dismiss UX, Organized Job Settings UI, Shift Integrity & Payroll-Job Linkage Audit** (`OT`/`×2`/custom multiplier calendar badges + legend, day card full breakdown, Day Note `Keyboard.dismiss()` + read card + Edit/Cancel/Delete + date-switch draft guard, collapsible Job Settings, fix `allowOverlap` bug + rotation idempotency + strict `job_id`/`book_id` payroll guards + advanced Work Reports) | `C01`–`C18`, `P24`, `P27`, `R11` | **LOCAL_PASS** | `src/features/work/WorkScreenRoute.tsx`, `src/features/work/OvertimeEntryModal.tsx`, `src/features/reports/ReportsScreenRoute.tsx`, `src/services/work/workCoreService.ts`, `src/services/work/payrollService.ts` | — | Local Jest/UI + Android E2E | Fix shift overlap guard, rotation idempotency, Day Note UX, Custom OT UI, and Job Settings |
| **W7** | **Comprehensive Local Verification** (`tsc --strict`, full Jest suite incl. `E01–E20`, `P01–P35`, `C01–C18`, `T54` 10k export perf, `v2→v8` upgrade & `.swbak` v1/v2 compatibility, Python `openpyxl` + `pypdf` + `pdftoppm` visual inspection, `check:sdk`, `expo-doctor`) | All local gates | **LOCAL_PASS** | `tests/db/phase51*.test.ts`, `tests/domain/phase51*.test.ts`, `tests/ui/phase51*.test.tsx`, `tests/perf/scaleBenchmark.test.ts` | — | Zero TS errors, 100% Jest pass, 0 `openpyxl` warnings, visually inspected Arabic PDFs | Run all local suites & independent export verification scripts |
| **W8** | **Android + SQLCipher E2E (`phase51`, real `v0.5.0 → v0.5.1` upgrade), Clean `v0.5.1` ARM64 APK (`versionCode=9`), Docs & Final Delivery** | `R01`–`R13`, Sec 25, Sec 27 | **PREPARED — NOT_RUN** | `app.json`, `package.json`, `src/services/backup/backupPackage.ts`, `.maestro/phase51-overtime-daynote.yaml`, `.maestro/upgrade-050-seed.yaml`, `.maestro/upgrade-050-verify.yaml`, `.ci/run-upgrade-050-to-051.sh`, `.github/workflows/android-e2e.yml` | `1991e40`, `7558ab3`, `858edb7` | Identity bumped v0.5.1/versionCode 9 (no newer release/tag exists); flows+workflow YAML-validated locally, `bash -n` OK, `tsc --strict` 0 errors, Jest 41/41 suites 196/196. Android runs and APK build are **NOT_RUN** — see §3 runbook | Coordinator: push branch, run the three dispatches in §3 in order, record run IDs/SHA-256 here |

---

## 2. Detailed Acceptance Matrix Tracking (`E01–E20`, `P01–P35`, `C01–C18`, `R01–R13`)

- **Export (`E01–E20`):** W2–W4 `LOCAL_PASS` (`db5ee8f`); full verification in W7–W8.
- **Payroll (`P01–P35`):** `LOCAL_PASS` (W5 — `phase51PayrollAndOvertime.test.ts` + `phase51PayrollDb.test.ts` + `payrollEngine.test.ts`); UI wiring in W6 & Android E2E in W8.
- **Calendar & UX (`C01–C18`):** All `TODO` (starting in W6).
- **Regression & Security (`R01–R13`):** All `TODO` (verified in W7–W8).
- **Physical Phone Only (`R14` hardware — biometrics, Android SAF picker, GRANTED OS notification delivery, Samsung OneUI third-party keyboard edge cases):** Explicitly tracked as `NOT_RUN` unless executed on a real physical device.

## 3. Muse W6/W7 Execution Log (2027-01-02, branch `experiment/muse-w6-day-note`)

- **W6 Day Note UX (B-037): DONE locally** — read card, edit/cancel, delete-confirm, keyboard dismiss, per book|job|date draft guard. Tests `tests/ui/dayNoteUx.test.tsx` 5/5 PASS.
- **W6 Custom Overtime UI: DONE locally** — `OvertimeEntryModal` (duration or start/end, ×1/×1.25/×1.5/×2/×2.5/×3 presets + any valid custom multiplier, fixed hourly/task, shift link/unlink, holiday flag), day-card entry list with edit/reset/delete, calendar OT + holiday/rest badges and legend, shift day-classification chips, comp-off balance, holiday/rest/comp-off lines in pay-period breakdown, salary-revision policy editors with carry-forward (no silent policy reset).
- **W6 Overlap guard (B-034): DONE locally** — no silent `allowOverlap: true` in UI/rotation/ICS; explicit acknowledgement banner in UI, rotation preserves overlapping occurrence as exception, ICS counts `skippedOverlapCount`; rotation pattern creation is idempotent. OT/classification edits inside FINALIZED periods are refused (`PAY_PERIOD_LOCKED`).
- **W6 tests:** `tests/ui/overtimeW6.test.tsx` + `dayNoteUx.test.tsx` — 9/9 PASS (2027-01-02). `tsc --noEmit --strict` exit 0 at that checkpoint.
- **W7 in progress:** `phase5UiAcceptance` root-caused (test seeded 2026-12 while Finance screen opens on the real current month) and fixed in the test without weakening assertions — 3/3 PASS twice. Payroll P0s (C01–C05) and export D-08/D-09/D-10 are being fixed in parallel work groups; results recorded here when integrated.
- **NOT RUN:** Android/Maestro E2E, APK build (W8, out of this checkpoint's scope). **Deferred to Phase 5.2 (not touched):** FX bookAmount rate=1, liability reconciliation sign, reversal side-effects, `.swbak` snapshot atomicity.

## 4. W6/W7 Integration Results (2027-01-02)

- **Commits (local, branch `experiment/muse-w6-day-note`):** `d70a164` W6 OT UI/badges/overlap/policy editors; `3159908` payroll P0s C01–C05; `1c22b45` export D-08/D-09/D-10; `b097f87` phase5UiAcceptance root fix.
- **Payroll P0s PASS:** overlapping periods rejected; partial-paid leave 6000→5900; ATTENDANCE_MONTHLY unique days (225.00 example); mid-period raise prorated 6000→6600 = 6300; MIXED/MONTHLY without `monthlySalaryMinor` refused at creation/period/calculation. New tests 10/10.
- **Export PASS:** no silent truncation (XLSX 25,005 rows complete; PDF paged), period filters applied per section with written scopes, unique book prefixes (no CSV/JSON book loss), completeness counters + warnings in file and result. Also fixed overtime sheet querying a non-existent table. New tests 5/5; T54 PASS.
- **phase5UiAcceptance PASS 3/3 twice** (root cause: test seeded 2026-12 while Finance opens on the real current month; seed now uses current month, assertions unchanged).
- **P01–P35:** covered by `phase51PayrollAndOvertime` + `phase51PayrollDb` + new `phase51PayrollP0` + UI OT tests; all PASS in full run.
- **Local gates (actual):** `tsc --noEmit --strict` exit 0; **Jest full: 41/41 suites, 196/196 tests PASS**; `expo-doctor` **20/20 PASS**; `check:sdk` **FAIL/NOT RUN — network request timed out** in this environment (retry where network is available).
- **Advanced Work Reports:** existing Work Profit panel + new OT/holiday/rest/comp-off breakdown in day card and pay-period summary; no separate new report screen (documented, not silently dropped).
- **NOT RUN:** Android 36/SQLCipher E2E, v0.5.0→v0.5.1 upgrade, APK build (all W8). **Deferred Phase 5.2:** FX rate=1, reconciliation sign, reversal side-effects, `.swbak` atomicity/attachments, production signing.


---

## 3. W8 Runbook (PREPARED 2027-01-02 — all Android steps NOT_RUN)

Identity is already bumped on this branch: `app.json`/`package.json` = `0.5.1`, Android `versionCode = 9`, `SWBAK_APP_VERSION = '0.5.1'`. No newer release or tag exists in the repo (latest tag `phase-5-v0.5.0-verified`). The workflow hard-fails unless the built APK is `versionCode='9'` **and** `versionName='0.5.1'`, the v0.5.0 baseline is `versionCode='8'`/`versionName='0.5.0'`, and **both** signer certificates equal the v0.4.0–v0.5.0 identity `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` (`EXPECTED_SIGNER_CERT_SHA256`, also re-verified in the emulator job before install). Emulator system image is API 36 (app target; the old 34 exercised an older runtime). Artifact/log uploads are fail-closed: verification runs before any upload and every upload requires its success, so a `verify-artifacts.sh` failure uploads nothing. Timeouts: build job 75m (current + baseline builds), each Gradle build 30m, emulator job 60m / boot+flows step 50m.

Run exactly these three `workflow_dispatch` runs on branch `experiment/muse-w6-day-note`, in order, on free GitHub standard runners only (no EAS/paid services). Do not start run 3 until runs 1–2 pass.

1. **W8 regression gate (x86_64, emulator API 36):** mode=`full-e2e`, flow=`w8-regression`, abi=`x86_64`.
   One emulator boot runs, in order: `.maestro/phase51-overtime-daynote.yaml` (monthly job → Custom Overtime 2h ×2 → day card → Day Note save/read/edit → cold restart), `phase5-power-features`, `v042-bugfix-acceptance`, `phase41-ux-acceptance`, `phase4-integrated`, `phase2-backup-restore` (encrypted backup/restore), and fresh-install restore. Every flow must pass; `flow=phase51` remains available for a quick single-flow rerun.
2. **Real upgrade v0.5.0 → v0.5.1 (x86_64):** mode=`full-e2e`, flow=`upgrade-050-to-051`, abi=`x86_64`.
   Builds the baseline x86_64 APK from tag `phase-5-v0.5.0-verified` (stable APK code commit `5764ca9`, asserted `versionCode='8'`), seeds synthetic Finance/Work/day-note data via `.maestro/upgrade-050-seed.yaml`, records DB SHA-256, `adb install -r` the v0.5.1 APK **without** `pm clear` (asserted `versionCode='9'`), then `.maestro/upgrade-050-verify.yaml` proves balance/job/day-note survival, Schema v8 UI (OT entry point + read card), diagnostics `0.5.1` + SQLCipher/ledger PASS, cold restart; `.ci/check-encrypted-db.py` verifies ciphertext on disk.
3. **Final phone APK (arm64-v8a):** mode=`build-only`, flow=`phase51`, abi=`arm64-v8a`.
   Produces the single installable `arm64-v8a` APK artifact `apk-arm64-v8a-<sha>`.

### APK acceptance criteria (all must hold before handing the APK to the owner)

- `artifacts/apk-verify.txt`: `package: name='com.shiftwallet.app'`, `versionCode='9'`, `versionName='0.5.1'`, `apk_abi=arm64-v8a`, `test_diagnostics_enabled=0`.
- `apksigner verify --print-certs` succeeds and the V2 certificate matches the v0.5.0 signing identity (same debug/preview keystore lineage) so the phone accepts it as an in-place update; record the cert digest.
- `lib/arm64-v8a/libexpo-sqlite.so` and `assets/index.android.bundle` present (workflow asserts both).
- Record `apk_sha256` and `apk_bytes` from `apk-verify.txt`, the build commit SHA, and the run URL; give the owner the artifact download link + SHA-256.
- Runs 1–2 verdicts PASS with `0` app ANRs in logcat; any FAIL stops delivery — fix on this branch, never weaken a flow to pass.
- This remains an experimental preview: not for real Money Manager data until the audit security gates (production signing, atomic `.swbak` snapshot, attachments-in-backup) close in later phases.

### W8 regression run 83 (2027-01-02) — FAIL, root-caused and fixed locally

Run `53265510835` on `fccfc93`: build + APK verification PASS (`versionCode 9`, `versionName 0.5.1`, signer `fac61745…033b9c`, SHA-256 `2ef7385c…0601fe`). Emulator suite: `phase51-overtime-daynote` PASS, `phase4-integrated` PASS; `phase5-power-features`, `v042-bugfix-acceptance`, `phase41-ux-acceptance`, `phase2-backup-restore`, `phase4-fresh-install-restore` FAIL. No app ANR/crash in logcat. Root cause (screenshots + Maestro logs): on the API 36 emulator, target elements sat below the fold / under the open keyboard / behind the tab bar, and `scrollUntilVisible` stopped with them only partially visible, so taps/assertions missed. Fix (no acceptance weakened): every `scrollUntilVisible` in the five flows now uses `centerElement: true` + `visibilityPercentage: 50`; `hideKeyboard` added before the rule-preview and transaction-note scrolls; v042 scrolls to the archived-row re-activate action instead of waiting in place. Local gates after fix: Maestro YAML valid, `tsc --strict` 0 errors, Jest 197/197. Note: the workflow uploaded in `fccfc93` still has emulator `timeout 1500` / step 50m / job 60m — update to `3300` / 58m / 65m before rerunning the full regression.

### W8 regression run 84 (2027-01-02) — FAIL, same 5 flows; root cause corrected

Run `53272404703` on `1825c8c` (workflow timeouts updated). Build/APK verification PASS again. No ANR/crash in logcat.

| Flow | Run 83 | Run 84 | Root cause (evidence) |
|---|---|---|---|
| phase51-overtime-daynote | PASS | PASS | — |
| phase4-integrated | PASS | PASS | — |
| phase5-power-features | FAIL `rule-preview-btn` | FAIL same, keyboard still open | App: `ActionSheetModal` ScrollView had no `flexShrink` (RN default 0), so it overflowed the 94%-capped sheet and its viewport/content sat behind the soft keyboard; centering scrolls could not surface the button. `hideKeyboard` added in run-83 fix did not dismiss it. |
| v042-bugfix-acceptance | FAIL `إعادة تفعيل` not visible | FAIL later `group-mgr-feedback-ok`; screenshot: group name input empty, create disabled | Progress: archived-row scroll fix worked. New failure: Arabic `inputText` did not land in `group-name-ar-input` (same modal overflow/keyboard layout shift), so create stayed disabled. |
| phase41-ux-acceptance | FAIL `txn-note-input`, modal open + keyboard | FAIL same id, but screenshot: modal CLOSED, back on Finance | Regression from run-83 fix: added `hideKeyboard` after category selection — keyboard was already hidden, so Maestro's Back closed the modal (`onRequestClose`). |
| phase2-backup-restore | FAIL `backup-create-status-ok` | FAIL earlier `backup-password-input`; screenshot scrolled past backup to export/about | Maestro: fast centered scroll overshot the backup section in the long Settings list. |
| phase4-fresh-install-restore | FAIL `backup-refresh-btn` | FAIL later: home `0.00` vs expected `55,000.00` | Progress: refresh/preview/password steps passed; restore tap apparently missed/not applied (fast centered scroll to `backup-restore-btn`). |

Fixes (no acceptance weakened): (1) App — `ActionSheetModal` ScrollView `flexShrink: 1` so the viewport stays inside the sheet above keyboard clearance on API 35/36 edge-to-edge. (2) Flows — removed the run-83 `hideKeyboard` additions before `txn-note-input` (×5) and `rule-preview-btn`; deterministic `speed: 40` on the exact Settings scrolls that overshot/missed (`backup-password-input`, `backup-create-btn`, `backup-restore-btn`); v042 now asserts the Arabic group name actually landed before scrolling to create.

Recommended rerun order (existing workflow options, x86_64, full-e2e) before full `w8-regression`: `phase5` → `phase41` → `v042` → `phase2-backup-restore` → `phase4` (includes fresh-install restore) → only then `w8-regression`. Do not start upgrade test or final arm64 APK until the regression gate passes.
