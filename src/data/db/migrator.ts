import { PersistenceError } from '../../core/domain/errors';
import type { SqlDriver } from '../../core/ports/storage';
import type { DatabaseKind } from '../../platform/native/databaseNames';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: readonly string[];
  readonly down: readonly string[];
}

export interface MigrationResult {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly applied: readonly number[];
}

/**
 * Deterministic SQL fingerprint (FNV-1a 64-bit split across two 32-bit lanes,
 * pure TypeScript with zero native crypto dependency so it runs identically
 * in Node and Hermes).
 */
export function checksumOf(statements: readonly string[]): string {
  const source = statements.join('\n--\n');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let index = 0; index < source.length; index += 1) {
    const ch = source.charCodeAt(index);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + index;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

interface AppliedMigrationRow {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

export async function verifyAppliedMigrations(
  driver: SqlDriver,
  migrations: readonly Migration[],
): Promise<void> {
  const table = await driver.get<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migration'",
  );
  if (!table) return;

  const applied = await driver.all<AppliedMigrationRow>(
    'SELECT version, name, checksum FROM schema_migration ORDER BY version',
  );

  for (const row of applied) {
    const migration = migrations.find((candidate) => candidate.version === row.version);
    if (!migration) {
      throw new PersistenceError(
        'MIGRATION_CHECKSUM_MISMATCH',
        `Database has migration ${row.version} (${row.name}) not present in this build`,
      );
    }
    const expected = checksumOf(migration.up);
    if (expected !== row.checksum) {
      throw new PersistenceError(
        'MIGRATION_CHECKSUM_MISMATCH',
        `Migration ${row.version} (${row.name}) checksum mismatch: ledger ${row.checksum}, build ${expected}`,
      );
    }
  }
}

export async function getUserVersion(driver: SqlDriver): Promise<number> {
  const row = await driver.get<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

/**
 * Applies pending migrations atomically with an injected clock so fixture builds
 * are byte-reproducible (Engineering Lesson 42 / B-147).
 */
export async function runMigrations(
  driver: SqlDriver,
  migrations: readonly Migration[],
  now: () => string = () => new Date().toISOString(),
): Promise<MigrationResult> {
  const ordered = [...migrations].sort((left, right) => left.version - right.version);
  await verifyAppliedMigrations(driver, ordered);
  const fromVersion = await getUserVersion(driver);
  const applied: number[] = [];

  for (const migration of ordered) {
    if (migration.version <= fromVersion) continue;
    await driver.transaction(async (tx) => {
      for (const statement of migration.up) {
        await tx.run(statement);
      }
      await tx.run(`PRAGMA user_version = ${migration.version}`);
      await tx.run(
        'INSERT INTO schema_migration (version, name, checksum, applied_at_utc) VALUES (?, ?, ?, ?)',
        [migration.version, migration.name, checksumOf(migration.up), now()],
      );
    });
    applied.push(migration.version);
  }

  return Object.freeze({
    fromVersion,
    toVersion: applied.length > 0 ? (applied[applied.length - 1] ?? fromVersion) : fromVersion,
    applied: Object.freeze(applied),
  });
}

/**
 * Initializes and/or validates the immutable `database_identity` singleton row
 * so REAL and SYNTHETIC databases can never cross (ADR-007).
 */
export async function ensureDatabaseIdentity(
  driver: SqlDriver,
  expectedKind: DatabaseKind,
  now: () => string,
  originNote = 'initialized',
): Promise<void> {
  const existing = await driver.get<{ kind: DatabaseKind }>(
    'SELECT kind FROM database_identity WHERE id = 1',
  );
  if (!existing) {
    await driver.run(
      `INSERT INTO database_identity (id, kind, app_schema_family, created_at_utc, origin_note)
       VALUES (1, ?, 'shiftwallet-v1', ?, ?)`,
      [expectedKind, now(), originNote],
    );
    return;
  }
  if (existing.kind !== expectedKind) {
    throw new PersistenceError(
      'DATABASE_KIND_MISMATCH',
      `Database identity is ${existing.kind}, expected ${expectedKind}`,
    );
  }
}

export async function readDatabaseKind(driver: SqlDriver): Promise<DatabaseKind | null> {
  const table = await driver.get<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'database_identity'",
  );
  if (!table) return null;
  const row = await driver.get<{ kind: DatabaseKind }>(
    'SELECT kind FROM database_identity WHERE id = 1',
  );
  return row?.kind ?? null;
}

/**
 * Reverses migrations in tests to verify clean rollback. Never called in production app runtime.
 */
export async function rollbackTo(
  driver: SqlDriver,
  migrations: readonly Migration[],
  targetVersion: number,
): Promise<number> {
  const ordered = [...migrations].sort((left, right) => right.version - left.version);
  const fromVersion = await getUserVersion(driver);

  for (const migration of ordered) {
    if (migration.version <= targetVersion) continue;
    if (migration.version > fromVersion) continue;
    await driver.transaction(async (tx) => {
      for (const statement of migration.down) {
        await tx.run(statement);
      }
      await tx.run(`PRAGMA user_version = ${targetVersion}`);
    });
  }

  return getUserVersion(driver);
}
