import { Keyboard, Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import {
  dayNoteKey,
  resolveDayNoteView,
  withDayNoteDraft,
  withoutDayNoteDraft,
} from '../../src/features/work/dayNoteDrafts';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';
import { getTodayLocalDate } from '../../src/i18n/formatDate';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

async function flushAsync(turns = 10): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function findPressable(root: renderer.ReactTestInstance, testID: string) {
  const matches = root.findAll((n) => n.props.testID === testID);
  return (
    matches.find((n) => typeof n.props.onPress === 'function') ??
    matches[0]?.find((n) => typeof n.props.onPress === 'function')
  );
}

async function pressControl(root: renderer.ReactTestInstance, testID: string): Promise<void> {
  const target = findPressable(root, testID);
  if (!target) throw new Error(`No pressable control found for testID="${testID}"`);
  await act(async () => {
    await target.props.onPress();
  });
  await flushAsync();
}

async function setInput(
  root: renderer.ReactTestInstance,
  testID: string,
  value: string,
): Promise<void> {
  const matches = root.findAll((n) => n.props.testID === testID);
  const input =
    matches.find((n) => typeof n.props.onChangeText === 'function') ??
    matches[0]?.findByType(TextInput);
  if (!input) throw new Error(`No TextInput found for testID="${testID}"`);
  await act(async () => {
    input.props.onChangeText(value);
  });
  await flushAsync(2);
}

function inputValue(root: renderer.ReactTestInstance, testID: string): string | undefined {
  const matches = root.findAll((n) => n.props.testID === testID);
  const input = matches.find((n) => typeof n.props.onChangeText === 'function');
  return input?.props.value as string | undefined;
}

function collectText(root: renderer.ReactTestInstance): string {
  return root
    .findAllByType(Text)
    .map((t) =>
      Array.isArray(t.props.children)
        ? t.props.children.join('')
        : String(t.props.children ?? ''),
    )
    .join(' ');
}

describe('Day Note draft state (pure)', () => {
  it('keys drafts by book, job and date so nothing leaks across scopes', () => {
    const k1 = dayNoteKey('book-a', 'job-1', '2027-01-02');
    const k2 = dayNoteKey('book-a', 'job-1', '2027-01-03');
    const k3 = dayNoteKey('book-b', 'job-1', '2027-01-02');
    const k4 = dayNoteKey('book-a', 'job-2', '2027-01-02');
    expect(new Set([k1, k2, k3, k4]).size).toBe(4);

    const drafts = withDayNoteDraft({}, k1, 'مسودة');
    expect(
      resolveDayNoteView({ drafts, editing: {}, key: k1, savedNote: null }),
    ).toMatchObject({ value: 'مسودة', isDirty: true, showEditor: true });
    expect(
      resolveDayNoteView({ drafts, editing: {}, key: k2, savedNote: 'saved' }),
    ).toMatchObject({ value: 'saved', isDirty: false, showEditor: false });
    expect(withoutDayNoteDraft(drafts, k1)).toEqual({});
  });

  it('shows read card for a saved note until Edit, and editor when no note exists', () => {
    const key = dayNoteKey('b', 'j', '2027-01-02');
    expect(
      resolveDayNoteView({ drafts: {}, editing: {}, key, savedNote: 'hello' }).showEditor,
    ).toBe(false);
    expect(
      resolveDayNoteView({ drafts: {}, editing: { [key]: true }, key, savedNote: 'hello' })
        .showEditor,
    ).toBe(true);
    expect(
      resolveDayNoteView({ drafts: {}, editing: {}, key, savedNote: null }).showEditor,
    ).toBe(true);
    // A draft equal to the saved note is not dirty.
    expect(
      resolveDayNoteView({ drafts: { [key]: 'hello' }, editing: {}, key, savedNote: 'hello' })
        .isDirty,
    ).toBe(false);
  });
});

describe('Day Note UX (Phase 5.1 W6 / B-037)', () => {
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let bookId: string;
  let jobId: string;

  beforeEach(async () => {
    driver = new BetterSqlite3Driver({ path: ':memory:' });
    const clock = new FixedClock('2027-01-02T10:00:00.000Z');
    const ids = new SequentialIdGenerator('dn');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'ui-day-note');
    ledger = new LedgerService(driver, clock, ids);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const book = await ledger.bootstrapBook();
    bookId = book.id;
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Clinic Shift',
      titleAr: 'وردية العيادة',
      employerName: 'Cairo Clinic',
      initialRate: {
        effectiveFrom: '2026-01-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 0,
        monthlySalaryMinor: 600_000,
        monthlyRestDaysQuota: 4,
        dailyStandardMin: 480,
      },
    });
    jobId = job.id;
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
    jest.restoreAllMocks();
  });

  async function renderWork(locale: 'ar' | 'en' = 'ar') {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <WorkScreenRoute
          ledger={ledger}
          workCore={workCore}
          payroll={payroll}
          bookId={bookId}
          locale={locale}
        />,
      );
    });
    await flushAsync();
    return tree;
  }

  it('save dismisses keyboard and shows read card; edit/cancel keeps saved; edit/save updates', async () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    const today = getTodayLocalDate();
    const tree = await renderWork('ar');

    await setInput(tree.root, 'work-day-note-input', 'تسليم الوردية للزميل');
    await pressControl(tree.root, 'work-day-note-save-btn');

    expect(dismissSpy).toHaveBeenCalled();
    expect(tree.root.findAll((n) => n.props.testID === 'work-day-note-read-card').length).toBeGreaterThan(0);
    expect(collectText(tree.root)).toContain('تسليم الوردية للزميل');
    expect(inputValue(tree.root, 'work-day-note-input')).toBeUndefined();
    const [yr, mo] = today.split('-').map(Number);
    let cells = await workCore.getMonthlyCalendar({ bookId, year: yr!, month: mo!, jobId });
    expect(cells.find((c) => c.localDate === today)?.dayNote).toBe('تسليم الوردية للزميل');

    // Edit then cancel: saved note is untouched and read card returns.
    await pressControl(tree.root, 'work-day-note-edit-btn');
    await setInput(tree.root, 'work-day-note-input', 'تعديل لن يُحفظ');
    await pressControl(tree.root, 'work-day-note-cancel-btn');
    expect(collectText(tree.root)).toContain('تسليم الوردية للزميل');
    expect(collectText(tree.root)).not.toContain('تعديل لن يُحفظ');

    // Edit then save: read card shows the new text.
    await pressControl(tree.root, 'work-day-note-edit-btn');
    await setInput(tree.root, 'work-day-note-input', 'ملاحظة محدثة');
    await pressControl(tree.root, 'work-day-note-save-btn');
    expect(collectText(tree.root)).toContain('ملاحظة محدثة');
    cells = await workCore.getMonthlyCalendar({ bookId, year: yr!, month: mo!, jobId });
    expect(cells.find((c) => c.localDate === today)?.dayNote).toBe('ملاحظة محدثة');

    act(() => tree.unmount());
  });

  it('delete requires inline confirmation; cancelling it keeps the note', async () => {
    const today = getTodayLocalDate();
    await workCore.upsertWorkDayNote({ bookId, jobId, localDate: today, note: 'Keep me' });
    const tree = await renderWork('en');

    expect(collectText(tree.root)).toContain('Keep me');
    await pressControl(tree.root, 'work-day-note-clear-btn');
    expect(collectText(tree.root)).toContain('Delete this day note permanently?');
    await pressControl(tree.root, 'work-day-note-delete-cancel-btn');
    expect(collectText(tree.root)).toContain('Keep me');

    await pressControl(tree.root, 'work-day-note-clear-btn');
    await pressControl(tree.root, 'work-day-note-delete-confirm-btn');
    expect(collectText(tree.root)).not.toContain('Keep me');
    const [yr, mo] = today.split('-').map(Number);
    const cells = await workCore.getMonthlyCalendar({ bookId, year: yr!, month: mo!, jobId });
    expect(cells.find((c) => c.localDate === today)?.dayNote).toBeNull();

    act(() => tree.unmount());
  });

  it('unsaved draft survives switching days and never leaks into another day', async () => {
    const today = getTodayLocalDate();
    const [yrStr, moStr, dayStr] = today.split('-');
    const otherDay = `${yrStr}-${moStr}-${dayStr === '01' ? '02' : '01'}`;
    const tree = await renderWork('ar');

    await setInput(tree.root, 'work-day-note-input', 'مسودة اليوم');
    await pressControl(tree.root, `work-cal-day-${otherDay}`);
    expect(inputValue(tree.root, 'work-day-note-input')).toBe('');
    expect(collectText(tree.root)).not.toContain('مسودة اليوم');

    await pressControl(tree.root, `work-cal-day-${today}`);
    expect(inputValue(tree.root, 'work-day-note-input')).toBe('مسودة اليوم');
    expect(collectText(tree.root)).toContain('مسودة غير محفوظة');

    act(() => tree.unmount());
  });
});
