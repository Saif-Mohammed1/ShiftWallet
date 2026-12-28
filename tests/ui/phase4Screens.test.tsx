import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { HomeScreenRoute } from '../../src/features/home/HomeScreenRoute';
import { ReportsScreenRoute } from '../../src/features/reports/ReportsScreenRoute';
import { DiagnosticsScreenRoute } from '../../src/features/settings/DiagnosticsScreenRoute';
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

async function pressTestId(tree: renderer.ReactTestRenderer, testID: string): Promise<void> {
  const wrapper = tree.root.findByProps({ testID });
  const target =
    typeof wrapper.props.onPress === 'function'
      ? wrapper
      : wrapper.find((n) => typeof n.props.onPress === 'function');
  await act(async () => {
    await target.props.onPress();
  });
}

async function typeTestId(tree: renderer.ReactTestRenderer, testID: string, value: string): Promise<void> {
  const input = tree.root.findByProps({ testID });
  await act(async () => {
    input.props.onChangeText(value);
  });
}

describe('Phase 4 UI Routes: Unified Home, Live Reports, Obligations Tab & Test-Only Key FP Gating', () => {
  let dir: string;
  let dbPath: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let runtime: BootstrappedAppContext;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p4-ui-'));
    dbPath = join(dir, 'p4ui.db');
    driver = new BetterSqlite3Driver({ path: dbPath });
    clock = new FixedClock('2026-12-01T10:00:00.000Z');
    ids = new SequentialIdGenerator('p4ui');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'p4ui-test');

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
    const cash = await ledger.createAccount({
      bookId: book.id,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    await ledger.postOpeningBalance({
      bookId: book.id,
      accountId: cash.id,
      amountMinor: 2_000_000, // 20,000 EGP
      localDate: '2026-12-01',
    });

    runtime = {
      kind: 'REAL',
      dbPath,
      resolvedFilePath: dbPath,
      cipherVersion: '4.6.1 community',
      keyFingerprint: 'abcd1234ef567890',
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
      obligationsGoals,
      workExpenses,
      forecast,
      reports,
      reminders,
      bookId: book.id,
      verifyEncryptionAtRest: async () => ({
        cipherVersion: '4.6.1 community',
        keyFingerprint: 'abcd1234ef567890',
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
        throw new Error('unused');
      },
      exportBackupToExternalDirectory: async () => null,
      pickExternalBackupFile: async () => null,
      listBackups: () => [],
      inspectBackupFile: async () => {
        throw new Error('unused');
      },
      restoreEncryptedBackupFile: async () => {
        throw new Error('unused');
      },
      close: () => driver.close(),
    };
  });

  afterEach(async () => {
    await driver.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  it('hides Key FP and swap rollback self-test in personal builds (showTestDiagnostics=false) and shows them in test builds (true)', async () => {
    let personalTree!: renderer.ReactTestRenderer;
    await act(async () => {
      personalTree = renderer.create(
        <DiagnosticsScreenRoute runtime={runtime} locale="en" showTestDiagnostics={false} />,
      );
    });
    await pressTestId(personalTree, 'diag-run-security-check');
    expect(personalTree.root.findByProps({ testID: 'diag-verdict-pass' })).toBeTruthy();
    expect(personalTree.root.findAllByProps({ testID: 'diag-key-fingerprint' })).toHaveLength(0);
    expect(personalTree.root.findAllByProps({ testID: 'diag-run-swap-selftest-btn' })).toHaveLength(0);
    await act(async () => {
      personalTree.unmount();
    });

    let testTree!: renderer.ReactTestRenderer;
    await act(async () => {
      testTree = renderer.create(
        <DiagnosticsScreenRoute runtime={runtime} locale="en" showTestDiagnostics={true} />,
      );
    });
    await pressTestId(testTree, 'diag-run-security-check');
    expect(testTree.root.findByProps({ testID: 'diag-key-fingerprint' })).toBeTruthy();
    await pressTestId(testTree, 'diag-run-swap-selftest-btn');
    expect(testTree.root.findByProps({ testID: 'diag-swap-selftest-pass' })).toBeTruthy();
    await act(async () => {
      testTree.unmount();
    });
  });

  it('renders Unified Home and Live Reports (including non-posting What-If scenario with 0 ledger writes)', async () => {
    let homeTree!: renderer.ReactTestRenderer;
    await act(async () => {
      homeTree = renderer.create(
        <HomeScreenRoute
          ledger={runtime.ledger}
          payroll={runtime.payroll}
          reports={runtime.reports}
          bookId={runtime.bookId}
          locale="en"
        />,
      );
    });
    expect(homeTree.root.findByProps({ testID: 'home-upcoming-obligations' })).toBeTruthy();
    expect(homeTree.root.findByProps({ testID: 'home-work-profitability' })).toBeTruthy();
    await act(async () => {
      homeTree.unmount();
    });

    const txnCountBefore = (await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM financial_transactions'))!.c;

    let repTree!: renderer.ReactTestRenderer;
    await act(async () => {
      repTree = renderer.create(
        <ReportsScreenRoute
          reports={runtime.reports}
          forecast={runtime.forecast}
          bookId={runtime.bookId}
          locale="en"
        />,
      );
    });
    expect(repTree.root.findByProps({ testID: 'reports-savings-rate' })).toBeTruthy();
    await pressTestId(repTree, 'reports-section-work');
    expect(repTree.root.findByProps({ testID: 'reports-work-profit-panel' })).toBeTruthy();

    await pressTestId(repTree, 'reports-section-forecast');
    await typeTestId(repTree, 'forecast-scenario-name-input', 'Laptop Plan');
    await pressTestId(repTree, 'forecast-scenario-create-btn');
    await typeTestId(repTree, 'forecast-event-label-input', 'Laptop');
    await typeTestId(repTree, 'forecast-event-amount-input', '5000');
    await pressTestId(repTree, 'forecast-event-add-btn');
    expect(repTree.root.findByProps({ testID: 'reports-feedback-ok' })).toBeTruthy();

    // ZERO ledger transactions created by forecast scenario!
    expect((await driver.get<{ c: number }>('SELECT COUNT(*) AS c FROM financial_transactions'))!.c).toBe(
      txnCountBefore,
    );
    await act(async () => {
      repTree.unmount();
    });
  });

  it('exercises Finance Obligations sub-tab (Bills + Gameya + Savings Goal) against live SQLite', async () => {
    let finTree!: renderer.ReactTestRenderer;
    await act(async () => {
      finTree = renderer.create(
        <FinanceScreenRoute
          ledger={runtime.ledger}
          schedules={runtime.schedules}
          gameya={runtime.gameya}
          obligationsGoals={runtime.obligationsGoals}
          workExpenses={runtime.workExpenses}
          workCore={runtime.workCore}
          bookId={runtime.bookId}
          locale="en"
        />,
      );
    });

    await pressTestId(finTree, 'finance-section-obligations');

    // Create, materialize & pay a recurring bill
    await typeTestId(finTree, 'bill-name-input', 'Rent');
    await typeTestId(finTree, 'bill-amount-input', '1000');
    await pressTestId(finTree, 'bill-create-btn');
    await pressTestId(finTree, 'bill-generate-btn');
    await pressTestId(finTree, 'bill-post-btn');

    // Create Gameya, pay 1 turn, record payout
    await typeTestId(finTree, 'gameya-name-input', 'Office Circle');
    await typeTestId(finTree, 'gameya-installment-input', '5000');
    await pressTestId(finTree, 'gameya-create-btn');
    await pressTestId(finTree, 'gameya-pay-turn-btn');
    await pressTestId(finTree, 'gameya-payout-btn');

    // Verify DB truth: 20,000 - 1,000 (bill) - 5,000 (turn 1) + 50,000 (payout) = 64,000 EGP!
    const bal = await runtime.ledger.getBookBalancesSummary(runtime.bookId);
    expect(bal.availableLiquidMinor).toBe(6_400_000);
    expect(bal.receivablesMinor).toBe(0);
    expect(bal.liabilitiesMinor).toBe(4_500_000);
    expect((await runtime.ledger.verifyAllJournalsBalanced()).ok).toBe(true);

    await act(async () => {
      finTree.unmount();
    });
  });
});
