# Experiment — Muse W6 Day Note UX (Phase 5.1 / B-037)

- **Branch:** `experiment/muse-w6-day-note` (isolated; no direct `main` edits, no merge without owner approval)
- **Base commit:** `e95912d` (Phase 5.1 W5, `LOCAL_PASS`; W6 was `TODO` in `PHASE_5_1_PROGRESS.md`)
- **Scope:** Day Note UX slice of W6 only. No Phase 6, no payroll-engine changes, no security/signing changes, no DB schema changes, no real financial data, no manually triggered GitHub Actions.

## Checkpoints

| # | Commit | Content |
|---|---|---|
| 1 | `64e8042` | `feat(phase5.1): W6 Day Note read card, edit/cancel/delete-confirm, per-day draft guard (B-037)` |
| 2 | `8a498eb` | `test(phase5.1): W6 Day Note UX coverage (read/edit/cancel/delete-confirm/draft guard)` |
| 3 | (this file) | Progress/handoff log with actual test results |

## What was implemented

- Saved day note renders as a **read card** (`work-day-note-read-card`) with **Edit** and **Clear** actions instead of an always-expanded `TextInput`.
- **Save** calls `Keyboard.dismiss()`, clears only that scope's draft, and returns to the read card.
- **Edit / Cancel:** Cancel is the explicit draft-discard path and restores the saved note untouched.
- **Delete** requires an inline confirmation (`work-day-note-delete-confirm`) with Confirm/Cancel; no native `Alert` (the codebase has no `Alert.alert` usage and inline confirm is testable headlessly).
- **Draft preservation:** unsaved drafts live in memory keyed by `bookId|jobId|localDate` (`src/features/work/dayNoteDrafts.ts`), so switching days/jobs/books neither loses a draft nor leaks it into another scope. An unsaved-draft hint is shown on return.
- **Cross-scope guard:** the saved note is only read from calendar cells whose loaded scope (`bookId|jobId`) matches the current selection, so a previous job's note cannot flash during a switch. Save/delete capture scope + date up front, so switching mid-flight cannot clear another scope's draft.
- Arabic/English strings and RTL/LTR (`rowDir`/`align`) follow the existing screen patterns. Legacy testIDs (`work-day-note-input`, `-save-btn`, `-clear-btn`) are preserved, so `.maestro/phase5-power-features.yaml` still finds the clear action after save.
- No database changes: persistence still goes through `WorkCoreService.upsertWorkDayNote/deleteWorkDayNote`.

## Files changed

- `src/features/work/WorkScreenRoute.tsx` — Day Note state/handlers/JSX + two styles.
- `src/features/work/dayNoteDrafts.ts` — new pure draft-state helpers.
- `tests/ui/dayNoteUx.test.tsx` — new: 2 pure-state tests + 3 UI tests (save/keyboard/read-card, edit/cancel, edit/save, delete-confirm cancel/confirm, draft survives day switch without leaking).
- `docs/EXPERIMENT_MUSE_W6_DAY_NOTE.md` — this log.

## Verification (actually run, 2027-01-02, local VM)

- `npx tsc --noEmit --strict` — **exit 0** (0 errors).
- `npx jest tests/ui/dayNoteUx.test.tsx --runInBand` — **5/5 passed**.
- `npx jest --runInBand` (full suite) — **37/38 suites, 176/177 tests passed**.
  - The one failure (`phase5UiAcceptance` Finance rules/bulk/attachments, `finance-txn-row-txn_ui5_000009` not found) is **pre-existing on base `e95912d`**: the same suite run against a clean `e95912d` worktree failed 2/3 tests before any of these changes. It is unrelated to Day Note and was not fixed here (out of scope).
- Android/Maestro E2E was **not** run (`NOT_RUN`); no GitHub Actions were triggered manually. Pushing this branch may trigger the repo's own CI workflows — that is repository automation, not a manual dispatch.

## Remaining / not in this experiment

- Rest of W6 (calendar OT badges/legend, `allowOverlap` guard B-034, rotation idempotency, `selectedPeriodIdRef` UI guard, `OvertimeEntryModal`, collapsible Job Settings, Advanced Work Reports) — untouched.
- Drafts are in-memory only; killing the app loses an unsaved draft (same as other form state in the app). Persisting drafts would need a product decision.
- Physical-device keyboard/RTL verification remains `NOT_RUN` (R14).
