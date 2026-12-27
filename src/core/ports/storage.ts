/**
 * The only storage contract the domain and repositories know about.
 * Native SQLite (expo-sqlite) and the Node test SQLite driver (better-sqlite3)
 * both implement this interface so migrations, triggers, and ledger invariants
 * are verified against real SQLite without mocks.
 */

export type SqlValue = string | number | null;

export interface SqlRunResult {
  readonly rowsAffected: number;
}

export interface SqlExecutor {
  run(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult>;
  get<T>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
}

export interface SqlDriver extends SqlExecutor {
  /** Multi-statement script: pragmas and maintenance. */
  execute(sql: string): Promise<void>;
  /** Exclusive atomic transaction; callback receives a scoped executor. */
  transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
