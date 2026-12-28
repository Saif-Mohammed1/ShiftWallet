import type { SQLiteDatabase } from 'expo-sqlite';

import { ExpoSqliteDriver } from '../../src/platform/native/expoSqliteDriver';

describe('ExpoSqliteDriver: B-003 SQLCipher keyed-connection transaction & queue safety', () => {
  function createMockNativeDb() {
    const calls: string[] = [];
    let failOnRun = false;

    const db = {
      execAsync: jest.fn(async (sql: string) => {
        calls.push(`exec:${sql}`);
      }),
      runAsync: jest.fn(async (sql: string) => {
        calls.push(`run:${sql}`);
        if (failOnRun && sql.includes('FAIL_ME')) {
          throw new Error('simulated write error');
        }
        return { changes: 1, lastInsertRowId: 1 };
      }),
      getFirstAsync: jest.fn(async (sql: string) => {
        calls.push(`get:${sql}`);
        return { ok: 1 };
      }),
      getAllAsync: jest.fn(async (sql: string) => {
        calls.push(`all:${sql}`);
        return [{ id: 1 }];
      }),
      closeAsync: jest.fn(async () => {
        calls.push('close');
      }),
      // Poisoned spy: MUST NEVER be called because expo-sqlite opens an unkeyed connection (B-003).
      withExclusiveTransactionAsync: jest.fn(async () => {
        throw new Error('B-003 REGRESSION: withExclusiveTransactionAsync must never be called');
      }),
    };

    return {
      db: db as unknown as SQLiteDatabase,
      spies: db,
      calls,
      setFailOnRun: (v: boolean) => {
        failOnRun = v;
      },
    };
  }

  it('commits transactions on the keyed connection via BEGIN IMMEDIATE / COMMIT and never calls withExclusiveTransactionAsync', async () => {
    const { db, spies, calls } = createMockNativeDb();
    const driver = new ExpoSqliteDriver(db);

    const out = await driver.transaction(async (tx) => {
      await tx.run('INSERT INTO test VALUES (?)', ['a']);
      const row = await tx.get<{ ok: number }>('SELECT 1 AS ok');
      return row?.ok ?? 0;
    });

    expect(out).toBe(1);
    expect(spies.withExclusiveTransactionAsync).not.toHaveBeenCalled();
    expect(calls).toEqual([
      'exec:BEGIN IMMEDIATE',
      'run:INSERT INTO test VALUES (?)',
      'get:SELECT 1 AS ok',
      'exec:COMMIT',
    ]);
  });

  it('rolls back cleanly on error and keeps the queue operational for subsequent queries', async () => {
    const { db, calls, setFailOnRun } = createMockNativeDb();
    setFailOnRun(true);
    const driver = new ExpoSqliteDriver(db);

    await expect(
      driver.transaction(async (tx) => {
        await tx.run('INSERT INTO test VALUES (?)', ['ok']);
        await tx.run('FAIL_ME');
      }),
    ).rejects.toThrow('simulated write error');

    const after = await driver.get<{ ok: number }>('SELECT 1 AS ok');
    expect(after?.ok).toBe(1);
    expect(calls).toEqual([
      'exec:BEGIN IMMEDIATE',
      'run:INSERT INTO test VALUES (?)',
      'run:FAIL_ME',
      'exec:ROLLBACK',
      'get:SELECT 1 AS ok',
    ]);
  });

  it('serializes concurrent non-transactional queries so they never interleave inside an active transaction', async () => {
    const { db, calls } = createMockNativeDb();
    const driver = new ExpoSqliteDriver(db);

    let releaseTx!: () => void;
    const txGate = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });

    const pTx = driver.transaction(async (tx) => {
      await tx.run('TX_STEP_1');
      await txGate;
      await tx.run('TX_STEP_2');
    });

    // Issue a standalone read while transaction is paused mid-flight
    const pRead = driver.get('OUTSIDE_READ');

    // Allow microtasks to settle, verify OUTSIDE_READ has NOT interleaved
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(['exec:BEGIN IMMEDIATE', 'run:TX_STEP_1']);

    releaseTx();
    await Promise.all([pTx, pRead]);

    expect(calls).toEqual([
      'exec:BEGIN IMMEDIATE',
      'run:TX_STEP_1',
      'run:TX_STEP_2',
      'exec:COMMIT',
      'get:OUTSIDE_READ',
    ]);
  });

  it('serializes two concurrent transactions so postings from TX1 finish before TX2 begins (Mandate #2)', async () => {
    const { db, calls } = createMockNativeDb();
    const driver = new ExpoSqliteDriver(db);

    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const tx1 = driver.transaction(async (tx) => {
      await tx.run('POSTING_1_DEBIT');
      await gate;
      await tx.run('POSTING_1_CREDIT');
    });

    const tx2 = driver.transaction(async (tx) => {
      await tx.run('POSTING_2_DEBIT');
      await tx.run('POSTING_2_CREDIT');
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(['exec:BEGIN IMMEDIATE', 'run:POSTING_1_DEBIT']);

    releaseFirst();
    await Promise.all([tx1, tx2]);

    expect(calls).toEqual([
      'exec:BEGIN IMMEDIATE',
      'run:POSTING_1_DEBIT',
      'run:POSTING_1_CREDIT',
      'exec:COMMIT',
      'exec:BEGIN IMMEDIATE',
      'run:POSTING_2_DEBIT',
      'run:POSTING_2_CREDIT',
      'exec:COMMIT',
    ]);
  });

  it('fails closed with DATABASE_CLOSED if queried after close()', async () => {
    const { db } = createMockNativeDb();
    const driver = new ExpoSqliteDriver(db);
    await driver.close();
    await expect(driver.get('SELECT 1')).rejects.toThrow('closed database handle');
  });
});
