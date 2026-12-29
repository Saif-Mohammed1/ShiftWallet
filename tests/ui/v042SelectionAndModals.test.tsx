import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import renderer, { act, type ReactTestInstance } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { CategoryTagManagerModal } from '../../src/features/finance/CategoryTagManagerModal';
import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { TransactionFormModal } from '../../src/features/finance/TransactionFormModal';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';
import { ActionSheetModal } from '../../src/ui/components/ActionSheetModal';
import { DatePickerField } from '../../src/ui/components/DatePickerField';

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

async function pressControl(root: ReactTestInstance, testID: string): Promise<void> {
  const matches = root.findAll((node) => node.props?.testID === testID);
  const direct = matches.find((n) => typeof n.props?.onPress === 'function');
  const pressable =
    direct ??
    matches
      .map((n) => n.findAll((c) => typeof c.props?.onPress === 'function')[0])
      .find(Boolean);
  if (!pressable) {
    throw new Error(`No pressable control found for testID="${testID}"`);
  }
  await act(async () => {
    await pressable.props.onPress();
  });
  await flushAsync();
}

async function setInput(root: ReactTestInstance, testID: string, value: string): Promise<void> {
  const input = root.find((node) => node.type === TextInput && node.props.testID === testID);
  await act(async () => {
    input.props.onChangeText(value);
  });
}

function readText(root: ReactTestInstance, testID: string): string {
  const node = root.findByProps({ testID });
  return node
    .findAllByType(Text)
    .map((t) => (Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? '')))
    .join(' ');
}

describe('v0.4.2 UI & Selection Stability Acceptance Tests (R01, R02, R03, R06, R09)', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let peopleDebt: PeopleDebtService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let bookId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-v042-ui-'));
    const clock = new FixedClock('2026-12-20T10:00:00.000Z');
    const ids = new SequentialIdGenerator('ui42');
    driver = new BetterSqlite3Driver({ path: join(dir, 'ui42.db') });
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'v042-ui');
    ledger = new LedgerService(driver, clock, ids);
    peopleDebt = new PeopleDebtService(driver, ledger, clock, ids);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const book = await ledger.bootstrapBook();
    bookId = book.id;
    await ledger.applyMoneyManagerSeedPack(bookId);
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Main Cash',
      nameAr: 'نقدي رئيسي',
    });
    await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 500_000, localDate: '2026-12-01' });
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('R01: ActionSheetModal applies exact SafeArea bottom clearance (>=48dp for Android 3-button nav) and renders sticky footer', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 48, left: 0 }}>
          <ActionSheetModal
            visible
            title="نموذج اختبار"
            testID="test-sheet"
            onClose={() => undefined}
            footer={
              <Pressable testID="sticky-save-btn" onPress={() => undefined}>
                <Text>حفظ</Text>
              </Pressable>
            }
          >
            <Text>محتوى النموذج</Text>
          </ActionSheetModal>
        </SafeAreaInsetsContext.Provider>,
      );
    });

    const sheetNode = tree.root
      .findAllByProps({ testID: 'test-sheet' })
      .find((n) => n.props.style !== undefined)!;
    const flatStyles = Array.isArray(sheetNode.props.style)
      ? Object.assign({}, ...sheetNode.props.style.filter(Boolean))
      : sheetNode.props.style;
    expect(flatStyles.paddingBottom).toBeGreaterThanOrEqual(48);
    expect(tree.root.findByProps({ testID: 'test-sheet-footer' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'sticky-save-btn' })).toBeTruthy();
  });

  it('R02: Finance People tab keeps 2nd/3rd person selected without snap-back to 1st, writes exact person_id, and warns on archive without silent fallback', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <FinanceScreenRoute
          ledger={ledger}
          peopleDebt={peopleDebt}
          bookId={bookId}
          locale="ar"
        />,
      );
    });
    await flushAsync();
    const root = tree.root;

    await pressControl(root, 'finance-section-people');

    // Add 3 people
    await setInput(root, 'people-name-input', 'أحمد');
    await pressControl(root, 'people-create-btn');
    await setInput(root, 'people-name-input', 'سارة');
    await pressControl(root, 'people-create-btn');
    await setInput(root, 'people-name-input', 'كريم');
    await pressControl(root, 'people-create-btn');

    // Person 3 (كريم) MUST remain selected (never snap back to أحمد!)
    expect(readText(root, 'people-selected-name')).toContain('كريم');

    const allPeople = await peopleDebt.listPeople(bookId);
    const p1 = allPeople.find((p) => p.name === 'أحمد')!;
    const p2 = allPeople.find((p) => p.name === 'سارة')!;
    const p3 = allPeople.find((p) => p.name === 'كريم')!;

    // Switch to Person 2 (سارة) and lend 250
    await pressControl(root, `people-select-${p2.id}`);
    expect(readText(root, 'people-selected-name')).toContain('سارة');
    await setInput(root, 'people-amount-input', '250');
    await pressControl(root, 'people-lend-btn');

    // Person 2 MUST STILL be selected after save, and DB debt_events MUST point strictly to p2.id!
    expect(readText(root, 'people-selected-name')).toContain('سارة');
    const events = await driver.all<{ person_id: string; amount_minor: number }>(
      'SELECT person_id, amount_minor FROM debt_events',
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.person_id).toBe(p2.id);
    expect(events[0]?.amount_minor).toBe(25_000);
    expect((await peopleDebt.getPersonStatement(bookId, p1.id, 'EGP')).receivableMinor).toBe(0);
    expect((await peopleDebt.getPersonStatement(bookId, p3.id, 'EGP')).receivableMinor).toBe(0);

    // Archiving selected Person 2 MUST clear selection and display explicit warning (NEVER silently pick Person 1!)
    await pressControl(root, `people-archive-btn-${p2.id}`);
    expect(root.findByProps({ testID: 'people-selection-lost-banner' })).toBeTruthy();
    expect(root.findAllByProps({ testID: 'people-statement-box' })).toHaveLength(0);
  });

  it('R03: Work Jobs tab keeps 2nd/3rd job selected without snap-back to 1st and records shift strictly on selected job_id', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <WorkScreenRoute
          workCore={workCore}
          payroll={payroll}
          ledger={ledger}
          bookId={bookId}
          locale="ar"
        />,
      );
    });
    await flushAsync();
    const root = tree.root;

    await pressControl(root, 'work-section-jobs');

    // Create 3 distinct jobs via dedicated Create Job modal
    for (const [title, rate] of [
      ['وظيفة أولى', '4000'],
      ['وظيفة ثانية', '6000'],
      ['وظيفة ثالثة', '8000'],
    ] as const) {
      await pressControl(root, 'work-open-create-job-btn');
      await setInput(root, 'work-job-title-input', title);
      await pressControl(root, 'work-wage-monthly');
      await setInput(root, 'work-job-rate-input', rate);
      await pressControl(root, 'work-create-job-btn');
    }

    // Job 3 MUST remain selected after creation!
    expect(readText(root, 'work-selected-job-title')).toContain('وظيفة ثالثة');

    const allJobs = await workCore.listJobs(bookId);
    const j2 = allJobs.find((j) => j.titleAr === 'وظيفة ثانية')!;

    // Switch to Job 2 and add an overnight shift in Calendar
    await pressControl(root, `work-job-chip-${j2.id}`);
    expect(readText(root, 'work-selected-job-title')).toContain('وظيفة ثانية');

    await pressControl(root, 'work-section-calendar');
    await pressControl(root, 'work-add-shift-btn');

    const shifts = await driver.all<{ job_id: string; planned_duration_min: number }>(
      'SELECT job_id, planned_duration_min FROM shifts',
    );
    expect(shifts).toHaveLength(1);
    expect(shifts[0]?.job_id).toBe(j2.id);
    expect(shifts[0]?.planned_duration_min).toBe(960);
  });

  it('R06: CategoryTagManagerModal archives and reactivates a subcategory via accessible labeled buttons', async () => {
    const cats = await ledger.listCategories(bookId, 'EXPENSE');
    const sub = cats.find((c) => c.parentId !== null)!;

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <CategoryTagManagerModal
          visible
          onClose={() => undefined}
          ledger={ledger}
          bookId={bookId}
          locale="ar"
        />,
      );
    });
    await flushAsync();
    const root = tree.root;

    // Parent starts collapsed by default with branch count shown (v0.4.3)
    expect(readText(root, `cat-toggle-${sub.parentId!}`)).toContain('(');
    await pressControl(root, `cat-toggle-${sub.parentId!}`);

    // Archive subcategory
    await pressControl(root, `cat-archive-${sub.id}`);
    const afterArchive = await ledger.listCategories(bookId, 'EXPENSE');
    expect(afterArchive.some((c) => c.id === sub.id)).toBe(false);

    // Toggle Show Archived and Reactivate
    await pressControl(root, 'cat-mgr-toggle-archived-btn');
    await pressControl(root, `cat-unarchive-${sub.id}`);
    const afterReactivate = await ledger.listCategories(bookId, 'EXPENSE');
    expect(afterReactivate.some((c) => c.id === sub.id)).toBe(true);
  });

  it('R09: DatePickerField isolates ISO dates in Arabic RTL and TransactionFormModal preserves draft across sub-pickers and writes ZERO entries on Cancel', async () => {
    const accounts = await ledger.listAccountsWithBalances(bookId);
    const categories = await ledger.listCategories(bookId);
    const tags = await ledger.listTags(bookId);
    const onClose = jest.fn();
    const onSaved = jest.fn();

    // 1. DatePickerField BiDi isolation check
    let dpTree!: renderer.ReactTestRenderer;
    await act(async () => {
      dpTree = renderer.create(
        <View>
          <DatePickerField
            label="التاريخ"
            value="2026-12-05"
            onChange={() => undefined}
            locale="ar"
            testID="dp-test"
          />
        </View>,
      );
    });
    expect(readText(dpTree.root, 'dp-test')).toContain('\u20662026-12-05\u2069');

    // 2. TransactionFormModal draft preservation + Cancel zero-write
    let modalTree!: renderer.ReactTestRenderer;
    await act(async () => {
      modalTree = renderer.create(
        <TransactionFormModal
          visible
          initialMode="EXPENSE"
          defaultDate="2026-12-20"
          onClose={onClose}
          onSaved={onSaved}
          ledger={ledger}
          bookId={bookId}
          accounts={accounts}
          categories={categories}
          tags={tags}
          people={[]}
          locale="ar"
        />,
      );
    });
    await flushAsync();
    const root = modalTree.root;

    await setInput(root, 'txn-amount-input', '175.50');
    await setInput(root, 'txn-note-input', 'مسودة مصروف محفوظة');

    // Open & close category picker -> draft amount & note MUST remain intact!
    await pressControl(root, 'txn-category-picker-trigger');
    await pressControl(root, 'txn-category-picker-trigger');

    const amtInput = root.find((n) => n.type === TextInput && n.props.testID === 'txn-amount-input');
    const noteInput = root.find((n) => n.type === TextInput && n.props.testID === 'txn-note-input');
    expect(amtInput.props.value).toBe('175.50');
    expect(noteInput.props.value).toBe('مسودة مصروف محفوظة');

    // Cancel -> MUST write ZERO journal entries!
    const beforeCount = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_entries'))!.c;
    await pressControl(root, 'txn-cancel-btn');
    const afterCount = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM journal_entries'))!.c;
    expect(afterCount).toBe(beforeCount);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
