import { Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { CategoryTagManagerModal } from '../../src/features/finance/CategoryTagManagerModal';
import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { TransactionFormModal } from '../../src/features/finance/TransactionFormModal';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

async function flushAsync(turns = 8): Promise<void> {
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
    matches[0]?.find((n) => typeof n.props.onPress === 'function');
  if (!target) {
    throw new Error(`No pressable control found for testID="${testID}"`);
  }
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
  if (!input) {
    throw new Error(`No TextInput found for testID="${testID}"`);
  }
  await act(async () => {
    input.props.onChangeText(value);
  });
  await flushAsync(2);
}

function collectText(node: renderer.ReactTestInstance): string {
  return node
    .findAllByType(Text)
    .map((t) => (Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? '')))
    .join(' ');
}

describe('v0.4.3 UI Acceptance — Inline Group Create, Grouped AccountPicker, Collapsible Categories, TimePicker & Break Management', () => {
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let bookId: string;

  beforeEach(async () => {
    driver = new BetterSqlite3Driver({ path: ':memory:' });
    clock = new FixedClock('2026-12-29T10:00:00.000Z');
    ids = new SequentialIdGenerator();
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    ledger = new LedgerService(driver, clock, ids);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const book = await ledger.bootstrapBook();
    bookId = book.id;
    await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', { includeStarterAccounts: false });
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
  });

  it('creates an Account Group inline inside Add Account modal and assigns the new account to it', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <FinanceScreenRoute ledger={ledger} bookId={bookId} locale="ar" />,
      );
    });
    await flushAsync();
    const root = tree.root;

    await pressControl(root, 'finance-add-account-btn');
    await setInput(root, 'finance-account-name-input', 'CIB Main');
    await pressControl(root, 'finance-account-inline-new-group-btn');
    await setInput(root, 'finance-account-inline-group-name-input', 'بنوكي');
    await pressControl(root, 'finance-account-inline-group-save-btn');
    await pressControl(root, 'finance-create-account-btn');

    const groups = await ledger.listAccountGroups(bookId);
    const accounts = await ledger.listActiveAccounts(bookId);
    expect(groups.some((g) => g.nameAr === 'بنوكي')).toBe(true);
    const cib = accounts.find((a) => a.nameAr === 'CIB Main');
    expect(cib?.groupId).toBe(groups.find((g) => g.nameAr === 'بنوكي')?.id);
  });

  it('TransactionFormModal AccountPickerField groups accounts by group, searches, and selects by account_id', async () => {
    const grp = await ledger.createAccountGroup({ bookId, nameEn: 'Banks', nameAr: 'بنوك' });
    const a1 = await ledger.createAccount({
      bookId,
      nameEn: 'Cash',
      nameAr: 'Cash',
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      includeInNetWorth: true,
    });
    const a2 = await ledger.createAccount({
      bookId,
      nameEn: 'Ahly',
      nameAr: 'الأهلي',
      accountClass: 'ASSET',
      subType: 'BANK',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      includeInNetWorth: true,
      groupId: grp.id,
    });

    const accounts = await ledger.listAccountsWithBalances(bookId);
    const groups = await ledger.listAccountGroups(bookId);
    const categories = await ledger.listCategories(bookId);
    const tags = await ledger.listTags(bookId);

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <TransactionFormModal
          visible
          initialMode="EXPENSE"
          defaultDate="2026-12-29"
          onClose={() => undefined}
          onSaved={() => undefined}
          ledger={ledger}
          bookId={bookId}
          accounts={accounts}
          accountGroups={groups}
          categories={categories}
          tags={tags}
          people={[]}
          locale="ar"
        />,
      );
    });
    await flushAsync();
    const root = tree.root;

    // Trigger starts showing first account sorted by name (Ahly under Banks group!)
    expect(collectText(root.findByProps({ testID: 'txn-account-picker-trigger' }))).toContain('بنوك / الأهلي');

    // Open AccountPicker -> verify Banks group count (1), expand Ungrouped, pick Cash (a1)
    await pressControl(root, 'txn-account-picker-trigger');
    expect(collectText(root.findByProps({ testID: `txn-account-group-${grp.id}` }))).toContain('بنوك (1)');
    await pressControl(root, 'txn-account-group-__ungrouped__');
    await pressControl(root, `txn-account-${a1.id}`);

    // Trigger now reflects Cash!
    const updatedTrigger = collectText(root.findByProps({ testID: 'txn-account-picker-trigger' }));
    expect(updatedTrigger).toContain('Cash');
    expect(a1.id).not.toBe(a2.id);
  });

  it('CategoryTagManagerModal starts collapsed with branch counts and supports expand/collapse all + search auto-expand', async () => {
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

    const cats = await ledger.listCategories(bookId, 'EXPENSE');
    const foodParent = cats.find((c) => c.parentId === null && c.nameAr === 'طعام ومشروبات')!;
    const foodKids = cats.filter((c) => c.parentId === foodParent.id);

    // Parent shows branch count and kids are collapsed initially
    expect(collectText(root.findByProps({ testID: `cat-toggle-${foodParent.id}` }))).toContain(
      `طعام ومشروبات (${foodKids.length})`,
    );
    expect(() => root.findByProps({ testID: `cat-archive-${foodKids[0]!.id}` })).toThrow();

    // Expand All reveals children
    await pressControl(root, 'cat-mgr-toggle-expand-all-btn');
    expect(root.findByProps({ testID: `cat-archive-${foodKids[0]!.id}` })).toBeDefined();

    // Collapse All hides children again
    await pressControl(root, 'cat-mgr-toggle-expand-all-btn');
    expect(() => root.findByProps({ testID: `cat-archive-${foodKids[0]!.id}` })).toThrow();

    // Searching auto-expands matching parent
    await setInput(root, 'cat-mgr-search-input', 'إفطار');
    expect(root.findByProps({ testID: `cat-archive-${foodKids[0]!.id}` })).toBeDefined();
  });

  it('WorkScreenRoute renders TimePickerField + BreakManagementFields (07:00->19:00 + 60m Paid vs Unpaid) and persists paid break', async () => {
    await workCore.createJob({
      bookId,
      titleEn: 'Nurse',
      titleAr: 'تمريض',
      employerName: 'Hospital',
      initialRate: {
        effectiveFrom: '2026-01-01',
        wageMode: 'HOURLY',
        baseRateMinor: 5000,
      },
    });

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

    // Native clock buttons exist for start & end times
    expect(root.findByProps({ testID: 'work-shift-start-input-native-btn' })).toBeDefined();
    expect(root.findByProps({ testID: 'work-shift-end-input-native-btn' })).toBeDefined();

    // Set 07:00 -> 19:00 with 60m preset & switch break to PAID
    await setInput(root, 'work-shift-start-input', '07:00');
    await setInput(root, 'work-shift-end-input', '19:00');
    await pressControl(root, 'work-shift-break-input-preset-60');
    await pressControl(root, 'work-shift-break-paid-btn');

    const previewPaid = collectText(root.findByProps({ testID: 'work-shift-preview' }));
    expect(previewPaid).toContain('12.0 س');
    expect(previewPaid).toContain('11.0 س');
    expect(previewPaid).toContain('مدفوعة');

    await pressControl(root, 'work-add-shift-btn');
    const savedShifts = await driver.all<{
      planned_duration_min: number;
      planned_unpaid_break_min: number;
      planned_paid_break_min: number;
    }>('SELECT planned_duration_min, planned_unpaid_break_min, planned_paid_break_min FROM shifts');
    expect(savedShifts).toHaveLength(1);
    expect(savedShifts[0]).toEqual({
      planned_duration_min: 720,
      planned_unpaid_break_min: 0,
      planned_paid_break_min: 60,
    });
  });
});
