import type { SqlDriver, SqlValue } from '../../core/ports/storage';
import { ensureDatabaseIdentity, runMigrations } from '../../data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../data/migrations';
import type { DatabaseKind } from '../../platform/native/databaseNames';
import {
  assertValidSnapshot,
  computeTablesChecksumSha256,
  type DatabaseSnapshot,
  type SnapshotTable,
} from './backupPackage';

/**
 * Atomic Restore-to-New-File Engine (S04 / T19, T20, T64 — adapted from Language Notebook).
 *
 * Guarantees:
 * 1. Append-only triggers are NEVER disabled; restore writes into a fresh SQLCipher-encrypted file.
 * 2. Strict `REAL` <-> `SYNTHETIC` isolation: refuses cross-kind restore before touching disk.
 * 3. Topological FK table order (`orderForInsert`) + self-reference row order (`orderRowsForInsert`)
 *    with deferred-column cycle resolution so foreign keys stay ON at every step (B-128).
 * 4. Verifies `PRAGMA integrity_check` (before & after), required append-only triggers,
 *    `PRAGMA foreign_key_check`, exact row counts, SHA-256 checksum, AND balanced double-entry
 *    ledger invariant (`SUM(book_amount_minor) = 0` per journal entry) BEFORE swapping!
 * 5. Swaps atomically keeping `.previous` rollback copy and removing `-wal`/`-shm` sidecars
 *    (B-119 / B-133), then re-opens the placed file to re-verify checksum, FKs, and ledger balance;
 *    rolls back to `.previous` automatically if post-swap verification fails.
 */

export interface RestoreFileGateway {
  removeIfExists(path: string): Promise<void>;
  swap(activePath: string, newPath: string, previousPath: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export interface RestoreDeps {
  readonly files: RestoreFileGateway;
  readonly openDatabaseAt: (path: string) => Promise<SqlDriver>;
  readonly expectedVersion?: number;
  readonly now: () => string;
  readonly readTargetKind: () => Promise<DatabaseKind | null>;
}

export type RestoreFailureCode =
  | 'KIND_MISMATCH'
  | 'BACKUP_INVALID'
  | 'MIGRATION_FAILED'
  | 'INTEGRITY_CHECK_FAILED'
  | 'GUARDS_MISSING'
  | 'SCRATCH_NOT_EMPTY'
  | 'INSERT_FAILED'
  | 'FOREIGN_KEY_CHECK_FAILED'
  | 'ROW_COUNT_MISMATCH'
  | 'CHECKSUM_MISMATCH_AFTER_RESTORE'
  | 'LEDGER_UNBALANCED_AFTER_RESTORE'
  | 'RESTORE_SWAP_FAILED'
  | 'RESTORE_VERIFY_FAILED';

export class RestoreToNewFileError extends Error {
  readonly code: RestoreFailureCode;

  constructor(code: RestoreFailureCode, message: string) {
    super(message);
    this.name = 'RestoreToNewFileError';
    this.code = code;
  }
}

const REQUIRED_APPEND_ONLY_TRIGGERS: readonly string[] = [
  'prevent_database_identity_update',
  'prevent_database_identity_delete',
  'prevent_schema_migration_update',
  'prevent_schema_migration_delete',
  'prevent_journal_postings_update',
  'prevent_journal_postings_delete',
  'prevent_journal_entries_delete',
  'prevent_journal_entries_core_update',
  'prevent_audit_events_update',
  'prevent_audit_events_delete',
  'debt_events_no_update',
  'debt_events_no_delete',
  'pay_rate_versions_no_delete',
  'pay_period_adjustments_no_update',
  'pay_period_adjustments_no_delete',
  'pay_receipts_no_update',
  'pay_receipts_no_delete',
  'pay_allocations_no_update',
  'pay_allocations_no_delete',
  'circle_payouts_no_update',
  'circle_payouts_no_delete',
  'goal_contributions_no_update',
  'goal_contributions_no_delete',
];

const DERIVED_TABLES = new Set(['schema_migration', 'database_identity']);

export async function orderForInsert(
  driver: Pick<SqlDriver, 'all'>,
  tables: readonly { readonly name: string }[],
): Promise<string[]> {
  const names = tables.map((t) => t.name);
  const parents = new Map<string, Set<string>>();
  for (const name of names) {
    const keys = await driver.all<{ table: string }>(`PRAGMA foreign_key_list("${name}")`);
    parents.set(
      name,
      new Set(keys.map((k) => k.table).filter((p) => p !== name && names.includes(p))),
    );
  }

  const ordered: string[] = [];
  const remaining = new Set(names);
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((name) => [...(parents.get(name) ?? [])].every((parent) => !remaining.has(parent)))
      .sort();
    if (ready.length === 0) {
      ordered.push(...[...remaining].sort());
      break;
    }
    for (const name of ready) {
      ordered.push(name);
      remaining.delete(name);
    }
  }
  return ordered;
}

export async function orderRowsForInsert(
  driver: Pick<SqlDriver, 'all'>,
  table: string,
  rows: readonly Readonly<Record<string, SqlValue>>[],
): Promise<{
  readonly plan: { readonly row: Readonly<Record<string, SqlValue>>; readonly deferredColumns: string[] }[];
  readonly cycles: number;
}> {
  const references = (
    await driver.all<{ table: string; from: string; to: string }>(`PRAGMA foreign_key_list("${table}")`)
  ).filter((ref) => ref.table === table && ref.from !== ref.to);

  if (references.length === 0 || rows.length < 2) {
    return { plan: rows.map((row) => ({ row, deferredColumns: [] })), cycles: 0 };
  }

  const lookup = (column: string): Map<string, number> => {
    const map = new Map<string, number>();
    rows.forEach((row, index) => {
      const value = row[column];
      if (value !== null && value !== undefined) map.set(String(value), index);
    });
    return map;
  };
  const edges = references.map((ref) => ({ from: ref.from, targets: lookup(ref.to) }));
  const keyOf = (index: number): string => String(rows[index]?.id ?? JSON.stringify(rows[index]));

  const dependsOn = rows.map((row) => {
    const deps = new Set<number>();
    for (const edge of edges) {
      const value = row[edge.from];
      if (value === null || value === undefined) continue;
      const target = edge.targets.get(String(value));
      if (target !== undefined) deps.add(target);
    }
    return deps;
  });

  const placed = new Array<boolean>(rows.length).fill(false);
  const plan: { row: Readonly<Record<string, SqlValue>>; deferredColumns: string[] }[] = [];
  let cycles = 0;

  while (plan.length < rows.length) {
    const ready = rows
      .map((_, index) => index)
      .filter((index) => !placed[index] && [...(dependsOn[index] ?? [])].every((d) => placed[d]))
      .sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    if (ready.length === 0) {
      cycles += 1;
      const next = rows
        .map((_, index) => index)
        .filter((index) => !placed[index])
        .sort((a, b) => keyOf(a).localeCompare(keyOf(b)))[0]!;
      const row = rows[next]!;
      const deferredColumns = edges
        .filter((edge) => {
          const val = row[edge.from];
          return val !== null && val !== undefined && edge.targets.has(String(val));
        })
        .map((edge) => edge.from);
      plan.push({ row, deferredColumns });
      placed[next] = true;
      continue;
    }
    for (const index of ready) {
      plan.push({ row: rows[index]!, deferredColumns: [] });
      placed[index] = true;
    }
  }
  return { plan, cycles };
}

class ForeignKeyCheckFailed extends Error {
  constructor(brokenTables: string[]) {
    super(`Restored rows violate foreign keys in: ${brokenTables.join(', ')}`);
    this.name = 'ForeignKeyCheckFailed';
  }
}

async function verifyLedgerBalanced(driver: SqlDriver): Promise<boolean> {
  const unbalanced = await driver.all<{ entry_id: string }>(
    `SELECT je.id AS entry_id
     FROM journal_entries je
     LEFT JOIN journal_postings jp ON jp.entry_id = je.id
     GROUP BY je.id
     HAVING COUNT(jp.id) < 2 OR COALESCE(SUM(jp.book_amount_minor), 0) <> 0`,
  );
  return unbalanced.length === 0;
}

export interface RestoreResult {
  readonly activePath: string;
  readonly previousPath: string;
  readonly rowCount: number;
  readonly checkedAtUtc: string;
}

export async function restoreSnapshotToNewDatabase(
  snapshot: DatabaseSnapshot,
  activePath: string,
  newPath: string,
  previousPath: string,
  deps: RestoreDeps,
): Promise<RestoreResult> {
  const expectedVersion = deps.expectedVersion ?? LATEST_SCHEMA_VERSION;

  // 0. Strict REAL <-> SYNTHETIC isolation
  const targetKind = await deps.readTargetKind();
  if (targetKind === null) {
    throw new RestoreToNewFileError(
      'KIND_MISMATCH',
      'Target database has no identity row; refusing ambiguous restore',
    );
  }
  if (snapshot.kind !== targetKind) {
    throw new RestoreToNewFileError(
      'KIND_MISMATCH',
      `Refusing to restore a ${snapshot.kind} backup into a ${targetKind} database`,
    );
  }

  // 1. Validate snapshot checksum & format
  try {
    assertValidSnapshot(snapshot);
  } catch (error) {
    throw new RestoreToNewFileError('BACKUP_INVALID', (error as Error).message);
  }

  await deps.files.removeIfExists(newPath);
  let driver = await deps.openDatabaseAt(newPath);

  try {
    // 2. Apply schema migrations on the brand-new encrypted file
    let version: number;
    try {
      version = (await runMigrations(driver, MIGRATIONS, deps.now)).toVersion;
    } catch (error) {
      throw new RestoreToNewFileError('MIGRATION_FAILED', (error as Error).message);
    }
    if (version !== expectedVersion) {
      throw new RestoreToNewFileError(
        'MIGRATION_FAILED',
        `Restored schema version ${version} != expected ${expectedVersion}`,
      );
    }

    // 3. Verify empty schema integrity
    const integrity = await driver.all<{ integrity_check: string }>('PRAGMA integrity_check');
    if (integrity[0]?.integrity_check !== 'ok') {
      throw new RestoreToNewFileError('INTEGRITY_CHECK_FAILED', JSON.stringify(integrity));
    }

    // 4. Verify all append-only triggers exist
    const triggers = await driver.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'trigger'",
    );
    const triggerNames = new Set(triggers.map((t) => t.name));
    const missing = REQUIRED_APPEND_ONLY_TRIGGERS.filter((name) => !triggerNames.has(name));
    if (missing.length > 0) {
      throw new RestoreToNewFileError('GUARDS_MISSING', `Missing triggers: ${missing.join(', ')}`);
    }

    // 4b. Verify scratch file is truly empty (B-119 WAL replay defense)
    const dataTables = snapshot.tables.filter((t) => !DERIVED_TABLES.has(t.name));
    const knownTableRows = await driver.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    const knownTables = new Set(knownTableRows.map((t) => t.name));
    for (const t of dataTables) {
      if (!knownTables.has(t.name)) {
        throw new RestoreToNewFileError('BACKUP_INVALID', `Unknown table in backup: ${t.name}`);
      }
    }

    const occupiedTables = async (): Promise<string[]> => {
      const occ: string[] = [];
      for (const t of dataTables) {
        const c = await driver.get<{ total: number }>(`SELECT count(*) AS total FROM "${t.name}"`);
        if ((c?.total ?? 0) > 0) occ.push(t.name);
      }
      return occ;
    };

    if ((await occupiedTables()).length > 0) {
      await driver.close();
      await deps.files.removeIfExists(newPath);
      driver = await deps.openDatabaseAt(newPath);
      const retried = await runMigrations(driver, MIGRATIONS, deps.now);
      if (retried.toVersion !== expectedVersion) {
        throw new RestoreToNewFileError('MIGRATION_FAILED', 'Retry migration version mismatch');
      }
      const stillOcc = await occupiedTables();
      if (stillOcc.length > 0) {
        throw new RestoreToNewFileError(
          'SCRATCH_NOT_EMPTY',
          `Scratch file already contains rows in: ${stillOcc.join(', ')}`,
        );
      }
    }

    // 5. Insert rows in topological FK table & self-reference row order
    const orderedTables = await orderForInsert(driver, dataTables);
    const byName = new Map(dataTables.map((t) => [t.name, t]));
    try {
      await driver.transaction(async (tx) => {
        const deferred: { table: string; row: Readonly<Record<string, SqlValue>>; columns: string[] }[] =
          [];
        for (const name of orderedTables) {
          const table = byName.get(name);
          if (!table) continue;
          const { plan } = await orderRowsForInsert(tx, name, table.rows);
          for (const step of plan) {
            const row =
              step.deferredColumns.length === 0
                ? step.row
                : {
                    ...step.row,
                    ...Object.fromEntries(step.deferredColumns.map((col) => [col, null])),
                  };
            const columns = Object.keys(row);
            if (columns.length === 0) continue;
            await tx.run(
              `INSERT INTO "${name}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns
                .map(() => '?')
                .join(', ')})`,
              columns.map((c) => row[c] ?? null),
            );
            if (step.deferredColumns.length > 0) {
              deferred.push({ table: name, row: step.row, columns: step.deferredColumns });
            }
          }
        }
        for (const step of deferred) {
          await tx.run(
            `UPDATE "${step.table}" SET ${step.columns.map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`,
            [...step.columns.map((c) => step.row[c] ?? null), step.row.id ?? null],
          );
        }
        const broken = await tx.all<{ table: string }>('PRAGMA foreign_key_check');
        if (broken.length > 0) {
          throw new ForeignKeyCheckFailed([...new Set(broken.map((r) => r.table))].sort());
        }
      });
    } catch (error) {
      if (error instanceof ForeignKeyCheckFailed) {
        throw new RestoreToNewFileError('FOREIGN_KEY_CHECK_FAILED', error.message);
      }
      throw new RestoreToNewFileError('INSERT_FAILED', `Restoring rows failed: ${(error as Error).message}`);
    }

    // 5a. Post-insert integrity check
    const integrityAfter = await driver.all<{ integrity_check: string }>('PRAGMA integrity_check');
    if (integrityAfter[0]?.integrity_check !== 'ok') {
      throw new RestoreToNewFileError(
        'INTEGRITY_CHECK_FAILED',
        'PRAGMA integrity_check failed after writing restored rows',
      );
    }

    // 5b. Stamp target identity (B-120)
    await ensureDatabaseIdentity(driver, targetKind, deps.now, 'restored from encrypted .swbak');

    // 6. Verify exact row counts and SHA-256 checksum
    // Project the exact columns present in each backup table so older schema snapshots
    // (e.g. v4 backups restored into v5 with newly added nullable columns) still pass
    // bit-for-bit SHA-256 verification on every backed-up column.
    const readTableMatchingSnapshotCols = async (
      conn: SqlDriver,
      t: SnapshotTable,
    ): Promise<Record<string, SqlValue>[]> => {
      if (t.rows.length === 0) {
        return conn.all<Record<string, SqlValue>>(`SELECT * FROM "${t.name}"`);
      }
      const cols = Object.keys(t.rows[0]!);
      if (cols.length === 0) {
        return conn.all<Record<string, SqlValue>>(`SELECT * FROM "${t.name}"`);
      }
      const colList = cols.map((c) => `"${c}"`).join(', ');
      return conn.all<Record<string, SqlValue>>(`SELECT ${colList} FROM "${t.name}"`);
    };

    const tablesAfter: SnapshotTable[] = [];
    for (const t of dataTables) {
      const rows = await readTableMatchingSnapshotCols(driver, t);
      if (rows.length !== t.rows.length) {
        throw new RestoreToNewFileError(
          'ROW_COUNT_MISMATCH',
          `${t.name}: backup has ${t.rows.length}, restored has ${rows.length}`,
        );
      }
      tablesAfter.push({ name: t.name, rows });
    }
    if (computeTablesChecksumSha256(tablesAfter) !== computeTablesChecksumSha256(dataTables)) {
      throw new RestoreToNewFileError(
        'CHECKSUM_MISMATCH_AFTER_RESTORE',
        'Restored database checksum does not match backup snapshot',
      );
    }

    // 6b. Verify every journal entry in the restored file is double-entry balanced!
    if (!(await verifyLedgerBalanced(driver))) {
      throw new RestoreToNewFileError(
        'LEDGER_UNBALANCED_AFTER_RESTORE',
        'Restored database contains unbalanced journal entries; aborting before swap',
      );
    }

    try {
      await driver.execute('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Safe on non-WAL handles.
    }
    await driver.close();

    // 7. Atomic swap keeping previous file — recover previousPath if swap fails mid-move
    try {
      await deps.files.swap(activePath, newPath, previousPath);
    } catch (swapError) {
      let recovery = 'live database untouched';
      try {
        const activeMissing = !(await deps.files.exists(activePath));
        const previousExists = await deps.files.exists(previousPath);
        if (activeMissing && previousExists) {
          await deps.files.swap(activePath, previousPath, `${previousPath}.swap-failed`);
          recovery = 'previous file restored cleanly after mid-swap failure';
        }
      } catch {
        recovery = 'previous file could not be restored automatically';
      }
      throw new RestoreToNewFileError(
        'RESTORE_SWAP_FAILED',
        `File swap failed (${(swapError as Error).message}); ${recovery}`,
      );
    }

    // 8. Re-open placed file to verify no stale WAL resurrected old rows (B-119 / B-133)
    let placedError: string | null = null;
    let placed: SqlDriver | null = null;
    try {
      placed = await deps.openDatabaseAt(activePath);
      const placedTables: SnapshotTable[] = [];
      for (const t of dataTables) {
        const rows = await readTableMatchingSnapshotCols(placed, t);
        placedTables.push({ name: t.name, rows });
      }
      if (computeTablesChecksumSha256(placedTables) !== computeTablesChecksumSha256(dataTables)) {
        placedError = 'Placed database rows do not match backup checksum';
      }
      const brokenPlaced = await placed.all<{ table: string }>('PRAGMA foreign_key_check');
      if (brokenPlaced.length > 0) {
        placedError = `Placed database has FK violations in: ${[
          ...new Set(brokenPlaced.map((r) => r.table)),
        ].join(', ')}`;
      }
      if (!(await verifyLedgerBalanced(placed))) {
        placedError = 'Placed database failed double-entry balance check';
      }
    } catch (error) {
      placedError = (error as Error).message;
    } finally {
      if (placed) {
        await placed.close().catch(() => undefined);
      }
    }

    if (placedError !== null) {
      let recovery = 'previous file could not be restored';
      try {
        await deps.files.swap(activePath, previousPath, `${previousPath}.failed`);
        recovery = 'previous file restored cleanly';
      } catch {
        // Report both outcomes below.
      }
      throw new RestoreToNewFileError(
        'RESTORE_VERIFY_FAILED',
        `Post-swap verification failed (${placedError}); ${recovery}`,
      );
    }

    return {
      activePath,
      previousPath,
      rowCount: dataTables.reduce((sum, t) => sum + t.rows.length, 0),
      checkedAtUtc: deps.now(),
    };
  } catch (error) {
    try {
      await driver.close();
    } catch {
      // Already closed.
    }
    await deps.files.removeIfExists(newPath);
    throw error;
  }
}
