import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

import type { SqlDriver, SqlExecutor, SqlRunResult, SqlValue } from '../../core/ports/storage';

function bind(params: readonly SqlValue[]): SQLiteBindValue[] {
  return params.map((value) => value as SQLiteBindValue);
}

/**
 * Native SQLite adapter over `expo-sqlite`.
 *
 * IMPORTANT (B-003 / SQLCipher):
 * `expo-sqlite`'s `withExclusiveTransactionAsync` spawns a brand-new native connection
 * (`Transaction.createAsync` with `useNewConnection: true`) WITHOUT `PRAGMA key` and WITHOUT
 * `PRAGMA foreign_keys = ON`. On a SQLCipher-encrypted database that fails immediately with
 * `file is not a database`.
 *
 * Instead, this driver serializes EVERY operation (`execute`, `run`, `get`, `all`,
 * `transaction`, `close`) through a single promise queue and runs `BEGIN IMMEDIATE` /
 * `COMMIT` / `ROLLBACK` directly on the already-keyed `this.db` handle, guaranteeing
 * atomicity, zero statement interleaving, active SQLCipher encryption, and active FKs.
 */
export class ExpoSqliteDriver implements SqlDriver {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: SQLiteDatabase) {}

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const started = this.queue.then(work, work);
    this.queue = started.then(
      () => undefined,
      () => undefined,
    );
    return started;
  }

  execute(sql: string): Promise<void> {
    return this.enqueue(async () => {
      await this.db.execAsync(sql);
    });
  }

  run(sql: string, params: readonly SqlValue[] = []): Promise<SqlRunResult> {
    return this.enqueue(async () => {
      const result = await this.db.runAsync(sql, bind(params));
      return { rowsAffected: result.changes };
    });
  }

  get<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
    return this.enqueue(async () => {
      const row = await this.db.getFirstAsync<T>(sql, bind(params));
      return row ?? undefined;
    });
  }

  all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    return this.enqueue(() => this.db.getAllAsync<T>(sql, bind(params)));
  }

  transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.db.execAsync('BEGIN IMMEDIATE');
      try {
        const result = await work(this.executorFor(this.db));
        await this.db.execAsync('COMMIT');
        return result;
      } catch (error) {
        try {
          await this.db.execAsync('ROLLBACK');
        } catch {
          // Preserve original error if SQLite already rolled back.
        }
        throw error;
      }
    });
  }

  private executorFor(database: SQLiteDatabase): SqlExecutor {
    return {
      run: async (sql: string, params: readonly SqlValue[] = []) => {
        const result = await database.runAsync(sql, bind(params));
        return { rowsAffected: result.changes };
      },
      get: async <Row>(sql: string, params: readonly SqlValue[] = []) => {
        const row = await database.getFirstAsync<Row>(sql, bind(params));
        return row ?? undefined;
      },
      all: <Row>(sql: string, params: readonly SqlValue[] = []) =>
        database.getAllAsync<Row>(sql, bind(params)),
    };
  }

  close(): Promise<void> {
    return this.enqueue(() => this.db.closeAsync());
  }
}
