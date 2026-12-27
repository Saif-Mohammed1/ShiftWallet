import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

import type { SqlDriver, SqlExecutor, SqlRunResult, SqlValue } from '../../core/ports/storage';

function bind(params: readonly SqlValue[]): SQLiteBindValue[] {
  return params.map((value) => value as SQLiteBindValue);
}

/**
 * Native SQLite adapter over `expo-sqlite`.
 * Serializes transactions via a promise queue and uses `withExclusiveTransactionAsync`
 * so concurrent callers never interleave statements inside one transaction.
 */
export class ExpoSqliteDriver implements SqlDriver {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: SQLiteDatabase) {}

  async execute(sql: string): Promise<void> {
    await this.db.execAsync(sql);
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<SqlRunResult> {
    const result = await this.db.runAsync(sql, bind(params));
    return { rowsAffected: result.changes };
  }

  async get<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
    const row = await this.db.getFirstAsync<T>(sql, bind(params));
    return row ?? undefined;
  }

  async all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    return this.db.getAllAsync<T>(sql, bind(params));
  }

  async transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      let result: T | undefined;
      let failure: unknown;
      const task = async (database: SQLiteDatabase): Promise<void> => {
        try {
          result = await work(this.executorFor(database));
        } catch (error) {
          failure = error;
          throw error;
        }
      };

      if (typeof this.db.withExclusiveTransactionAsync === 'function') {
        await this.db.withExclusiveTransactionAsync(task);
      } else {
        await this.db.withTransactionAsync(async () => {
          await task(this.db);
        });
      }

      if (failure !== undefined) throw failure;
      return result as T;
    };

    const started = this.queue.then(run, run);
    this.queue = started.then(
      () => undefined,
      () => undefined,
    );
    return started;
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

  async close(): Promise<void> {
    await this.db.closeAsync();
  }
}
