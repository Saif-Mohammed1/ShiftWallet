import Database from 'better-sqlite3';

import type { SqlDriver, SqlExecutor, SqlRunResult, SqlValue } from '../../core/ports/storage';

export interface BetterSqlite3DriverOptions {
  readonly path: string;
}

/**
 * Real SQLite test driver backed by `better-sqlite3` for Node/Jest tests.
 * Never imported by app runtime code. Enables WAL and foreign_keys = ON to mirror Android.
 */
export class BetterSqlite3Driver implements SqlDriver {
  private readonly db: Database.Database;
  private savepointDepth = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: BetterSqlite3DriverOptions) {
    this.db = new Database(options.path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
  }

  async execute(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<SqlRunResult> {
    const result = this.db.prepare(sql).run(...params);
    return { rowsAffected: result.changes };
  }

  async get<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
    const row = this.db.prepare(sql).get(...params);
    return row as T | undefined;
  }

  async all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }

  async transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const name = `sp_${this.savepointDepth}`;
      this.savepointDepth += 1;
      this.db.exec(`SAVEPOINT ${name}`);
      try {
        const result = await work(this.executor());
        this.db.exec(`RELEASE ${name}`);
        return result;
      } catch (error) {
        this.db.exec(`ROLLBACK TO ${name}`);
        this.db.exec(`RELEASE ${name}`);
        throw error;
      } finally {
        this.savepointDepth -= 1;
      }
    };

    const started = this.queue.then(run, run);
    this.queue = started.then(
      () => undefined,
      () => undefined,
    );
    return started;
  }

  async close(): Promise<void> {
    this.db.close();
  }

  private executor(): SqlExecutor {
    return {
      run: (sql, params = []) => this.run(sql, params),
      get: <T>(sql: string, params: readonly SqlValue[] = []) => this.get<T>(sql, params),
      all: <T>(sql: string, params: readonly SqlValue[] = []) => this.all<T>(sql, params),
    };
  }
}
