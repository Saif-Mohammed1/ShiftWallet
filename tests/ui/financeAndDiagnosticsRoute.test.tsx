import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { PersistenceError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { DiagnosticsScreenRoute } from '../../src/features/settings/DiagnosticsScreenRoute';
import { AppBootstrapProvider } from '../../src/features/shell/AppContext';
import type { BootstrappedAppContext } from '../../src/platform/native/bootstrap';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import {
  createDatabaseSnapshot,
  inspectSwbakManifest,
  openEncryptedSwbak,
  sealEncryptedSwbak,
} from '../../src/services/backup/backupPackage';
import { restoreSnapshotToNewDatabase } from '../../src/services/backup/restoreToNewFile';
import { BudgetService } from '../../src/services/budgetService';
import { ExportService } from '../../src/services/exportService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { ReconciliationService } from '../../src/services/reconciliationService';
import { RefundHoldService } from '../../src/services/refundHoldService';
import { AppLockService } from '../../src/services/security/appLockService';

/**
 * Engineering Lesson 41 guard: never allow pressing a `disabled === true` Pressable in tests.
 */
async function pressControl(root: renderer.ReactTestInstance, wrapperTestID: string): Promise<void> {
  const wrapper = root.findByProps({ testID: wrapperTestID });
  const button = wrapper.find(
    (node) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function',
  );
  if (button.props.disabled === true || button.props.accessibilityState?.disabled === true) {
    throw new Error(`Refused to press disabled control: ${wrapperTestID}`);
  }
  await act(async () => {
    await button.props.onPress();
  });
}

describe('Real-SQLite Screen Route tests (Lessons 17, 24, 41 & Mandates #2, #4, #5)', () => {
  let dir: string;
  let dbPath: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let peopleDebt: PeopleDebtService;
  let refundHold: RefundHoldService;
  let reconciliation: ReconciliationService;
  let budgets: BudgetService;
  let exporter: ExportService;
  let appLock: AppLockService;
  let bookId: string;

  const testRand = {
    getRandomBytes: async (n: number) => new Uint8Array(nodeRandomBytes(n)),
  };

  function makeRuntime(): BootstrappedAppContext {
    const backupFile = join(dir, 'latest.swbak');
    return {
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
      workCore: undefined as unknown as BootstrappedAppContext['workCore'],
      payroll: undefined as unknown as BootstrappedAppContext['payroll'],
      schedules: undefined as unknown as BootstrappedAppContext['schedules'],
      gameya: undefined as unknown as BootstrappedAppContext['gameya'],
      obligationsGoals: undefined as unknown as BootstrappedAppContext['obligationsGoals'],
      workExpenses: undefined as unknown as BootstrappedAppContext['workExpenses'],
      forecast: undefined as unknown as BootstrappedAppContext['forecast'],
      reports: undefined as unknown as BootstrappedAppContext['reports'],
      reminders: undefined as unknown as BootstrappedAppContext['reminders'],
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
        resolvedFilePath: dbPath,
      }),
      runSwapRollbackSelfTest: async () => ({
        passed: true,
        failureCode: 'RESTORE_SWAP_FAILED',
        originalPreserved: true,
        integrityOk: true,
      }),
      createEncryptedBackup: async (password: string) => {
        const snap = await createDatabaseSnapshot(driver, clock.nowIso());
        const sealed = await sealEncryptedSwbak(snap, password, testRand, { kdfIterations: 2_000 });
        writeFileSync(backupFile, sealed.bytes);
        return { uri: backupFile, manifest: sealed.manifest, bytesLength: sealed.bytes.byteLength };
      },
      exportBackupToExternalDirectory: async () => null,
      pickExternalBackupFile: async () => null,
      listBackups: () =>
        existsSync(backupFile)
          ? [{ uri: backupFile, fileName: 'latest.swbak', size: readFileSync(backupFile).byteLength }]
          : [],
      inspectBackupFile: async (uri: string) => inspectSwbakManifest(new Uint8Array(readFileSync(uri))),
      restoreEncryptedBackupFile: async (uri: string, password: string) => {
        const bytes = new Uint8Array(readFileSync(uri));
        const { snapshot } = openEncryptedSwbak(bytes, password);
        await driver.close();
        const res = await restoreSnapshotToNewDatabase(
          snapshot,
          dbPath,
          `${dbPath}.new`,
          `${dbPath}.prev`,
          {
            files: {
              removeIfExists: async (p) => {
                for (const s of ['', '-wal', '-shm']) {
                  if (existsSync(`${p}${s}`)) unlinkSync(`${p}${s}`);
                }
              },
              swap: async (a, n, prev) => {
                for (const s of ['-wal', '-shm']) {
                  if (existsSync(`${a}${s}`)) unlinkSync(`${a}${s}`);
                }
                if (existsSync(a)) {
                  if (existsSync(prev)) unlinkSync(prev);
                  copyFileSync(a, prev);
                  unlinkSync(a);
                }
                copyFileSync(n, a);
                unlinkSync(n);
              },
              exists: async (p) => existsSync(p),
            },
            openDatabaseAt: async (p) => new BetterSqlite3Driver({ path: p }),
            expectedVersion: LATEST_SCHEMA_VERSION,
            now: () => clock.nowIso(),
            readTargetKind: async () => 'REAL',
          },
        );
        driver = new BetterSqlite3Driver({ path: dbPath });
        ledger = new LedgerService(driver, clock, ids);
        return res;
      },
      close: () => driver.close(),
    };
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-ui-real-'));
    dbPath = join(dir, 'shiftwallet_real.db');
    driver = new BetterSqlite3Driver({ path: dbPath });
    clock = new FixedClock('2026-12-27T11:00:00.000Z');
    ids = new SequentialIdGenerator('ui');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'ui-test');
    ledger = new LedgerService(driver, clock, ids);
    peopleDebt = new PeopleDebtService(driver, ledger, clock, ids);
    refundHold = new RefundHoldService(driver, ledger, clock, ids);
    reconciliation = new ReconciliationService(driver, ledger, clock, ids);
    budgets = new BudgetService(driver, clock, ids);
    exporter = new ExportService(driver, ledger, clock);
    const store = new Map<string, string>();
    appLock = new AppLockService(
      {
        getItem: async (k) => store.get(k) ?? null,
        setItem: async (k, v) => {
          store.set(k, v);
        },
        deleteItem: async (k) => {
          store.delete(k);
        },
      },
      testRand,
    );
    bookId = (await ledger.bootstrapBook()).id;
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates an account with 1000 opening, posts 120 expense, blocks same-frame double-tap duplicate (Mandate #2), and persists 880', async () => {
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <FinanceScreenRoute
            ledger={ledger}
            peopleDebt={peopleDebt}
            reconciliation={reconciliation}
            budgets={budgets}
            bookId={bookId}
            locale="en"
          />,
        );
      });

      // Before any account exists, onboarding empty state is shown (zero fake data)
      expect(tree.root.findByProps({ testID: 'finance-empty-onboarding' })).toBeDefined();

      // Open Add Account modal, type Cash + 1000 opening balance and press Save Account
      await pressControl(tree.root, 'finance-add-account-btn');
      await act(async () => {
        tree.root.findByProps({ testID: 'finance-account-name-input' }).props.onChangeText('Cash');
        tree.root.findByProps({ testID: 'finance-opening-balance-input' }).props.onChangeText('1000');
      });
      await pressControl(tree.root, 'finance-create-account-btn');

      expect(tree.root.findByProps({ testID: 'finance-available-liquid' }).props.children).toBe('1,000.00 EGP');

      // Open Transaction modal, type 120 expense and fire TWO simultaneous taps in the exact same tick (double-tap test!)
      await pressControl(tree.root, 'finance-add-txn-btn');
      await act(async () => {
        tree.root.findByProps({ testID: 'txn-amount-input' }).props.onChangeText('120');
        tree.root.findByProps({ testID: 'txn-note-input' }).props.onChangeText('Coffee');
      });
      const expBtn = tree.root.findByProps({ testID: 'txn-save-btn' });
      await act(async () => {
        await Promise.all([expBtn.props.onPress(), expBtn.props.onPress()]);
      });

      // MUST subtract 120 ONCE (880.00), NEVER twice (760.00), AND render visibly in register!
      expect(tree.root.findByProps({ testID: 'finance-available-liquid' }).props.children).toBe('880.00 EGP');
      expect(tree.root.findByProps({ testID: 'finance-feedback-ok' })).toBeDefined();
      expect(tree.root.findByProps({ testID: 'finance-txn-list' })).toBeDefined();

      // Close and reopen real SQLite file to verify persistence + balanced journal invariants
      await driver.close();
      driver = new BetterSqlite3Driver({ path: dbPath });
      const reopened = new LedgerService(driver, clock, ids);
      const summary = await reopened.getBookBalancesSummary(bookId);
      expect(summary.availableLiquidMinor).toBe(88000);
      expect((await reopened.verifyAllJournalsBalanced()).ok).toBe(true);
    } finally {
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
  });

  it('DiagnosticsScreenRoute verifies encryption/isolation, creates .swbak, refuses wrong password (Lesson 24), and restores atomically', async () => {
    const cash = await ledger.createAccount({
      bookId,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'Cash',
    });
    await ledger.postOpeningBalance({ bookId, accountId: cash.id, amountMinor: 100_000, localDate: '2026-12-01' });

    const onRestored = jest.fn();
    const runtime = makeRuntime();

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <DiagnosticsScreenRoute runtime={runtime} locale="en" onRestored={onRestored} />,
        );
      });
      await pressControl(tree.root, 'diag-run-security-check');
      expect(tree.root.findByProps({ testID: 'diag-verdict-pass' })).toBeDefined();
      expect(tree.root.findByProps({ testID: 'diag-isolation-pass' })).toBeDefined();

      // Create encrypted backup with password
      await act(async () => {
        tree.root.findByProps({ testID: 'backup-password-input' }).props.onChangeText('BackupPass#1');
      });
      await pressControl(tree.root, 'backup-create-btn');
      expect(tree.root.findByProps({ testID: 'backup-create-status-ok' })).toBeDefined();

      // Mutate live DB (spend 200 -> 800)
      await ledger.postExpense({
        bookId,
        currencyCode: 'EGP',
        totalAmountMinor: 20_000,
        fundingSources: [{ accountId: cash.id, amountMinor: 20_000 }],
        localDate: '2026-12-02',
      });
      expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(80_000);

      // Wrong password MUST show backup-restore-status-failed and leave 800 untouched!
      await act(async () => {
        tree.root.findByProps({ testID: 'backup-password-input' }).props.onChangeText('WrongPass#99');
      });
      await pressControl(tree.root, 'backup-restore-btn');
      expect(tree.root.findByProps({ testID: 'backup-restore-status-failed' })).toBeDefined();
      expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(80_000);

      // Correct password MUST restore atomically back to 1000 and call onRestored!
      await act(async () => {
        tree.root.findByProps({ testID: 'backup-password-input' }).props.onChangeText('BackupPass#1');
      });
      await pressControl(tree.root, 'backup-restore-btn');
      expect(tree.root.findByProps({ testID: 'backup-restore-status-ok' })).toBeDefined();
      expect(onRestored).toHaveBeenCalledTimes(1);
      expect((await ledger.getBookBalancesSummary(bookId)).availableLiquidMinor).toBe(100_000);
    } finally {
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
  });

  it('AppBootstrapProvider invokes bootstrap exactly once on mount and stays stable without looping (B-005)', async () => {
    const closeSpy = jest.fn(async () => undefined);
    const runtime = { ...makeRuntime(), close: closeSpy };
    const bootstrapSpy = jest.fn(async (): Promise<BootstrappedAppContext> => runtime);

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <AppBootstrapProvider bootstrap={bootstrapSpy} initialLocale="en">
            <Text testID="boot-child-ok">READY</Text>
          </AppBootstrapProvider>,
        );
      });

      await act(async () => {
        tree.update(
          <AppBootstrapProvider bootstrap={() => bootstrapSpy()} initialLocale="en">
            <Text testID="boot-child-ok">READY</Text>
          </AppBootstrapProvider>,
        );
      });

      expect(bootstrapSpy).toHaveBeenCalledTimes(1);
      expect(tree.root.findByProps({ testID: 'boot-child-ok' }).props.children).toBe('READY');
    } finally {
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('AppBootstrapProvider settles in fail-closed error state without looping on bootstrap failure (B-005)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const bootstrapSpy = jest.fn(async () => {
      throw new PersistenceError('SQLCIPHER_WRONG_KEY', 'wrong key');
    });

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <AppBootstrapProvider bootstrap={bootstrapSpy} initialLocale="en">
            <></>
          </AppBootstrapProvider>,
        );
      });

      expect(bootstrapSpy).toHaveBeenCalledTimes(1);
      expect(tree.root.findByProps({ testID: 'app-bootstrap-error' })).toBeDefined();
      expect(tree.root.findByProps({ testID: 'bootstrap-error-code' }).props.children.join('')).toContain(
        'SQLCIPHER_WRONG_KEY',
      );
    } finally {
      errorSpy.mockRestore();
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
  });
});
