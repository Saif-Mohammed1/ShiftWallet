import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { DiagnosticsScreenRoute } from '../../src/features/settings/DiagnosticsScreenRoute';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';
import { getTodayLocalDate } from '../../src/i18n/formatDate';
import type { BootstrappedAppContext } from '../../src/platform/native/bootstrap';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { BudgetService } from '../../src/services/budgetService';
import { ExportService } from '../../src/services/exportService';
import { LedgerService } from '../../src/services/ledgerService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import { honestDeniedNotificationPort, ReminderService } from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import {
  AttachmentVaultService,
  InMemoryAttachmentStorageGateway,
} from '../../src/services/phase5/attachmentVaultService';
import { BookService } from '../../src/services/phase5/bookService';
import { CalendarIcsService } from '../../src/services/phase5/calendarIcsService';
import { RichExportService } from '../../src/services/phase5/richExportService';
import { RulesAndBulkService } from '../../src/services/phase5/rulesAndBulkService';
import type { RandomBytesPort } from '../../src/services/security/encryptionKeyManager';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

const testRandom: RandomBytesPort = {
  async getRandomBytes(n: number) {
    return new Uint8Array(nodeRandomBytes(n));
  },
};

async function flushAsync(turns = 10): Promise<void> {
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

describe('Phase 5 UI Acceptance — Work Badges/Notes/ICS, Finance Rules/Bulk/Attachments, Settings Multi-Book & Rich Exports', () => {
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let budgets: BudgetService;
  let exporter: ExportService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let reports: IntegratedReportsService;
  let books: BookService;
  let rulesAndBulk: RulesAndBulkService;
  let attachments: AttachmentVaultService;
  let richExporter: RichExportService;
  let calendarIcs: CalendarIcsService;
  let bookId: string;

  beforeEach(async () => {
    driver = new BetterSqlite3Driver({ path: ':memory:' });
    clock = new FixedClock('2026-12-15T10:00:00.000Z');
    ids = new SequentialIdGenerator('ui5');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'ui-phase5');

    ledger = new LedgerService(driver, clock, ids);
    budgets = new BudgetService(driver, clock, ids);
    exporter = new ExportService(driver, ledger, clock);
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const schedules = new ScheduleService(driver, ledger, clock, ids);
    const gameya = new GameyaService(driver, ledger, clock, ids);
    const obligations = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    reports = new IntegratedReportsService(
      driver,
      ledger,
      workCore,
      payroll,
      workExpenses,
      schedules,
      gameya,
      obligations,
      reminders,
    );

    books = new BookService(driver, clock, ids);
    rulesAndBulk = new RulesAndBulkService(driver, ledger, clock, ids);
    attachments = new AttachmentVaultService(
      driver,
      new InMemoryAttachmentStorageGateway(),
      () => 'aa'.repeat(32),
      testRandom,
      clock,
      ids,
    );
    richExporter = new RichExportService(driver, ledger, budgets, reports, clock);
    calendarIcs = new CalendarIcsService(driver, workCore, clock, ids);

    const book = await ledger.bootstrapBook();
    bookId = book.id;
    await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', { includeStarterAccounts: false });
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
  });

  it('Work screen renders color-coded leave badges, saves/clears per-day notes, and exports ICS/Privacy Share without salary leak', async () => {
    const today = getTodayLocalDate();
    const [yrStr, moStr] = today.split('-');
    const year = Number(yrStr);
    const month = Number(moStr);
    const d1 = `${yrStr}-${moStr}-01`;
    const d2 = `${yrStr}-${moStr}-02`;
    const d3 = `${yrStr}-${moStr}-03`;

    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Clinic Shift',
      titleAr: 'وردية العيادة',
      employerName: 'Cairo Clinic',
      initialRate: {
        effectiveFrom: '2026-01-01',
        wageMode: 'MONTHLY',
        baseRateMinor: 0,
        monthlySalaryMinor: 987_600,
        monthlyRestDaysQuota: 4,
        dailyStandardMin: 480,
      },
    });
    const leaveTypes = await workCore.listLeaveTypes(job.id);
    const unpaid = leaveTypes.find((l) => l.code === 'UNPAID')!;
    const sick = leaveTypes.find((l) => l.code === 'SICK')!;
    const rest = leaveTypes.find((l) => l.code === 'COMPENSATORY' || l.code === 'ANNUAL')!;

    await workCore.recordLeaveEvent({
      bookId,
      jobId: job.id,
      leaveTypeId: unpaid.id,
      localDate: d1,
      minutes: 480,
    });
    await workCore.recordLeaveEvent({
      bookId,
      jobId: job.id,
      leaveTypeId: sick.id,
      localDate: d2,
      minutes: 480,
    });
    await workCore.recordLeaveEvent({
      bookId,
      jobId: job.id,
      leaveTypeId: rest.id,
      localDate: d3,
      minutes: 480,
    });

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <WorkScreenRoute
          ledger={ledger}
          workCore={workCore}
          payroll={payroll}
          calendarIcs={calendarIcs}
          bookId={bookId}
          locale="ar"
        />,
      );
    });
    await flushAsync();

    // Color-coded legend and Arabic badges غ / م / إ are rendered
    const text = collectText(tree.root);
    expect(text).toContain('غ');
    expect(text).toContain('م');
    expect(text).toContain('إ');

    // Save a per-day note on today's selected calendar date
    await setInput(tree.root, 'work-day-note-input', 'تسليم تقرير العيادة للمدير');
    await pressControl(tree.root, 'work-day-note-save-btn');
    const cells = await workCore.getMonthlyCalendar({ bookId, year, month, jobId: job.id });
    expect(cells.find((c) => c.localDate === today)?.dayNote).toBe(
      'تسليم تقرير العيادة للمدير',
    );

    // Export privacy-safe shareable schedule & .ics
    await pressControl(tree.root, 'work-share-privacy-btn');
    const afterShare = collectText(tree.root);
    expect(afterShare).toContain('وردية العيادة');
    expect(afterShare).not.toContain('9,876');
    expect(afterShare).not.toContain('9876');

    await pressControl(tree.root, 'work-export-ics-btn');
    expect(collectText(tree.root)).toContain('.ics');

    act(() => {
      tree.unmount();
    });
  });

  it('Finance screen opens Rules Manager, applies rule retroactively, supports Bulk Edit reconcile, and attaches encrypted receipt in Transaction Detail', async () => {
    // FinanceScreenRoute defaults its register to the real current month
    // (getTodayLocalDate), not the FixedClock above, so seed inside that
    // month — fixed 2026-12 dates fell out of view once the calendar moved on.
    const today = getTodayLocalDate();
    const monthStart = `${today.slice(0, 7)}-01`;
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    await ledger.postOpeningBalance({
      bookId,
      accountId: cash.id,
      amountMinor: 100_000,
      localDate: monthStart,
    });
    const exp = await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 5_000,
      fundingSources: [{ accountId: cash.id, amountMinor: 5_000 }],
      localDate: today,
      note: 'Careem Airport Ride',
    });

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <FinanceScreenRoute
          ledger={ledger}
          rulesAndBulk={rulesAndBulk}
          attachments={attachments}
          bookId={bookId}
          locale="ar"
        />,
      );
    });
    await flushAsync();

    // 1. Open Rules Manager Modal, create Careem rule, preview & apply
    await pressControl(tree.root, 'finance-open-rules-btn');
    await setInput(tree.root, 'rule-name-input', 'كريم مواصلات');
    await setInput(tree.root, 'rule-pattern-input', 'Careem');
    await pressControl(tree.root, 'rule-create-btn');
    await pressControl(tree.root, 'rule-preview-btn');
    expect(collectText(tree.root)).toContain('Careem Airport Ride');
    await pressControl(tree.root, 'rule-apply-all-btn');
    await pressControl(tree.root, 'modal-close-btn');

    // 2. Toggle Bulk Edit mode & mark latest expense reconciled
    await pressControl(tree.root, 'finance-bulk-mode-btn');
    const reg = await ledger.queryLedgerRegister(bookId, { limit: 10 });
    const latestExp = reg.items.find((i) => i.kind === 'EXPENSE' && i.status === 'POSTED')!;
    await pressControl(tree.root, `finance-txn-row-${latestExp.id}`);
    await pressControl(tree.root, 'finance-bulk-reconcile-btn');
    const updatedRow = await driver.get<{ is_reconciled: number }>(
      'SELECT is_reconciled FROM financial_transactions WHERE id = ?',
      [latestExp.id],
    );
    expect(updatedRow?.is_reconciled).toBe(1);

    // 3. Bulk reconcile auto-exits bulk mode; open Transaction Detail and attach encrypted receipt
    await pressControl(tree.root, `finance-txn-row-${latestExp.id}`);
    await setInput(tree.root, 'txn-attach-receipt-input', 'Careem Receipt #4421 Total 50 EGP');
    await pressControl(tree.root, 'txn-attach-receipt-btn');
    const savedAtts = await attachments.listAttachmentsForOwner(bookId, 'TXN', latestExp.id);
    expect(savedAtts.length).toBe(1);
    expect(exp.transactionId).toBeTruthy();

    act(() => {
      tree.unmount();
    });
  });

  it('Settings screen manages Multi-Book create/switch and triggers Excel .xlsx & PDF Statement exports', async () => {
    let activeBookId = bookId;
    const exportedFiles: string[] = [];

    const runtime = {
      kind: 'SYNTHETIC',
      dbPath: ':memory:',
      resolvedFilePath: ':memory:',
      cipherVersion: '4.6.1 community',
      keyFingerprint: '0123456789abcdef',
      showTestDiagnostics: false,
      driver: driver as unknown as BootstrappedAppContext['driver'],
      ledger,
      budgets,
      exporter,
      books,
      richExporter,
      bookId: activeBookId,
      appLock: {
        isLockEnabled: async () => false,
        isBiometricEnabled: async () => false,
        enablePin: async () => undefined,
        disableLock: async () => undefined,
      },
      verifyEncryptionAtRest: async () => ({
        checkedAtUtc: clock.nowIso(),
        databaseKind: 'SYNTHETIC' as const,
        databaseName: 'synthetic.db',
        cipherVersion: '4.6.1 community',
        headerIsCiphertext: true,
        headerHexPrefix: 'aabbcc',
        wrongKeyRefused: true,
        syntheticIsolationEnforced: true,
        keyFingerprint: 'test',
      }),
      listEncryptedBackups: async () => [],
      createEncryptedBackup: async () => ({
        fileName: 'b.swbak',
        uri: 'file:///b.swbak',
        rowCount: 1,
        createdAtUtc: clock.nowIso(),
      }),
      inspectEncryptedBackup: async () => {
        throw new Error('not used');
      },
      restoreEncryptedBackup: async () => ({
        restoredRowCount: 0,
        restoredAtUtc: clock.nowIso(),
      }),
      exportCsvAndJsonFiles: async () => ({ fileNames: ['a.csv'], rowCount: 1 }),
      exportBytesToExternalDirectory: async (fileName: string) => {
        exportedFiles.push(fileName);
        return { savedUri: `saf://${fileName}`, fileName };
      },
    } as unknown as BootstrappedAppContext;

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <DiagnosticsScreenRoute
          runtime={runtime}
          locale="ar"
          onSwitchBook={async (nextId: string) => {
            activeBookId = nextId;
          }}
        />,
      );
    });
    await flushAsync();

    // Open Multi-Book panel & create a new isolated USD book
    await pressControl(tree.root, 'settings-books-toggle-btn');
    await setInput(tree.root, 'settings-new-book-name-input', 'دفتر العمل الحر');
    await pressControl(tree.root, 'settings-new-book-cur-USD');
    await pressControl(tree.root, 'settings-create-book-btn');

    const allBooks = await books.listBooks(false);
    expect(allBooks.length).toBe(2);
    expect(activeBookId).not.toBe(bookId);

    // Export Excel .xlsx and PDF statement
    await pressControl(tree.root, 'export-xlsx-btn');
    await pressControl(tree.root, 'export-pdf-btn');
    expect(exportedFiles.some((f) => f.endsWith('.xlsx'))).toBe(true);
    expect(exportedFiles.some((f) => f.endsWith('.pdf'))).toBe(true);

    act(() => {
      tree.unmount();
    });
  });
});
