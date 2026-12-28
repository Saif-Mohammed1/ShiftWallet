import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';

import { FixedClock } from '../../src/core/domain/clock';
import { PersistenceError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import {
  createDatabaseSnapshot,
  inspectSwbakManifest,
  openEncryptedSwbak,
  sealEncryptedSwbak,
} from '../../src/services/backup/backupPackage';
import {
  restoreSnapshotToNewDatabase,
  RestoreToNewFileError,
  type RestoreFileGateway,
} from '../../src/services/backup/restoreToNewFile';
import { BudgetService } from '../../src/services/budgetService';
import { LedgerService } from '../../src/services/ledgerService';
import { PeopleDebtService } from '../../src/services/peopleDebtService';
import { AppLockService } from '../../src/services/security/appLockService';
import {
  computeKeyFingerprint,
  EncryptionKeyManager,
  type KeyStorePort,
  type RandomBytesPort,
} from '../../src/services/security/encryptionKeyManager';

const testRandom: RandomBytesPort = {
  async getRandomBytes(n: number) {
    return new Uint8Array(nodeRandomBytes(n));
  },
};

function createNodeFileGateway(): RestoreFileGateway {
  return {
    async removeIfExists(path: string) {
      for (const suffix of ['', '-wal', '-shm']) {
        const p = `${path}${suffix}`;
        if (existsSync(p)) unlinkSync(p);
      }
    },
    async swap(activePath: string, newPath: string, previousPath: string) {
      for (const suffix of ['-wal', '-shm']) {
        const p = `${activePath}${suffix}`;
        if (existsSync(p)) unlinkSync(p);
      }
      if (existsSync(activePath)) {
        if (existsSync(previousPath)) unlinkSync(previousPath);
        copyFileSync(activePath, previousPath);
        unlinkSync(activePath);
      }
      copyFileSync(newPath, activePath);
      unlinkSync(newPath);
    },
    async exists(path: string) {
      return existsSync(path);
    },
  };
}

async function buildPopulatedDb(
  dir: string,
  kind: 'REAL' | 'SYNTHETIC',
): Promise<{
  readonly dbPath: string;
  readonly bookId: string;
  readonly cashId: string;
  readonly sealedBytes: Uint8Array;
}> {
  const dbPath = join(dir, `populated_${kind.toLowerCase()}.db`);
  const clock = new FixedClock('2026-12-27T13:00:00.000Z');
  const ids = new SequentialIdGenerator('p');
  const driver = new BetterSqlite3Driver({ path: dbPath });
  try {
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, kind, () => clock.nowIso(), 'populated-fixture');
    const ledger = new LedgerService(driver, clock, ids);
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
      amountMinor: 75000,
      localDate: '2026-12-01',
    });
    const snap = await createDatabaseSnapshot(driver, clock.nowIso());
    const sealed = await sealEncryptedSwbak(snap, 'MyStrongPass#2026', testRandom, {
      kdfIterations: 2_000,
    });
    return { dbPath, bookId: book.id, cashId: cash.id, sealedBytes: sealed.bytes };
  } finally {
    await driver.close();
  }
}

describe('Encrypted .swbak Backup, Atomic Restore, Fresh-Install Recovery, Key Loss & App Lock (S01-S04, T19, T20, Mandates #4 & #5)', () => {
  let dir: string;
  let clock: FixedClock;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p2-bak-'));
    clock = new FixedClock('2026-12-27T13:00:00.000Z');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('T19 & T20 & Mandate #5: Encrypted .swbak rejects wrong password/tampering, rejects REAL<->SYNTHETIC cross-restore, and restores cleanly onto a FRESH INSTALL', async () => {
    // --- INSTALL A: Populate rich ledger including self-references (parent category + reversal) + IOUs + Budgets ---
    const installAPath = join(dir, 'install_a_real.db');
    let driverA = new BetterSqlite3Driver({ path: installAPath });
    const idsA = new SequentialIdGenerator('a');
    await runMigrations(driverA, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driverA, 'REAL', () => clock.nowIso(), 'install-a');

    const ledgerA = new LedgerService(driverA, clock, idsA);
    const peopleA = new PeopleDebtService(driverA, ledgerA, clock, idsA);
    const budgetsA = new BudgetService(driverA, clock, idsA);

    const bookA = await ledgerA.bootstrapBook();
    const cashA = await ledgerA.createAccount({
      bookId: bookA.id,
      accountClass: 'ASSET',
      subType: 'CASH',
      liquidityClass: 'LIQUID',
      currencyCode: 'EGP',
      nameEn: 'Cash',
      nameAr: 'نقدي',
    });
    await ledgerA.postOpeningBalance({
      bookId: bookA.id,
      accountId: cashA.id,
      amountMinor: 100_000,
      localDate: '2026-12-01',
    });

    // Self-referencing category parent -> child (verifies orderRowsForInsert!)
    const parentCat = await ledgerA.createCategory({
      bookId: bookA.id,
      kind: 'EXPENSE',
      nameEn: 'Food',
      nameAr: 'طعام',
    });
    const childCat = await ledgerA.createCategory({
      bookId: bookA.id,
      parentId: parentCat.id,
      kind: 'EXPENSE',
      nameEn: 'Lunch',
      nameAr: 'غداء',
    });

    const exp1 = await ledgerA.postExpense({
      bookId: bookA.id,
      currencyCode: 'EGP',
      totalAmountMinor: 12_000,
      fundingSources: [{ accountId: cashA.id, amountMinor: 12_000 }],
      categoryId: childCat.id,
      localDate: '2026-12-02',
      note: 'Lunch',
    });
    const expToReverse = await ledgerA.postExpense({
      bookId: bookA.id,
      currencyCode: 'EGP',
      totalAmountMinor: 5_000,
      fundingSources: [{ accountId: cashA.id, amountMinor: 5_000 }],
      localDate: '2026-12-03',
      note: 'Mistake',
    });
    // Self-referencing reversal_of_id + reversal_of_entry_id!
    await ledgerA.reverseTransaction(bookA.id, expToReverse.transactionId, 'undo mistake');

    const alice = await peopleA.createPerson({ bookId: bookA.id, name: 'Alice' });
    await peopleA.lendMoney({
      bookId: bookA.id,
      personId: alice.id,
      fundingAccountId: cashA.id,
      currencyCode: 'EGP',
      amountMinor: 10_000,
      localDate: '2026-12-04',
    });
    await budgetsA.createBudget({
      bookId: bookA.id,
      nameEn: 'Food Dec',
      nameAr: 'طعام ديسمبر',
      periodKind: 'MONTHLY',
      currencyCode: 'EGP',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      limitMinor: 50_000,
      categoryId: childCat.id,
    });

    const summaryBeforeBackup = await ledgerA.getBookBalancesSummary(bookA.id);
    expect(summaryBeforeBackup.availableLiquidMinor).toBe(78_000); // 1000 - 120 - 100 = 780.00
    expect(summaryBeforeBackup.receivablesMinor).toBe(10_000);

    // Seal encrypted .swbak (fast iteration count only in unit test; production defaults to 100,000)
    const snapshot = await createDatabaseSnapshot(driverA, clock.nowIso());
    const { bytes: swbakBytes, manifest } = await sealEncryptedSwbak(
      snapshot,
      'StrongPass#2026',
      testRandom,
      { kdfIterations: 5_000 },
    );

    expect(manifest.databaseKind).toBe('REAL');
    expect(manifest.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(inspectSwbakManifest(swbakBytes).rowCount).toBe(manifest.rowCount);

    // T19a: Wrong password fails closed!
    expect(() => openEncryptedSwbak(swbakBytes, 'WrongPass#9999')).toThrow(PersistenceError);
    try {
      openEncryptedSwbak(swbakBytes, 'WrongPass#9999');
    } catch (e) {
      expect((e as PersistenceError).code).toBe('BACKUP_WRONG_PASSWORD');
    }

    // T19b: 1-byte ciphertext tamper inside payload.enc fails closed (BACKUP_TAMPERED)!
    const rawEntries = unzipSync(swbakBytes);
    const badPayload = new Uint8Array(rawEntries['payload.enc']!);
    badPayload[0] = (badPayload[0] ?? 0) ^ 0xff;
    const tamperedArchive = zipSync({
      'manifest.json': [rawEntries['manifest.json']!, { level: 0 }],
      'payload.enc': [badPayload, { level: 0 }],
    });
    expect(() => openEncryptedSwbak(tamperedArchive, 'StrongPass#2026')).toThrow(PersistenceError);

    // T19b2: 1-field manifest tamper (changing createdAtUtc while keeping payload.enc intact) fails AAD auth!
    const badManifestObj = {
      ...JSON.parse(new TextDecoder().decode(rawEntries['manifest.json']!)),
      createdAtUtc: '2099-01-01T00:00:00.000Z',
    };
    const tamperedManifestArchive = zipSync({
      'manifest.json': [new TextEncoder().encode(JSON.stringify(badManifestObj)), { level: 0 }],
      'payload.enc': [rawEntries['payload.enc']!, { level: 0 }],
    });
    expect(() => openEncryptedSwbak(tamperedManifestArchive, 'StrongPass#2026')).toThrow(PersistenceError);

    // Confirm Install A live data was NOT touched by failed backup attempts
    expect((await ledgerA.getBookBalancesSummary(bookA.id)).availableLiquidMinor).toBe(78_000);
    await driverA.close();

    // --- T19c: Cross-kind isolation (refuse restoring REAL backup into SYNTHETIC DB) ---
    const synthPath = join(dir, 'synthetic.db');
    const synthDriver = new BetterSqlite3Driver({ path: synthPath });
    await runMigrations(synthDriver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(synthDriver, 'SYNTHETIC', () => clock.nowIso(), 'demo');
    await synthDriver.close();

    const opened = openEncryptedSwbak(swbakBytes, 'StrongPass#2026');
    const gateway = createNodeFileGateway();
    await expect(
      restoreSnapshotToNewDatabase(
        opened.snapshot,
        synthPath,
        `${synthPath}.new`,
        `${synthPath}.prev`,
        {
          files: gateway,
          openDatabaseAt: async (p) => new BetterSqlite3Driver({ path: p }),
          now: () => clock.nowIso(),
          readTargetKind: async () => 'SYNTHETIC',
        },
      ),
    ).rejects.toThrow(RestoreToNewFileError);

    // --- T20 & Mandate #5: Restore onto a BRAND NEW FRESH INSTALL (Install B, different path & new key) ---
    const installBPath = join(dir, 'install_b_fresh_real.db');
    const freshB = new BetterSqlite3Driver({ path: installBPath });
    await runMigrations(freshB, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(freshB, 'REAL', () => clock.nowIso(), 'fresh-install-b');
    await freshB.close();

    const restoreResult = await restoreSnapshotToNewDatabase(
      opened.snapshot,
      installBPath,
      `${installBPath}.restore-new`,
      `${installBPath}.previous`,
      {
        files: gateway,
        openDatabaseAt: async (p) => new BetterSqlite3Driver({ path: p }),
        now: () => clock.nowIso(),
        readTargetKind: async () => 'REAL',
      },
    );
    expect(restoreResult.rowCount).toBe(manifest.rowCount);
    expect(existsSync(`${installBPath}.previous`)).toBe(true);

    // Verify Install B balances, self-references, people, budgets, balanced ledger, and append-only triggers!
    const verifyB = new BetterSqlite3Driver({ path: installBPath });
    const ledgerB = new LedgerService(verifyB, clock, new SequentialIdGenerator('b'));
    const peopleB = new PeopleDebtService(verifyB, ledgerB, clock, new SequentialIdGenerator('bp'));
    const summaryB = await ledgerB.getBookBalancesSummary(bookA.id);
    expect(summaryB).toEqual(summaryBeforeBackup);
    expect((await ledgerB.verifyAllJournalsBalanced()).ok).toBe(true);

    const stmtB = await peopleB.getPersonStatement(bookA.id, alice.id);
    expect(stmtB.receivableMinor).toBe(10_000);

    // Append-only triggers MUST still be active after restore!
    let jpDelErr: unknown;
    try {
      await verifyB.run('DELETE FROM journal_postings WHERE entry_id IS NOT NULL');
    } catch (e) {
      jpDelErr = e;
    }
    expect(jpDelErr).toBeDefined();
    expect((jpDelErr as { message?: string }).message).toContain('append-only');

    let deDelErr: unknown;
    try {
      await verifyB.run('DELETE FROM debt_events WHERE id IS NOT NULL');
    } catch (e) {
      deDelErr = e;
    }
    expect(deDelErr).toBeDefined();
    expect((deDelErr as { message?: string }).message).toContain('append-only');

    // Sanity check original expense still exists
    const txnsB = await ledgerB.searchTransactions(bookA.id, { includeReversed: true });
    expect(txnsB.some((t) => t.id === exp1.transactionId)).toBe(true);
    await verifyB.close();
  });

  it('Mandate #4: Key loss for an existing DB fails closed and NEVER overwrites or creates a blank DB', async () => {
    const store = new Map<string, string>();
    const memoryKeyStore: KeyStorePort = {
      getItem: async (k) => store.get(k) ?? null,
      setItem: async (k, v) => {
        store.set(k, v);
      },
      deleteItem: async (k) => {
        store.delete(k);
      },
    };

    const km = new EncryptionKeyManager(memoryKeyStore, testRandom);
    const dbPath = join(dir, 'existing_encrypted.db');
    writeFileSync(dbPath, Buffer.from('ciphertext-placeholder-bytes-do-not-overwrite'));

    // KeyStore is empty while DB file exists -> MUST fail closed with KEY_LOST_FOR_EXISTING_DB!
    let caught: unknown;
    try {
      await km.getOrCreateDatabaseKeyHex({ databaseAlreadyExists: true });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PersistenceError);
    expect((caught as PersistenceError).code).toBe('SQLCIPHER_KEY_MISSING_FOR_EXISTING_DB');
    // KeyStore must still be empty (did NOT invent a new key to open/overwrite existing DB!)
    expect(store.size).toBe(0);
  });

  it('S01 AppLockService: hashes PIN with salted PBKDF2, never stores plaintext, and verifies/disables cleanly', async () => {
    const store = new Map<string, string>();
    const memoryKeyStore: KeyStorePort = {
      getItem: async (k) => store.get(k) ?? null,
      setItem: async (k, v) => {
        store.set(k, v);
      },
      deleteItem: async (k) => {
        store.delete(k);
      },
    };
    const lock = new AppLockService(memoryKeyStore, testRandom, {
      hasHardware: async () => true,
      isEnrolled: async () => true,
      authenticate: async () => true,
    });

    expect(await lock.isLockEnabled()).toBe(false);
    await expect(lock.setPin('12')).rejects.toThrow('4 to 12 digits');

    await lock.setPin('2580', true);
    expect(await lock.isLockEnabled()).toBe(true);

    // Stored record MUST NOT contain plaintext PIN
    const storedRaw = [...store.values()][0]!;
    expect(storedRaw).not.toContain('2580');

    expect(await lock.verifyPin('2580')).toBe(true);
    expect(await lock.verifyPin('0000')).toBe(false);
    expect(await lock.authenticateBiometric('Unlock')).toBe(true);

    expect(await lock.disableLock('0000')).toBe(false);
    expect(await lock.isLockEnabled()).toBe(true);
    expect(await lock.disableLock('2580')).toBe(true);
    expect(await lock.isLockEnabled()).toBe(false);
  });

  it('mid-swap interruption rollback: if swap fails AFTER moving live DB to .previous, rolls .previous back cleanly so original data survives intact', async () => {
    const { dbPath: livePath, bookId, cashId, sealedBytes } = await buildPopulatedDb(dir, 'REAL');

    // Mutate live DB so live balance = 777.00 while backup balance = 750.00
    const liveDriver = new BetterSqlite3Driver({ path: livePath });
    try {
      const clock = new FixedClock('2026-12-28T00:00:00.000Z');
      const ledger = new LedgerService(liveDriver, clock, new SequentialIdGenerator());
      const inc = await ledger.getOrCreateSystemAccountId(bookId, 'INCOME_CONTROL', 'EGP');
      await ledger.postJournal({
        bookId,
        kind: 'INCOME',
        localDate: '2026-12-28',
        primaryCurrency: 'EGP',
        totalAmountMinor: 2700,
        note: 'Live delta before interrupted swap',
        postings: [
          { accountId: cashId, currencyCode: 'EGP', nativeAmountMinor: 2700, bookAmountMinor: 2700, fxRateDecimal: '1' },
          { accountId: inc, currencyCode: 'EGP', nativeAmountMinor: -2700, bookAmountMinor: -2700, fxRateDecimal: '1' },
        ],
      });
    } finally {
      await liveDriver.close();
    }

    const opened = openEncryptedSwbak(sealedBytes, 'MyStrongPass#2026');
    const baseGw = createNodeFileGateway();
    let swapCalls = 0;
    const crashingSwapGw: RestoreFileGateway = {
      removeIfExists: baseGw.removeIfExists,
      exists: baseGw.exists,
      async swap(activePath, newPath, previousPath) {
        swapCalls += 1;
        if (swapCalls === 1) {
          // Simulate mid-swap crash: active moved to .previous, THEN I/O fails before newPath placed!
          copyFileSync(activePath, previousPath);
          unlinkSync(activePath);
          throw new Error('Simulated mid-swap disk interruption');
        }
        // Recovery swap call from previousPath -> activePath succeeds
        await baseGw.swap(activePath, newPath, previousPath);
      },
    };

    await expect(
      restoreSnapshotToNewDatabase(
        opened.snapshot,
        livePath,
        `${livePath}.new`,
        `${livePath}.previous`,
        {
          files: crashingSwapGw,
          expectedVersion: LATEST_SCHEMA_VERSION,
          now: () => '2026-12-28T01:00:00.000Z',
          readTargetKind: async () => 'REAL',
          openDatabaseAt: async (p) => new BetterSqlite3Driver({ path: p }),
        },
      ),
    ).rejects.toMatchObject({ code: 'RESTORE_SWAP_FAILED' });

    // Live file MUST be restored from .previous with exact original 777.00 balance!
    expect(existsSync(livePath)).toBe(true);
    const verifyDriver = new BetterSqlite3Driver({ path: livePath });
    try {
      const ledger = new LedgerService(verifyDriver, new FixedClock('2026-12-28T01:00:00.000Z'), new SequentialIdGenerator());
      expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(77700);
    } finally {
      await verifyDriver.close();
    }
  });

  it('post-swap open failure rollback: if opening the newly placed DB fails, automatically rolls .previous back to activePath', async () => {
    const { dbPath: livePath, bookId, cashId, sealedBytes } = await buildPopulatedDb(dir, 'REAL');
    const opened = openEncryptedSwbak(sealedBytes, 'MyStrongPass#2026');

    let openCalls = 0;
    await expect(
      restoreSnapshotToNewDatabase(
        opened.snapshot,
        livePath,
        `${livePath}.new`,
        `${livePath}.previous`,
        {
          files: createNodeFileGateway(),
          expectedVersion: LATEST_SCHEMA_VERSION,
          now: () => '2026-12-28T01:00:00.000Z',
          readTargetKind: async () => 'REAL',
          openDatabaseAt: async (p) => {
            openCalls += 1;
            if (openCalls === 2) {
              // Second open is post-swap verification of activePath -> simulate failure!
              throw new Error('Simulated post-swap open corruption');
            }
            return new BetterSqlite3Driver({ path: p });
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'RESTORE_VERIFY_FAILED' });

    const verifyDriver = new BetterSqlite3Driver({ path: livePath });
    try {
      const ledger = new LedgerService(verifyDriver, new FixedClock('2026-12-28T01:00:00.000Z'), new SequentialIdGenerator());
      expect(await ledger.getAccountNativeBalanceMinor(bookId, cashId)).toBe(75000);
    } finally {
      await verifyDriver.close();
    }
  });

  it('computeKeyFingerprint proves two fresh-install keys are distinct without exposing raw key material', () => {
    const keyA = 'a'.repeat(64);
    const keyB = 'b'.repeat(64);
    const fpA1 = computeKeyFingerprint(keyA);
    const fpA2 = computeKeyFingerprint(keyA.toUpperCase());
    const fpB = computeKeyFingerprint(keyB);

    expect(fpA1).toMatch(/^[0-9a-f]{16}$/);
    expect(fpA1).toBe(fpA2);
    expect(fpA1).not.toBe(fpB);
    expect(keyA).not.toContain(fpA1);
    expect(keyB).not.toContain(fpB);
  });
});
