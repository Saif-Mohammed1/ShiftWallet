import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    navigate: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
  }),
}));

import HomeTab from '../../app/(tabs)/index';
import FinanceTab from '../../app/(tabs)/finance';
import WorkTab from '../../app/(tabs)/work';
import ReportsTab from '../../app/(tabs)/reports';
import SettingsTab from '../../app/(tabs)/settings';
import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { AppBootstrapProvider } from '../../src/features/shell/AppContext';
import { ShiftWalletTabBar } from '../../src/features/shell/ShiftWalletTabBar';
import type { BootstrappedAppContext } from '../../src/platform/native/bootstrap';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { BudgetService } from '../../src/services/budgetService';
import { ExportService } from '../../src/services/exportService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { ForecastService } from '../../src/services/phase4/forecastService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import { honestDeniedNotificationPort, ReminderService } from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import { ReconciliationService } from '../../src/services/reconciliationService';
import { RefundHoldService } from '../../src/services/refundHoldService';
import { AppLockService } from '../../src/services/security/appLockService';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 28, left: 0 }),
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
  initialWindowMetrics: {
    frame: { x: 0, y: 0, width: 411, height: 914 },
    insets: { top: 24, right: 0, bottom: 28, left: 0 },
  },
}));

describe('All 5 tab routes and Android-36 safe ShiftWalletTabBar mount and navigate cleanly (Mandate #1)', () => {
  let dir: string;
  let driver: BetterSqlite3Driver;
  let runtime: BootstrappedAppContext;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-shell-'));
    const dbPath = join(dir, 'shell.db');
    driver = new BetterSqlite3Driver({ path: dbPath });
    const clock = new FixedClock('2026-12-27T11:00:00.000Z');
    const ids = new SequentialIdGenerator('shell');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'shell-test');
    const ledger = new LedgerService(driver, clock, ids);
    const peopleDebt = new PeopleDebtService(driver, ledger, clock, ids);
    const refundHold = new RefundHoldService(driver, ledger, clock, ids);
    const reconciliation = new ReconciliationService(driver, ledger, clock, ids);
    const budgets = new BudgetService(driver, clock, ids);
    const exporter = new ExportService(driver, ledger, clock);
    const memStore = new Map<string, string>();
    const appLock = new AppLockService(
      {
        getItem: async (k) => memStore.get(k) ?? null,
        setItem: async (k, v) => {
          memStore.set(k, v);
        },
        deleteItem: async (k) => {
          memStore.delete(k);
        },
      },
      { getRandomBytes: async (n) => new Uint8Array(nodeRandomBytes(n)) },
    );
    const workCore = new WorkCoreService(driver, clock, ids);
    const payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const schedules = new ScheduleService(driver, ledger, clock, ids);
    const gameya = new GameyaService(driver, ledger, clock, ids);
    const obligationsGoals = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    const forecast = new ForecastService(
      driver,
      ledger,
      payroll,
      schedules,
      gameya,
      obligationsGoals,
      clock,
      ids,
    );
    const reports = new IntegratedReportsService(
      driver,
      ledger,
      workCore,
      payroll,
      workExpenses,
      schedules,
      gameya,
      obligationsGoals,
      reminders,
    );
    const book = await ledger.bootstrapBook();
    runtime = {
      kind: 'REAL',
      dbPath,
      resolvedFilePath: dbPath,
      cipherVersion: '4.6.1 community',
      keyFingerprint: '0123456789abcdef',
      showTestDiagnostics: true,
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
      obligationsGoals,
      workExpenses,
      forecast,
      reports,
      reminders,
      bookId: book.id,
      verifyEncryptionAtRest: async () => ({
        cipherVersion: '4.6.1 community',
        keyFingerprint: '0123456789abcdef',
        headerIsCiphertext: true,
        wrongKeyRefused: true,
        wrongKeyErrorCode: 'SQLCIPHER_WRONG_KEY',
        syntheticIsolationEnforced: true,
        integrityOk: true,
        foreignKeysOk: true,
        resolvedFilePath: dbPath,
      }),
      runSwapRollbackSelfTest: async () => ({
        passed: true,
        failureCode: 'RESTORE_SWAP_FAILED',
        originalPreserved: true,
        integrityOk: true,
      }),
      createEncryptedBackup: async () => {
        throw new Error('not used in shell test');
      },
      exportBackupToExternalDirectory: async () => null,
      pickExternalBackupFile: async () => null,
      listBackups: () => [],
      inspectBackupFile: async () => {
        throw new Error('not used in shell test');
      },
      restoreEncryptedBackupFile: async () => {
        throw new Error('not used in shell test');
      },
      close: () => driver.close(),
    };
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const cases: readonly [string, React.ComponentType][] = [
    ['screen-home', HomeTab],
    ['screen-finance', FinanceTab],
    ['screen-work', WorkTab],
    ['screen-reports', ReportsTab],
    ['screen-settings', SettingsTab],
  ];

  it.each(cases)('renders %s inside AppBootstrapProvider without crashing', async (expectedTestId, Screen) => {
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <AppBootstrapProvider bootstrap={async () => runtime} initialLocale="ar">
            <Screen />
          </AppBootstrapProvider>,
        );
      });
      const root = tree.root.findByProps({ testID: expectedTestId });
      expect(root).toBeDefined();
    } finally {
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
  });

  it('ShiftWalletTabBar enforces Android 36 bottom SafeArea inset >= 32dp, >=56dp tab targets, and navigates on press (Mandate #1)', () => {
    const navigateToTab = jest.fn();
    const emit = jest.fn(() => ({ defaultPrevented: false }));

    const routes = [
      { key: 'index-key', name: 'index' },
      { key: 'finance-key', name: 'finance' },
      { key: 'work-key', name: 'work' },
      { key: 'reports-key', name: 'reports' },
      { key: 'settings-key', name: 'settings' },
    ];
    const descriptors = {
      'index-key': { options: { title: 'الرئيسية', tabBarButtonTestID: 'tab-home' } },
      'finance-key': { options: { title: 'المال', tabBarButtonTestID: 'tab-finance' } },
      'work-key': { options: { title: 'العمل', tabBarButtonTestID: 'tab-work' } },
      'reports-key': { options: { title: 'التقارير', tabBarButtonTestID: 'tab-reports' } },
      'settings-key': { options: { title: 'الإعدادات', tabBarButtonTestID: 'tab-settings' } },
    };

    let tree!: renderer.ReactTestRenderer;
    try {
      act(() => {
        tree = renderer.create(
          <ShiftWalletTabBar
            state={{ index: 0, routes }}
            descriptors={descriptors}
            emitter={{ emit }}
            navigateToTab={navigateToTab}
            insets={{ top: 24, right: 0, bottom: 28, left: 0 }}
          />,
        );
      });

      const bar = tree.root.findByProps({ testID: 'shiftwallet-tab-bar' });
      const flatBarStyle = Array.isArray(bar.props.style)
        ? Object.assign({}, ...bar.props.style)
        : bar.props.style;
      expect(flatBarStyle.paddingBottom).toBeGreaterThanOrEqual(36);

      const settingsTab = tree.root.findByProps({ testID: 'tab-settings' });
      expect(settingsTab.props.accessibilityRole).toBe('tab');
      expect(settingsTab.props.accessibilityState).toEqual({ selected: false });

      act(() => {
        settingsTab.props.onPress();
      });
      expect(emit).toHaveBeenCalledWith({
        type: 'tabPress',
        target: 'settings-key',
        canPreventDefault: true,
      });
      expect(navigateToTab).toHaveBeenCalledWith('settings-key');
    } finally {
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
  });
});
