import { Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';
import { getTodayLocalDate } from '../../src/i18n/formatDate';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

async function flushAsync(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function pressControl(root: renderer.ReactTestInstance, testID: string): Promise<void> {
  const matches = root.findAll((n) => n.props.testID === testID);
  const target =
    matches.find((n) => typeof n.props.onPress === 'function') ??
    matches[0]?.findAll((n) => typeof n.props.onPress === 'function')[0];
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

describe('W6 Custom Overtime UI + overlap guard (B-034)', () => {
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let bookId: string;
  let jobId: string;

  beforeEach(async () => {
    driver = new BetterSqlite3Driver({ path: ':memory:' });
    const clock = new FixedClock('2027-01-02T10:00:00.000Z');
    const ids = new SequentialIdGenerator('ot');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'ui-w6-ot');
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
        monthlyOvertimeEnabled: true,
      },
    });
    jobId = job.id;
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
  });

  async function renderWork() {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <WorkScreenRoute
          ledger={ledger}
          workCore={workCore}
          payroll={payroll}
          bookId={bookId}
          locale="ar"
        />,
      );
    });
    await flushAsync();
    return tree;
  }

  it('adds custom-multiplier OT by duration, shows badge + entry, edits, resets, deletes', async () => {
    const today = getTodayLocalDate();
    const tree = await renderWork();

    await pressControl(tree.root, 'work-ot-add-btn');
    await setInput(tree.root, 'work-ot-hours-input', '2');
    await setInput(tree.root, 'work-ot-minutes-input', '30');
    await pressControl(tree.root, 'work-ot-rate-multiplier');
    await setInput(tree.root, 'work-ot-multiplier-input', '1.75');
    await pressControl(tree.root, 'work-ot-save-btn');

    const entries = await workCore.listOvertimeEntriesInRange({
      bookId,
      jobId,
      startDate: today,
      endDate: today,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      durationMin: 150,
      rateMode: 'MULTIPLIER',
      multiplierBps: 17_500,
      isOverride: true,
    });
    expect(collectText(tree.root)).toContain('OT×1.75');
    expect(collectText(tree.root)).toContain('2.50h');

    // Edit to a fixed task amount.
    await pressControl(tree.root, `work-ot-edit-btn-${entries[0]!.id}`);
    await pressControl(tree.root, 'work-ot-rate-fixed-task');
    await setInput(tree.root, 'work-ot-fixed-amount-input', '250');
    await pressControl(tree.root, 'work-ot-save-btn');
    const edited = await workCore.getOvertimeEntryOrThrow(entries[0]!.id);
    expect(edited).toMatchObject({ rateMode: 'FIXED_TASK', fixedAmountMinor: 25_000 });

    // Reset to job default, then delete.
    await pressControl(tree.root, `work-ot-reset-btn-${entries[0]!.id}`);
    const reset = await workCore.getOvertimeEntryOrThrow(entries[0]!.id);
    expect(reset.isOverride).toBe(false);
    expect(reset.rateMode).toBeNull();

    await pressControl(tree.root, `work-ot-delete-btn-${entries[0]!.id}`);
    expect(
      await workCore.listOvertimeEntriesInRange({
        bookId,
        jobId,
        startDate: today,
        endDate: today,
      }),
    ).toHaveLength(0);

    act(() => tree.unmount());
  });

  it('adds OT by start/end time and rejects invalid multiplier', async () => {
    const today = getTodayLocalDate();
    const tree = await renderWork();

    await pressControl(tree.root, 'work-ot-add-btn');
    await pressControl(tree.root, 'work-ot-mode-time');
    await setInput(tree.root, 'work-ot-start-input', '17:00');
    await setInput(tree.root, 'work-ot-end-input', '19:30');
    await pressControl(tree.root, 'work-ot-rate-multiplier');
    await setInput(tree.root, 'work-ot-multiplier-input', '0');
    await pressControl(tree.root, 'work-ot-save-btn');
    expect(collectText(tree.root)).toContain('معاملًا صالحًا');
    expect(
      await workCore.listOvertimeEntriesInRange({
        bookId,
        jobId,
        startDate: today,
        endDate: today,
      }),
    ).toHaveLength(0);

    await setInput(tree.root, 'work-ot-multiplier-input', '2');
    await pressControl(tree.root, 'work-ot-save-btn');
    const entries = await workCore.listOvertimeEntriesInRange({
      bookId,
      jobId,
      startDate: today,
      endDate: today,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      startMinuteOfDay: 17 * 60,
      endMinuteOfDay: 19 * 60 + 30,
      durationMin: 150,
      multiplierBps: 20_000,
    });

    act(() => tree.unmount());
  });

  it('overlapping shift requires explicit acknowledgement (B-034)', async () => {
    const today = getTodayLocalDate();
    await workCore.createShift({
      bookId,
      jobId,
      localDate: today,
      startLocalMin: 9 * 60,
      endLocalMin: 17 * 60,
      plannedUnpaidBreakMin: 60,
      plannedPaidBreakMin: 0,
    });
    const tree = await renderWork();

    // Default custom shift inputs are 15:00-07:00, overlapping 09:00-17:00.
    await pressControl(tree.root, 'work-add-shift-btn');
    expect(collectText(tree.root)).toContain('تتداخل مع وردية موجودة');
    let shifts = await workCore.listShiftsInRange({
      bookId,
      jobId,
      startDate: today,
      endDate: today,
    });
    expect(shifts).toHaveLength(1);

    await pressControl(tree.root, 'work-overlap-cancel-btn');
    shifts = await workCore.listShiftsInRange({
      bookId,
      jobId,
      startDate: today,
      endDate: today,
    });
    expect(shifts).toHaveLength(1);

    await pressControl(tree.root, 'work-add-shift-btn');
    await pressControl(tree.root, 'work-overlap-confirm-btn');
    shifts = await workCore.listShiftsInRange({
      bookId,
      jobId,
      startDate: today,
      endDate: today,
    });
    expect(shifts).toHaveLength(2);
    expect(shifts.some((sh) => sh.overlapAcknowledged)).toBe(true);

    act(() => tree.unmount());
  });

  it('classifies a shift day as holiday from the day card', async () => {
    const today = getTodayLocalDate();
    const shift = await workCore.createShift({
      bookId,
      jobId,
      localDate: today,
      startLocalMin: 9 * 60,
      endLocalMin: 17 * 60,
      plannedUnpaidBreakMin: 60,
      plannedPaidBreakMin: 0,
    });
    const tree = await renderWork();

    await pressControl(tree.root, `work-shift-class-holiday-${shift.id}`);
    const updated = await workCore.getShiftOrThrow(shift.id);
    expect(updated.dayClassification).toBe('HOLIDAY');
    expect(updated.isHoliday).toBe(true);
    expect(collectText(tree.root)).toContain('رسمية');

    act(() => tree.unmount());
  });
});
