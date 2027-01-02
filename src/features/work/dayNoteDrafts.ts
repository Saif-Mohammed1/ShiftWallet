/**
 * Day Note draft state (Phase 5.1 W6 / B-037).
 *
 * Drafts live only in memory, keyed by book + job + local date, so an
 * unsaved note survives switching days (or jobs/books) and can never leak
 * into another day, job, or book. Nothing here touches the database: the
 * saved note still comes from WorkCoreService via the calendar cell.
 */

export type DayNoteDrafts = Readonly<Record<string, string>>;
export type DayNoteEditingKeys = Readonly<Record<string, true>>;

export function dayNoteKey(bookId: string, jobId: string, localDate: string): string {
  return `${bookId}|${jobId}|${localDate}`;
}

export function withDayNoteDraft(
  drafts: DayNoteDrafts,
  key: string,
  value: string,
): DayNoteDrafts {
  if (drafts[key] === value) return drafts;
  return { ...drafts, [key]: value };
}

export function withoutDayNoteDraft(drafts: DayNoteDrafts, key: string): DayNoteDrafts {
  if (!(key in drafts)) return drafts;
  const next = { ...drafts };
  delete next[key];
  return next;
}

export function withDayNoteEditing(
  editing: DayNoteEditingKeys,
  key: string,
): DayNoteEditingKeys {
  if (editing[key]) return editing;
  return { ...editing, [key]: true };
}

export function withoutDayNoteEditing(
  editing: DayNoteEditingKeys,
  key: string,
): DayNoteEditingKeys {
  if (!(key in editing)) return editing;
  const next = { ...editing };
  delete next[key];
  return next;
}

export interface DayNoteView {
  /** Text shown in the editor: the draft when one exists, else the saved note. */
  readonly value: string;
  readonly hasSavedNote: boolean;
  /** A draft exists and differs from the saved note. */
  readonly isDirty: boolean;
  /**
   * Editor is shown when there is no saved note yet, when the user opened
   * Edit for this exact key, or when an unsaved draft is waiting here.
   * Otherwise the saved note renders as a read card.
   */
  readonly showEditor: boolean;
}

export function resolveDayNoteView(params: {
  readonly drafts: DayNoteDrafts;
  readonly editing: DayNoteEditingKeys;
  readonly key: string;
  readonly savedNote: string | null | undefined;
}): DayNoteView {
  const saved = params.savedNote ?? '';
  const hasSavedNote = saved.trim().length > 0;
  const draft = params.drafts[params.key];
  const isDirty = draft !== undefined && draft !== saved;
  return {
    value: draft ?? saved,
    hasSavedNote,
    isDirty,
    showEditor: !hasSavedNote || isDirty || params.editing[params.key] === true,
  };
}
