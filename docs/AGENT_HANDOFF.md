# ShiftWallet — Agent Handoff Document (`AGENT_HANDOFF.md`)

**Last Updated:** 2026-12-30  
**Active Phase:** **Phase 5.1** — Export Quality, Advanced Payroll, Custom Overtime, Work Calendar & Data Integrity (`v0.5.0` → `v0.5.1`, `versionCode: 8 → 9`, `schema v7 → v8`)  
**Branch:** `main`  
**Baseline Tag:** `phase-5-v0.5.0-verified` (`baa9d2d` docs commit; `5764ca92f6aa49fdadfb021bb0dfa3f8edf846c4` `v0.5.0` APK code commit)  
**Latest Saved Checkpoint Commit:** `baa9d2d` (this commit adds initial Phase 5.1 tracking docs)

---

## 1. Current State Summary

### Completed & Verified (Baseline `v0.5.0`)
- Phases 0–5 verified locally (`34/34` Jest suites, `160/160` tests, `T54` benchmark) and across 5 Android 36 + SQLCipher E2E suites (`phase5` `52625991665`, `upgrade-041-to-042` `52628597775`, `v042` `52634761778`, `phase4` `52640989005`, `phase41` `52644712065`) + clean `v0.5.0` `arm64-v8a` APK (`52646296391`, Artifact `18196809210`, SHA-256 `5539a384...60cfc16`, V2 cert `fac61745...033b9c`, archived locally at `/home/antigravity/shiftwallet-private-archive/apks/v0.5.0-arm64/ShiftWallet-v0.5.0-arm64.apk`).

### Completed in Phase 5.1 So Far
- **W1 (Audit & Planning):**
  - Independently inspected all 5 real `v0.5.0` exported files uploaded by the owner (NEVER copied to git or CI artifacts).
  - Audited `richExportService.ts`, `payrollEngine.ts`, `workCoreService.ts`, `payrollService.ts`, `integratedReportsService.ts`, and `WorkScreenRoute.tsx`.
  - Installed VM verification tools (`poppler-utils`, `fonts-noto-core`, `openpyxl`, `pypdf`, `fonttools`) for independent PDF/Excel verification (dev/VM tools only — zero app runtime dependencies added).
  - Created `docs/PHASE_REPORTS/PHASE_5_1_PROGRESS.md`, `docs/AGENT_HANDOFF.md`, and updated `docs/PROGRESS.md`.

### Remaining Work (In Order)
1. **W2:** Arabic Unicode PDF engine (embedded subsetted `NotoSans` + `NotoSansArabic` OFL-1.1 Type0 CIDFontType2 + `/ToUnicode` CMap + Arabic contextual shaping + BiDi visual reordering + professional A4 layout, KPI cards, category bar charts, repeating headers, page numbers, historical balance as-of date).
2. **W3:** Numeric Excel `.xlsx` engine (`styles.xml` with valid default style & `numFmts` for EGP/USD/KWD/JPY, real numeric cells, Excel serial dates, AutoFilter, Freeze Panes, column widths, wrapText, RTL sheetView, Formula Injection guard, single-row `Transactions` + separate `Transaction Details`, complete fields & optional sheets).
3. **W4:** Unified Export Center modal accessible from Settings, Reports, and Work (XLSX/PDF/CSV/JSON/HTML/ICS, period presets + DatePicker, Book/Account/Group/Category/Job filters, selectable sections, AR/EN/Bilingual, privacy redaction, preview/SAF/Share, clean filenames).
4. **W5:** Schema v8 migration (`008_phase51_payroll_and_overtime.ts`) + Advanced Payroll Engine & Custom Overtime (`FIXED_MONTHLY` vs `ATTENDANCE_MONTHLY` / `HOURLY` / `DAILY`, independent OT divisor & absence divisor, custom decimal OT multiplier `×1..×4+`, fixed hourly OT rate, fixed task bonus, multi-entry per-shift/day OT with per-entry override & reset, holiday/rest-day work policies incl. comp-off & holiday OT stacking, `1/15/30` min rounding, effective-dated rule snapshots).
5. **W6:** Work Calendar (`OT`/`×2`/custom multiplier badges + legend + rich day breakdown), Day Note UX (`Keyboard.dismiss()`, read card with Edit/Cancel/Delete, draft preservation & date-switch guard), organized collapsible Job Settings, shift overlap/duplication guard (remove hardcoded `allowOverlap: true`), rotation idempotency, strict `job_id`/`book_id` payroll guards, and Advanced Work Reports.
6. **W7:** Full local test suite (`E01–E20`, `P01–P35`, `C01–C18`, `T54` 10k export perf, `v2→v8` upgrade, `.swbak` v1/v2 compatibility, `openpyxl` + `pypdf` + `pdftoppm` visual verification).
7. **W8:** Bump to `v0.5.1` (`versionCode: 9`), Android 36 + SQLCipher E2E (`phase51`, real `v0.5.0 → v0.5.1` in-place upgrade, `phase5`, `v042`, `phase4` + cross-Keystore restore, `phase41`), clean `arm64-v8a` APK (`test_diagnostics_enabled=0`), full docs update, tag `phase-5.1-v0.5.1-verified`, and final Arabic delivery report.

---

## 2. Root-Cause Findings from Audit (Sections 1, 2, 4, 7, 16, 18, 19)

1. **PDF Arabic Stripping (`B-031` — P0):** `src/services/phase5/richExportService.ts` used `/BaseFont /Helvetica` + `sanitizePdfAscii()` (`replace(/[^\x20-\x7E]/g, ' ')`), stripping all Arabic characters (`SALARY: كاشير` → `SALARY: `, `تحويل بين الحسابات` → empty).
2. **Excel String Numbers & Missing Default Style (`B-032` — P0):** `richExportService.ts` passed `formatMinorToMajorString(...)` strings to `buildMultiSheetXlsxBytes`, writing monetary amounts as `t="inlineStr"` instead of numeric `<v>` cells with `numFmtId`, and omitted `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` plus proper `<fills count="2">` (Excel requires both `none` and `gray125` built-in fills), causing `openpyxl` to warn *"Workbook contains no default style"*.
3. **Open Pay Periods Showing `0.00` in Excel Payroll Sheet (`B-033`):** `richExportService.ts` read raw `pay_periods.earned_gross_minor` / `earned_net_minor`, which remain `0` on `OPEN` periods until `finalizePayPeriod()` persists them; the Payroll sheet must compute live summaries via `PayrollService.calculatePayPeriodSummary()` (single source of truth!).
4. **Hardcoded `allowOverlap: true` Allowing Silent Duplicate Shifts (`B-034` — P0):** `WorkScreenRoute.tsx` lines 819 (`handleApplyTemplateToSelectedDay`) and 930 (`handleAddShift`) passed `allowOverlap: true` unconditionally, bypassing `workCore.createShift`'s overlap check and allowing 4 identical `720m` shifts on the same date (`2026-12-29`). Also `handleApplyFourOnFourOff` created a new `rotation_patterns` row on every tap instead of reusing/idempotently updating.
5. **Payroll-Job & Cross-Book Guards (`B-035`):** `WorkScreenRoute.tsx` did not immediately clear `selectedPeriodIdRef.current` upon switching jobs before async reload finished, and `PayrollService.recordPayReceipt` did not explicitly assert `job.bookId === params.bookId`, `period.bookId === params.bookId`, and `depositAccount.bookId === params.bookId`.
6. **Monthly Overtime Zeroed Out (`B-036` — P0):** `payrollEngine.ts` lines 432–435 forced `otPayMinor = 0` for `MONTHLY` jobs, and `WorkScreenRoute.tsx` hardcoded `overtimeRateBps: 15000`, `holidayPremiumBps: 0`, with no UI for custom OT multipliers, fixed OT rates, explicit OT entries, or holiday/rest-day work policies.
7. **Day Note Keyboard & Edit UX (`B-037`):** `handleSaveDayNote` never called `Keyboard.dismiss()`, and `work-day-note-card` always rendered the raw `TextInput` instead of switching to a clean read-only saved note card with Edit/Cancel/Delete actions.

---

## 3. Key Architecture & Design Decisions

- **Arabic Unicode PDF Engine:** Pure-TypeScript Type0 CIDFontType2 (`Identity-H`) PDF-1.4 generator embedding compact subsetted **Noto Sans** (Latin/Numbers/Symbols, ~15 KB zlib each for Regular/Bold) and **Noto Sans Arabic** (Arabic + Presentation Forms, ~25 KB zlib each for Regular/Bold) under **SIL Open Font License 1.1 (OFL-1.1)** (documented in `THIRD_PARTY_NOTICES.md`), with full Arabic contextual shaping, Lam-Alef ligatures, Unicode BiDi reordering, `/ToUnicode` CMap for searchable text extraction, and vector A4 layout (cards, bar charts, repeating headers, page numbers). Zero new runtime npm dependencies; identical deterministic output locally and on Android.
- **Excel `.xlsx` Engine:** Pure-TypeScript OpenXML builder with valid `<cellStyles>` + `<fills>` (none + gray125 + accent fills) + `<numFmts>` for EGP/USD/KWD (3 dec)/JPY (0 dec)/date/percent/hours, real numeric `<v>` cells, Excel 1900 serial dates, AutoFilter, Freeze Panes, dynamic column widths, `wrapText`, `rightToLeft="1"` for Arabic, and CSV/Excel Formula Injection sanitization (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'` on text cells only).
- **Schema v8 (`008_phase51_payroll_and_overtime.ts`):** Strictly additive migration preserving all v1–v7 rows, triggers, indexes, and legacy defaults (`overtimeRateBps` on existing jobs untouched; `2×` suggested only for new jobs). Adds:
  - `shift_overtime_entries` table (multiple non-overlapping explicit OT entries per shift/day with duration or start/end time, break min, `pricing_mode`: `INHERIT` | `MULTIPLIER` | `FIXED_HOURLY` | `FIXED_AMOUNT`, `multiplier_bps`, `fixed_rate_minor`, `fixed_amount_minor`, `rule_source_json`, `note`).
  - Additive columns on `shifts`: `day_kind` (`REGULAR` | `REST_DAY` | `PUBLIC_HOLIDAY` | `ANNUAL_LEAVE` | `SICK_LEAVE`), `holiday_policy_override_json` (optional per-day override), `original_duration_min` (preserves pre-rounding duration).
  - Additive columns on `pay_rate_versions`: `attendance_mode` (`FIXED_MONTHLY` | `ATTENDANCE_MONTHLY` for monthly jobs; legacy preserved cleanly), `ot_divisor_mode` (`FIXED_30` | `CALENDAR_MONTH_DAYS` | `REQUIRED_WORK_DAYS` | `MONTHLY_STANDARD_HOURS` | `CUSTOM_HOURLY_RATE` | `EXPECTED_WORK_DAYS`), `ot_custom_base_hourly_minor`, `ot_monthly_standard_min`, `absence_custom_day_minor`, `holiday_work_policy_json`, `rounding_direction` (`NEAREST` | `UP` | `DOWN`).
  - `comp_leave_ledger` (or `leave_types` `COMPENSATORY` balance accrual entries) so compensatory leave granted from holiday work stays cleanly separated from annual and monthly rest quotas.

---

## 4. Active CI Runs / Artifacts / Blockers
- **Active CI Runs:** None yet for Phase 5.1.
- **Blockers:** None.
- **Signing & Security:** Keep compatible debug signing key (`fac61745...033b9c`) for `v0.5.1` so it upgrades `v0.5.0` directly on the owner's phone; document private release-keystore transition plan before real financial data. Never commit/upload owner's real exports.

---

## 5. Exact First Step for Next Agent (if resumed mid-phase)
- Begin **W2**: Generate the compact subsetted `NotoSans` + `NotoSansArabic` font blobs + metrics in `src/services/phase5/pdf/notoFonts.ts` (with OFL-1.1 notice in `THIRD_PARTY_NOTICES.md`), build `arabicShaper.ts`, `bidi.ts`, `unicodePdfWriter.ts`, and `statementPdfRenderer.ts`, and verify generated Arabic/English/Bilingual A4 PDFs with `pypdf`, `pdftotext`, and `pdftoppm` visual PNG inspection.
