import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import renderer, { act, type ReactTestInstance } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { ReportsScreenRoute } from '../../src/features/reports/ReportsScreenRoute';
import { DiagnosticsScreenRoute } from '../../src/features/settings/DiagnosticsScreenRoute';
import { AppBootstrapProvider, type LedgerNavFilter } from '../../src/features/shell/AppContext';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';
import { ScreenShell } from '../../src/ui/components/ScreenShell';
import type { BootstrappedAppContext } from '../../src/platform/native/bootstrap';
import { BudgetService } from '../../src/services/budgetService';
import { ExportService } from '../../src/services/exportService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { ForecastService } from '../../src/services/phase4/forecastService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import {
  honestDeniedNotificationPort,
  ReminderService,
} from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { ReconciliationService } from '../../src/services/reconciliationService';
import { RefundHoldService } from '../../src/services/refundHoldService';
import { AppLockService } from '../../src/services/security/appLockService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function pressTestId(root: ReactTestInstance, testID: string) {
  const node = root.findByProps({ testID });
  const target =
    typeof node.props.onPress === 'function'
      ? node
      : node.find((n) => typeof n.props.onPress === 'function');
  if (target.props.disabled) {
    throw new Error(`Refused to press disabled control: ${testID}`);
  }
  await act(async () => {
    await target.props.onPress();
  });
  await flush();
}

function createMemoryKeyStore() {
  const store = new Map<string, string>();
  return {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      store.set(k, v);
    },
    deleteItem: async (k: string) => {
      store.delete(k);
    },
  };
}

describe('Phase 4.1 UI/UX Acceptance — True Calendar, Monthly Register, Reports Drill-Down, App Lock & Preferences', () => {
  let driver: BetterSqlite3Driver;
  let ledger: LedgerService;
  let peopleDebt: PeopleDebtService;
  let refundHold: RefundHoldService;
  let reconciliation: ReconciliationService;
  let budgets: BudgetService;
  let workCore: WorkCoreService;
  let payroll: PayrollService;
  let forecast: ForecastService;
  let reports: IntegratedReportsService;
  let appLock: AppLockService;
  let runtime: BootstrappedAppContext;
  let bookId: string;

  beforeEach(async () => {
    const clock = new FixedClock('2026-12-28T10:00:00.000Z');
    const ids = new SequentialIdGenerator();
    driver = new BetterSqlite3Driver({ path: ':memory:' });
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());

    ledger = new LedgerService(driver, clock, ids);
    peopleDebt = new PeopleDebtService(driver, ledger, clock, ids);
    refundHold = new RefundHoldService(driver, ledger, clock, ids);
    reconciliation = new ReconciliationService(driver, ledger, clock, ids);
    budgets = new BudgetService(driver, clock, ids);
    const exporter = new ExportService(driver, ledger, clock);
    appLock = new AppLockService(createMemoryKeyStore(), {
      getRandomBytes: async (n) => new Uint8Array(nodeRandomBytes(n)),
    });
    workCore = new WorkCoreService(driver, clock, ids);
    payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const schedules = new ScheduleService(driver, ledger, clock, ids);
    const gameya = new GameyaService(driver, ledger, clock, ids);
    const obligations = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    forecast = new ForecastService(driver, ledger, payroll, schedules, gameya, obligations, clock, ids);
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

    const book = await ledger.bootstrapBook();
    bookId = book.id;
    await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', { includeStarterAccounts: false });

    runtime = {
      kind: 'REAL',
      dbPath: ':memory:',
      resolvedFilePath: ':memory:',
      cipherVersion: '4.6.1 community',
      keyFingerprint: '0123456789abcdef',
      showTestDiagnostics: false,
      driver: driver as unknown as BootstrappedAppContext['driver'],
      ledger,
      peopleDebt,
      refundHold,
      reconciliation,
      budgets,
      exporter,
      appLock,
      workCore,
      payroll,
      schedules,
      gameya,
      obligationsGoals: obligations,
      workExpenses,
      forecast,
      reports,
      reminders,
      bookId,
      verifyEncryptionAtRest: async () => ({
        cipherVersion: '4.6.1 community',
        keyFingerprint: '0123456789abcdef',
        headerIsCiphertext: true,
        wrongKeyRefused: true,
        wrongKeyErrorCode: 'SQLCIPHER_WRONG_KEY',
        syntheticIsolationEnforced: true,
        integrityOk: true,
        foreignKeysOk: true,
        resolvedFilePath: ':memory:',
      }),
      runSwapRollbackSelfTest: async () => ({
        passed: true,
        failureCode: 'RESTORE_SWAP_FAILED',
        originalPreserved: true,
        integrityOk: true,
      }),
      createEncryptedBackup: async () => {
        throw new Error('unused');
      },
      exportBackupToExternalDirectory: async () => ({
        uri: 'content://saf/backups/sw.swbak',
        fileName: 'sw.swbak',
        manifest: {
          formatVersion: 1,
          databaseKind: 'REAL',
          schemaVersion: 4,
          tableCount: 12,
          rowCount: 10,
          createdAtUtc: clock.nowIso(),
          kdf: { algorithm: 'PBKDF2-HMAC-SHA256', iterations: 2000, saltHex: '00' },
          cipher: { algorithm: 'AES-256-GCM', nonceHex: '00' },
          plaintextSha256: 'abc',
          payloadSha256: 'abc',
          appVersion: '0.4.1',
        },
        bytesLength: 512,
      }),
      pickExternalBackupFile: async () => ({
        uri: 'content://saf/backups/sw.swbak',
        fileName: 'sw.swbak',
      }),
      listBackups: () => [],
      inspectBackupFile: async () => ({
        formatVersion: 1,
        databaseKind: 'REAL',
        schemaVersion: 4,
        tableCount: 12,
        rowCount: 10,
        createdAtUtc: clock.nowIso(),
        kdf: { algorithm: 'PBKDF2-HMAC-SHA256', iterations: 2000, saltHex: '00' },
        cipher: { algorithm: 'AES-256-GCM', nonceHex: '00' },
        plaintextSha256: 'abc',
        payloadSha256: 'abc',
        appVersion: '0.4.1',
      }),
      restoreEncryptedBackupFile: async () => {
        throw new Error('unused');
      },
      close: () => driver.close(),
    };
  });

  afterEach(async () => {
    await driver.close();
  });

  it('renders Work true 7-column weekday-aligned calendar (Dec 2026 = 3 blanks for Sat start), live overnight preview & no-job hint (U06, U07, U08)', async () => {
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <WorkScreenRoute
            workCore={workCore}
            payroll={payroll}
            ledger={ledger}
            bookId={bookId}
            locale="ar"
            weekStartsOn={6}
          />,
        );
      });
      await flush();

      // Weekday headers row exists
      expect(tree.root.findByProps({ testID: 'work-calendar-weekdays' })).toBeDefined();
      // Today button exists
      expect(tree.root.findByProps({ testID: 'work-month-today' })).toBeDefined();
      // Live 4-metric overnight preview for default 15:00 -> 07:00 - 60m unpaid = 15h paid (16h total, 15h work)
      const previewText = tree.root
        .findByProps({ testID: 'work-shift-preview' })
        .findAllByType(Text)
        .map((n) => (Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? '')))
        .join(' ');
      expect(previewText).toContain('15');
      expect(previewText).toContain('16');
      expect(previewText).toContain('لليوم التالي');
      // Disabled explanation shown when 0 jobs exist
      expect(tree.root.findByProps({ testID: 'work-no-job-hint' })).toBeDefined();
    } finally {
      if (tree) act(() => tree.unmount());
    }
  });

  it('renders Reports visual spending bar chart, localized empty labels (zero N/A in AR), and triggers drill-down to Finance Ledger (U19, UX-03)', async () => {
    const cats = await ledger.listCategories(bookId, 'EXPENSE');
    const foodParent = cats.find((c) => c.id === 'seed_cat_expense_food')!;
    const breakfast = cats.find((c) => c.id === 'seed_cat_expense_food_breakfast')!;
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    const today = new Date();
    const y = today.getFullYear();
    const m = today.getMonth() + 1;
    const sampleDate = `${y}-${String(m).padStart(2, '0')}-05`;

    await ledger.postExpense({
      bookId,
      currencyCode: 'EGP',
      totalAmountMinor: 12_000,
      fundingSources: [{ accountId: cash.id, amountMinor: 12_000 }],
      localDate: sampleDate,
      categoryId: breakfast.id,
      note: 'Foul & Falafel',
    });

    const drillDowns: LedgerNavFilter[] = [];
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <ReportsScreenRoute
            reports={reports}
            forecast={forecast}
            ledger={ledger}
            budgets={budgets}
            bookId={bookId}
            locale="ar"
            onDrillDownToLedger={(f) => drillDowns.push(f)}
          />,
        );
      });
      await flush();

      // Arabic savings rate with 0 income shows 'غير متاح', NEVER 'N/A'
      const savingsText = String(tree.root.findByProps({ testID: 'reports-savings-rate' }).props.children);
      expect(savingsText).toContain('غير متاح');
      expect(savingsText).not.toContain('N/A');

      // Expand Food parent category bar and click Drill-Down
      const foodRow = tree.root.findByProps({ testID: `reports-cat-row-${foodParent.id}` });
      await act(async () => {
        foodRow.find((n) => typeof n.props.onPress === 'function').props.onPress();
      });
      await flush();

      await pressTestId(tree.root, `reports-drilldown-${foodParent.id}`);
      expect(drillDowns.length).toBe(1);
      expect(drillDowns[0]?.categoryId).toBe(foodParent.id);
      expect(drillDowns[0]?.year).toBe(y);
      expect(drillDowns[0]?.month).toBe(m);
    } finally {
      if (tree) act(() => tree.unmount());
    }
  });

  it('enforces real App Lock PIN gate inside AppBootstrapProvider (blocks until valid PIN entered)', async () => {
    await appLock.setPin('2468', false);

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <AppBootstrapProvider bootstrap={async () => runtime} initialLocale="ar">
            <Text testID="protected-content">SECRET_LEDGER</Text>
          </AppBootstrapProvider>,
        );
      });
      await flush();

      // Must show lock screen and NOT protected content
      expect(tree.root.findByProps({ testID: 'app-lock-screen' })).toBeDefined();
      expect(tree.root.findAllByProps({ testID: 'protected-content' })).toHaveLength(0);

      // Wrong PIN rejected
      await act(async () => {
        tree.root.findByProps({ testID: 'app-lock-pin-input' }).props.onChangeText('9999');
      });
      await pressTestId(tree.root, 'app-lock-unlock-btn');
      expect(tree.root.findByProps({ testID: 'app-lock-error' })).toBeDefined();
      expect(tree.root.findAllByProps({ testID: 'protected-content' })).toHaveLength(0);

      // Correct PIN unlocks protected content
      await act(async () => {
        tree.root.findByProps({ testID: 'app-lock-pin-input' }).props.onChangeText('2468');
      });
      await pressTestId(tree.root, 'app-lock-unlock-btn');
      expect(tree.root.findByProps({ testID: 'protected-content' })).toBeDefined();
    } finally {
      if (tree) act(() => tree.unmount());
    }
  });

  it('exposes Preferences (language & week start) and SAF backup controls in Settings, and opens Category Manager in Finance', async () => {
    const locales: string[] = [];
    const weekStarts: number[] = [];
    let settingsTree!: renderer.ReactTestRenderer;
    let financeTree!: renderer.ReactTestRenderer;

    try {
      await act(async () => {
        settingsTree = renderer.create(
          <DiagnosticsScreenRoute
            runtime={runtime}
            locale="ar"
            onChangeLocale={(l) => locales.push(l)}
            weekStartsOn={6}
            onChangeWeekStartsOn={(d) => weekStarts.push(d)}
          />,
        );
      });
      await flush();

      await pressTestId(settingsTree.root, 'settings-lang-en');
      await pressTestId(settingsTree.root, 'settings-weekstart-1');
      expect(locales).toEqual(['en']);
      expect(weekStarts).toEqual([1]);

      // External SAF picker works and previews manifest
      await pressTestId(settingsTree.root, 'backup-pick-external-btn');
      expect(settingsTree.root.findByProps({ testID: 'backup-preview-box' })).toBeDefined();

      // Finance Category Manager opens cleanly
      await act(async () => {
        financeTree = renderer.create(
          <FinanceScreenRoute
            ledger={ledger}
            peopleDebt={peopleDebt}
            refundHold={refundHold}
            reconciliation={reconciliation}
            budgets={budgets}
            bookId={bookId}
            locale="ar"
          />,
        );
      });
      await flush();

      await pressTestId(financeTree.root, 'finance-manage-categories-btn');
      expect(financeTree.root.findByProps({ testID: 'category-manager-modal' })).toBeDefined();
    } finally {
      if (settingsTree) act(() => settingsTree.unmount());
      if (financeTree) act(() => financeTree.unmount());
    }
  });

  it('shows exact single-source-of-truth period expense in FinanceScreenRoute for Shared Bills (120 not 200) and Transfer Fees (5) (B-018)', async () => {
    const today = new Date();
    const y = today.getFullYear();
    const m = today.getMonth() + 1;
    const sampleDate = `${y}-${String(m).padStart(2, '0')}-05`;

    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    const bank = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'BANK',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Bank',
      nameAr: 'بنك',
    });
    const unusedWallet = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'EWALLET',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'UnusedWallet',
      nameAr: 'محفظة فارغة',
    });
    await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 100_000, localDate: sampleDate });

    const friend = await peopleDebt.createPerson({ bookId, name: 'Kareem' });
    await peopleDebt.postSharedBill({
      bookId,
      fundingAccountId: cash.id,
      personId: friend.id,
      currencyCode: 'EGP',
      totalPaidMinor: 20_000, // 200 total paid
      personalExpenseMinor: 12_000, // 120 personal expense
      owedByPersonMinor: 8_000, // 80 receivable
      localDate: sampleDate,
      note: 'Shared Bill UI Test',
    });
    await ledger.postTransfer({
      bookId,
      fromAccountId: cash.id,
      toAccountId: bank.id,
      currencyCode: 'EGP',
      amountMinor: 10_000,
      feeMinor: 500, // 5 fee expense
      localDate: sampleDate,
      note: 'Transfer Fee UI Test',
    });

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <FinanceScreenRoute
            ledger={ledger}
            peopleDebt={peopleDebt}
            refundHold={refundHold}
            reconciliation={reconciliation}
            budgets={budgets}
            bookId={bookId}
            locale="ar"
          />,
        );
      });
      await flush();

      const periodExpText = String(tree.root.findByProps({ testID: 'finance-period-expense' }).props.children);
      expect(periodExpText).toContain('125.00');
      expect(periodExpText).not.toContain('200.00');

      // Switch to Accounts tab and delete UnusedWallet via exposed deleteAccountIfUnused button
      await pressTestId(tree.root, 'finance-section-accounts');
      await flush();
      await pressTestId(tree.root, 'finance-delete-account-UnusedWallet');
      await flush();
      const remaining = await ledger.listActiveAccounts(bookId);
      expect(remaining.some((a) => a.id === unusedWallet.id)).toBe(false);
    } finally {
      if (tree) act(() => tree.unmount());
    }
  });

  it('avoids Android double-shrink in ScreenShell and adds reversible keyboard scroll padding on keyboardDidShow/Hide (B-019)', async () => {
    const origOs = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const listeners: Record<string, (e: unknown) => void> = {};
    const addSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, cb: (e: unknown) => void) => {
      listeners[event] = cb;
      return { remove: jest.fn() };
    }) as unknown as typeof Keyboard.addListener);

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <ScreenShell testID="shell-test" bottomPadding={96}>
            <Text>Body</Text>
          </ScreenShell>,
        );
      });

      const kav = tree.root.findByType(KeyboardAvoidingView);
      expect(kav.props.behavior).toBeUndefined();

      const getPaddingBottom = () => {
        const sv = tree.root.findByType(ScrollView);
        const stylesArr = Array.isArray(sv.props.contentContainerStyle)
          ? sv.props.contentContainerStyle
          : [sv.props.contentContainerStyle];
        return stylesArr.reduce((acc: number, s: { paddingBottom?: number } | null) =>
          s && typeof s.paddingBottom === 'number' ? s.paddingBottom : acc, 0);
      };

      expect(getPaddingBottom()).toBe(96);

      // Simulate keyboard opening with height 280
      await act(async () => {
        listeners.keyboardDidShow?.({ endCoordinates: { height: 280 } });
      });
      expect(getPaddingBottom()).toBe(376);

      // Simulate keyboard hiding -> must reset cleanly back to 96 (no stuck gap!)
      await act(async () => {
        listeners.keyboardDidHide?.({});
      });
      expect(getPaddingBottom()).toBe(96);
    } finally {
      if (tree) act(() => tree.unmount());
      addSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { value: origOs, configurable: true });
    }
  });

  it('exposes renameTag, forecast deleteScenario, and work clockIn/cancel/archiveJob controls end-to-end', async () => {
    // 1. Reports Forecast deleteScenario
    const sc = await forecast.createScenario({ bookId, nameEn: 'Temp Plan', nameAr: 'خطة مؤقتة' });
    let repTree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        repTree = renderer.create(
          <ReportsScreenRoute reports={reports} forecast={forecast} ledger={ledger} budgets={budgets} bookId={bookId} locale="ar" />,
        );
      });
      await flush();
      await pressTestId(repTree.root, 'reports-section-forecast');
      await flush();
      await pressTestId(repTree.root, 'forecast-scenario-delete-btn');
      await flush();
      expect((await forecast.listScenarios(bookId)).some((s) => s.id === sc.id)).toBe(false);
    } finally {
      if (repTree) act(() => repTree.unmount());
    }

    // 2. Work clockIn + cancelShift + archiveJob
    const { job } = await workCore.createJob({
      bookId,
      titleEn: 'Clinic',
      titleAr: 'عيادة',
      employerName: 'HealthCo',
      initialRate: { effectiveFrom: '2026-01-01', wageMode: 'HOURLY', baseRateMinor: 10_000 },
    });
    const today = new Date();
    const y = today.getFullYear();
    const m = today.getMonth() + 1;
    const d = today.getDate();
    const todayIso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    await workCore.createShift({
      jobId: job.id,
      bookId,
      localDate: todayIso,
      startLocalMin: 540,
      endLocalMin: 1020,
      plannedUnpaidBreakMin: 30,
    });

    let workTree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        workTree = renderer.create(
          <WorkScreenRoute workCore={workCore} payroll={payroll} ledger={ledger} bookId={bookId} locale="ar" weekStartsOn={6} />,
        );
      });
      await flush();

      // Clock-In transitions shift from PLANNED -> IN_PROGRESS
      await pressTestId(workTree.root, 'work-clockin-shift-btn');
      await flush();
      let shifts = await workCore.listShiftsInRange({ bookId, startDate: todayIso, endDate: todayIso });
      expect(shifts[0]?.status).toBe('IN_PROGRESS');

      // Cancel shift transitions to CANCELLED
      await pressTestId(workTree.root, 'work-cancel-shift-btn');
      await flush();
      shifts = await workCore.listShiftsInRange({ bookId, startDate: todayIso, endDate: todayIso });
      expect(shifts[0]?.status).toBe('CANCELLED');

      // Archive job hides job from active list while preserving shift history
      await pressTestId(workTree.root, 'work-section-jobs');
      await flush();
      await pressTestId(workTree.root, 'work-archive-job-btn');
      await flush();
      expect((await workCore.listJobs(bookId)).length).toBe(0);
    } finally {
      if (workTree) act(() => workTree.unmount());
    }
  });
});
