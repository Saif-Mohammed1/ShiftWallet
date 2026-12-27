import * as SQLite from 'expo-sqlite';

import { splitDatabasePath } from '../../core/database/databasePaths';
import { PersistenceError } from '../../core/domain/errors';

export interface OpenDatabaseOptions {
  /**
   * Optional SQLCipher encryption key (64-char hex or passphrase).
   * When provided, ShiftWallet fails closed if `PRAGMA cipher_version` is absent
   * so we never silently store an unencrypted database (ADR-005).
   */
  readonly encryptionKeyHex?: string;
}

interface DatabaseListRow {
  readonly seq: number;
  readonly name: string;
  readonly file: string;
}

/**
 * The single call site that opens an `expo-sqlite` database on device.
 *
 * 1. Splits absolute paths into `{ directory, name }` so `expo-sqlite` never
 *    nests the path beneath `defaultDatabaseDirectory` (B-131).
 * 2. When `encryptionKeyHex` is provided, verifies `PRAGMA cipher_version`
 *    before setting `PRAGMA key` (fail-closed if binary lacks SQLCipher).
 * 3. Enforces `PRAGMA foreign_keys = ON` and `PRAGMA journal_mode = WAL`.
 * 4. Verifies `PRAGMA database_list` matches the expected filename.
 */
export async function openDatabaseAtPath(
  path: string,
  options: OpenDatabaseOptions = {},
): Promise<SQLite.SQLiteDatabase> {
  const { directory, name } = splitDatabasePath(path);
  const db =
    directory === ''
      ? await SQLite.openDatabaseAsync(name)
      : await SQLite.openDatabaseAsync(name, undefined, directory);

  try {
    if (options.encryptionKeyHex !== undefined) {
      if (!/^[0-9a-fA-F]{64}$/.test(options.encryptionKeyHex)) {
        throw new PersistenceError(
          'SQLCIPHER_NOT_AVAILABLE',
          'SQLCipher key must be a 64-character hex string',
        );
      }
      const cipherRow = await db.getFirstAsync<{ cipher_version?: string }>(
        'PRAGMA cipher_version',
      );
      if (!cipherRow?.cipher_version) {
        throw new PersistenceError(
          'SQLCIPHER_NOT_AVAILABLE',
          'SQLCipher is not compiled into this binary; refusing to open unencrypted database',
        );
      }
      await db.execAsync(`PRAGMA key = "x'${options.encryptionKeyHex}'"`);
    }

    await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

    const dbList = await db.getAllAsync<DatabaseListRow>('PRAGMA database_list');
    const mainDb = dbList.find((row) => row.name === 'main');
    if (mainDb?.file && name !== ':memory:' && !mainDb.file.endsWith(`/${name}`) && mainDb.file !== name) {
      throw new PersistenceError(
        'DATABASE_PATH_MISMATCH',
        `Opened SQLite file does not match requested database name "${name}"`,
      );
    }

    return db;
  } catch (error) {
    await db.closeAsync().catch(() => undefined);
    throw error;
  }
}
