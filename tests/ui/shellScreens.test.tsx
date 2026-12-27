import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import renderer, { act } from 'react-test-renderer';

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
import type { BootstrappedAppContext } from '../../src/platform/native/bootstrap';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import { LedgerService } from '../../src/services/ledgerService';

describe('All 5 tab routes mount cleanly with stable testIDs over AppBootstrapProvider', () => {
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
    const book = await ledger.bootstrapBook();
    runtime = {
      kind: 'REAL',
      dbPath,
      resolvedFilePath: dbPath,
      cipherVersion: '4.6.1 community',
      driver: driver as unknown as BootstrappedAppContext['driver'],
      ledger,
      bookId: book.id,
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
});
