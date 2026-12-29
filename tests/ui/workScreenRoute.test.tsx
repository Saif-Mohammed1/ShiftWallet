import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

async function pressControl(root: renderer.ReactTestInstance, wrapperTestID: string): Promise<void> {
  const wrapper = root.findByProps({ testID: wrapperTestID });
  const button = wrapper.find((node) => typeof node.props.onPress === 'function');
  if (button.props.disabled === true || button.props.accessibilityState?.disabled === true) {
    throw new Error(`Refused to press disabled control: ${wrapperTestID}`);
  }
  await act(async () => {
    await button.props.onPress();
  });
}

async function setInput(
  root: renderer.ReactTestInstance,
  testID: string,
  value: string,
): Promise<void> {
  const input = root.find(
    (node) => node.type === TextInput && node.props.testID === testID,
  );
  await act(async () => {
    input.props.onChangeText(value);
  });
}

function readText(root: renderer.ReactTestInstance, testID: string): string {
  const node = root.findByProps({ testID });
  if (node.type === Text) {
    return Array.isArray(node.props.children)
      ? node.props.children.join('')
      : String(node.props.children ?? '');
  }
  return node
    .findAllByType(Text)
    .map((t) =>
      Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? ''),
    )
    .join(' ');
}

describe('WorkScreenRoute real-SQLite UI workflow (Phase 3)', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let bookId: string;
  let cashId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-work-ui-'));
    const clock = new FixedClock('2026-12-10T10:00:00.000Z');
    const ids = new SequentialIdGenerator();
    driver = new BetterSqlite3Driver({ path: join(dir, 'work_ui.db') });
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'work-ui-test');

    ledger = new LedgerService(driver, clock, ids);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);

    const book = await ledger.bootstrapBook();
    bookId = book.id;
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
      includeInNetWorth: true,
    });
    cashId = cash.id;
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates a job, schedules & completes an overnight shift without touching cash, finalizes period, and posts idempotent advance + partial pay receipts', async () => {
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
    const root = tree.root;

    // 1. Switch to Jobs section, open dedicated Create Job modal, and create a Monthly 6000 job
    await pressControl(root, 'work-section-jobs');
    await pressControl(root, 'work-open-create-job-btn');
    await setInput(root, 'work-job-title-input', 'مهندس عمليات');
    await setInput(root, 'work-job-employer-input', 'شركة النيل');
    await pressControl(root, 'work-wage-monthly');
    await setInput(root, 'work-job-rate-input', '6000');
    await pressControl(root, 'work-create-job-btn');
    expect(root.findByProps({ testID: 'work-feedback-ok' })).toBeTruthy();

    // 2. Switch to Calendar and add + complete an overnight shift (15:00-07:00, 60m break = 900m paid)
    await pressControl(root, 'work-section-calendar');
    await pressControl(root, 'work-add-shift-btn');
    await pressControl(root, 'work-complete-shift-btn');
    expect(readText(root, 'work-day-shifts-list')).toMatch(/COMPLETED.*900m/);
    // Cash MUST still be 0 (T32)!
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(0);

    // 3. Switch to Payroll, create Dec period, finalize at 6000, record 1000 advance + 3000 partial
    await pressControl(root, 'work-section-payroll');
    await pressControl(root, 'work-create-period-btn');
    await pressControl(root, 'work-finalize-period-btn');
    expect(readText(root, 'work-kpi-earned')).toMatch(/6,000\.00/);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(0);

    // Advance 1,000
    await pressControl(root, 'work-receipt-advance');
    await setInput(root, 'work-receipt-amount-input', '1000');
    await setInput(root, 'work-receipt-key-input', 'ui-adv-1');
    await pressControl(root, 'work-record-receipt-btn');
    expect(readText(root, 'work-kpi-received')).toMatch(/1,000\.00/);
    expect(readText(root, 'work-kpi-outstanding')).toMatch(/5,000\.00/);

    // Partial 3,000 -> total received 4,000, outstanding 2,000, Cash = 4,000 (T33)
    await pressControl(root, 'work-receipt-partial');
    await setInput(root, 'work-receipt-amount-input', '3000');
    await setInput(root, 'work-receipt-key-input', 'ui-part-1');
    await pressControl(root, 'work-record-receipt-btn');
    expect(readText(root, 'work-kpi-received')).toMatch(/4,000\.00/);
    expect(readText(root, 'work-kpi-outstanding')).toMatch(/2,000\.00/);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(400000);

    // Repeat identical key -> deduplicated, zero duplicate ledger entry (T34)!
    await setInput(root, 'work-receipt-amount-input', '3000');
    await setInput(root, 'work-receipt-key-input', 'ui-part-1');
    await pressControl(root, 'work-record-receipt-btn');
    expect(readText(root, 'work-feedback-ok')).toMatch(/منع التكرار/);
    expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(400000);

    await act(async () => {
      tree.unmount();
    });
  });
});
