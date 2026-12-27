import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import { FixedClock } from '../../src/core/domain/clock';
import { PersistenceError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { MIGRATIONS } from '../../src/data/migrations';
import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { DiagnosticsScreenRoute } from '../../src/features/settings/DiagnosticsScreenRoute';
import { AppBootstrapProvider } from '../../src/features/shell/AppContext';
import type { BootstrappedAppContext } from '../../src/platform/native/bootstrap';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';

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

describe('Real-SQLite Screen Route tests (Lessons 17 & 41): FinanceScreenRoute & DiagnosticsScreenRoute', () => {
  let dir: string;
  let dbPath: string;
  let driver: BetterSqlite3Driver;
  let clock: FixedClock;
  let ids: SequentialIdGenerator;
  let ledger: LedgerService;
  let bookId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sw-ui-real-'));
    dbPath = join(dir, 'shiftwallet_real.db');
    driver = new BetterSqlite3Driver({ path: dbPath });
    clock = new FixedClock('2026-12-27T11:00:00.000Z');
    ids = new SequentialIdGenerator('ui');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'REAL', () => clock.nowIso(), 'ui-test');
    ledger = new LedgerService(driver, clock, ids);
    bookId = (await ledger.bootstrapBook()).id;
  });

  afterEach(async () => {
    await driver.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates an account with 1000 opening, posts 120 expense, and persists 880 across DB reopen', async () => {
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(<FinanceScreenRoute ledger={ledger} bookId={bookId} locale="en" />);
      });

      // Before any account exists, expense button MUST be disabled (Lesson 41 guard)
      let disabledErr: unknown;
      try {
        await pressControl(tree.root, 'finance-post-expense-btn');
      } catch (err) {
        disabledErr = err;
      }
      expect((disabledErr as Error).message).toContain('Refused to press disabled control');

      // Type Cash + 1000 opening balance and press Save Account
      await act(async () => {
        tree.root.findByProps({ testID: 'finance-account-name-input' }).props.onChangeText('Cash');
        tree.root.findByProps({ testID: 'finance-opening-balance-input' }).props.onChangeText('1000');
      });
      await pressControl(tree.root, 'finance-create-account-btn');

      expect(tree.root.findByProps({ testID: 'finance-available-liquid' }).props.children).toBe('1,000.00 EGP');

      // Type 120 expense and press Post Expense
      await act(async () => {
        tree.root.findByProps({ testID: 'finance-expense-amount-input' }).props.onChangeText('120');
      });
      await pressControl(tree.root, 'finance-post-expense-btn');

      expect(tree.root.findByProps({ testID: 'finance-available-liquid' }).props.children).toBe('880.00 EGP');
      expect(tree.root.findByProps({ testID: 'finance-feedback-ok' })).toBeDefined();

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

  it('DiagnosticsScreenRoute runs live verification and renders PASS badges when SQLCipher & ledger verify', async () => {
    const runtime: BootstrappedAppContext = {
      kind: 'REAL',
      dbPath,
      resolvedFilePath: dbPath,
      cipherVersion: '4.6.1 community',
      driver: driver as unknown as BootstrappedAppContext['driver'],
      ledger,
      bookId,
      verifyEncryptionAtRest: async () => ({
        cipherVersion: '4.6.1 community',
        headerIsCiphertext: true,
        wrongKeyRefused: true,
        wrongKeyErrorCode: 'SQLCIPHER_WRONG_KEY',
        integrityOk: true,
        foreignKeysOk: true,
        resolvedFilePath: dbPath,
      }),
      close: () => driver.close(),
    };

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(<DiagnosticsScreenRoute runtime={runtime} locale="en" />);
      });
      expect(tree.root.findByProps({ testID: 'diag-cipher-version' }).props.children).toBe('4.6.1 community');
      await pressControl(tree.root, 'diag-run-security-check');

      expect(tree.root.findByProps({ testID: 'diag-verdict-pass' })).toBeDefined();
      expect(tree.root.findByProps({ testID: 'diag-header-encrypted' })).toBeDefined();
      expect(tree.root.findByProps({ testID: 'diag-wrong-key-pass' })).toBeDefined();
      expect(tree.root.findByProps({ testID: 'diag-ledger-balanced-pass' })).toBeDefined();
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
    const bootstrapSpy = jest.fn(
      async (): Promise<BootstrappedAppContext> => ({
        kind: 'REAL',
        dbPath,
        resolvedFilePath: dbPath,
        cipherVersion: '4.6.1 community',
        driver: driver as unknown as BootstrappedAppContext['driver'],
        ledger,
        bookId,
        verifyEncryptionAtRest: async () => ({
          cipherVersion: '4.6.1 community',
          headerIsCiphertext: true,
          wrongKeyRefused: true,
          wrongKeyErrorCode: 'SQLCIPHER_WRONG_KEY',
          integrityOk: true,
          foreignKeysOk: true,
          resolvedFilePath: dbPath,
        }),
        close: closeSpy,
      }),
    );

    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <AppBootstrapProvider bootstrap={bootstrapSpy} initialLocale="en">
            <Text testID="boot-child-ok">READY</Text>
          </AppBootstrapProvider>,
        );
      });

      // Re-render with a fresh inline wrapper closure (simulating parent re-render)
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
