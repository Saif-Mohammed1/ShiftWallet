import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FixedClock } from '../../src/core/domain/clock';
import { PersistenceError } from '../../src/core/domain/errors';
import {
  ensureDatabaseIdentity,
  getUserVersion,
  readDatabaseKind,
  rollbackTo,
  runMigrations,
  verifyAppliedMigrations,
} from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';

describe('SQLite migrations, checksum tamper guard, rollback & reproducibility (B-147 / T64)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-mig-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('applies migrations cleanly, persists user_version, and is idempotent on re-run', async () => {
    const dbPath = join(dir, 'test.db');
    const clock = new FixedClock('2026-12-27T10:00:00.000Z');
    const driver = new BetterSqlite3Driver({ path: dbPath });
    try {
      const first = await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
      expect(first.fromVersion).toBe(0);
      expect(first.toVersion).toBe(LATEST_SCHEMA_VERSION);
      expect(first.applied).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

      const second = await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
      expect(second.applied).toEqual([]);
      expect(await getUserVersion(driver)).toBe(LATEST_SCHEMA_VERSION);
    } finally {
      await driver.close();
    }
  });

  it('produces identical database bytes when built twice with the same FixedClock (B-147)', async () => {
    const clock = new FixedClock('2026-12-27T10:00:00.000Z');
    const p1 = join(dir, 'repro1.db');
    const p2 = join(dir, 'repro2.db');

    for (const p of [p1, p2]) {
      const driver = new BetterSqlite3Driver({ path: p });
      try {
        await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
        await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'fixture');
        await driver.execute('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
      } finally {
        await driver.close();
      }
    }

    expect(readFileSync(p1).equals(readFileSync(p2))).toBe(true);
  });

  it('refuses startup if an applied migration SQL was modified (checksum drift)', async () => {
    const dbPath = join(dir, 'tamper.db');
    const driver = new BetterSqlite3Driver({ path: dbPath });
    try {
      await runMigrations(driver, MIGRATIONS, () => '2026-12-27T10:00:00.000Z');

      const altered = [
        {
          ...MIGRATIONS[0]!,
          up: [...MIGRATIONS[0]!.up, 'SELECT 1'],
        },
      ];

      let caught: unknown;
      try {
        await verifyAppliedMigrations(driver, altered);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PersistenceError);
      expect((caught as PersistenceError).code).toBe('MIGRATION_CHECKSUM_MISMATCH');
    } finally {
      await driver.close();
    }
  });

  it('enforces immutable database_identity and rejects REAL vs SYNTHETIC mismatch', async () => {
    const dbPath = join(dir, 'identity.db');
    const driver = new BetterSqlite3Driver({ path: dbPath });
    try {
      await runMigrations(driver, MIGRATIONS, () => '2026-12-27T10:00:00.000Z');
      await ensureDatabaseIdentity(driver, 'REAL', () => '2026-12-27T10:00:00.000Z', 'fresh');
      expect(await readDatabaseKind(driver)).toBe('REAL');

      // Mismatch refusal
      let mismatchErr: unknown;
      try {
        await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => '2026-12-27T10:00:00.000Z');
      } catch (err) {
        mismatchErr = err;
      }
      expect(mismatchErr).toBeInstanceOf(PersistenceError);
      expect((mismatchErr as PersistenceError).code).toBe('DATABASE_KIND_MISMATCH');

      // Prove row exists BEFORE testing trigger refusal (Lesson 12 & 13)
      const before = await driver.get<{ kind: string }>('SELECT kind FROM database_identity WHERE id = 1');
      expect(before?.kind).toBe('REAL');

      let updateErr: unknown;
      try {
        await driver.run("UPDATE database_identity SET kind = 'SYNTHETIC' WHERE id = 1");
      } catch (err) {
        updateErr = err;
      }
      expect(updateErr).toBeDefined();
      expect((updateErr as { message?: string }).message).toContain('database_identity is immutable');
    } finally {
      await driver.close();
    }
  });

  it('rolls back migration 001 cleanly to version 0', async () => {
    const dbPath = join(dir, 'rollback.db');
    const driver = new BetterSqlite3Driver({ path: dbPath });
    try {
      await runMigrations(driver, MIGRATIONS, () => '2026-12-27T10:00:00.000Z');
      const finalVersion = await rollbackTo(driver, MIGRATIONS, 0);
      expect(finalVersion).toBe(0);
      const remaining = await driver.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      );
      expect(remaining).toEqual([]);
    } finally {
      await driver.close();
    }
  });
});
