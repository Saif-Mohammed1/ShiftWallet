import * as SQLite from 'expo-sqlite';

import { splitDatabasePath } from '../../core/database/databasePaths';
import { PersistenceError } from '../../core/domain/errors';
import { isValidDatabaseKeyHex } from '../../services/security/encryptionKeyManager';

export interface OpenDatabaseOptions {
  /**
   * 64-char hex (256-bit) SQLCipher key.
   * When provided (or when `requireSqlCipher` is true), ShiftWallet fails closed if:
   * - `PRAGMA cipher_version` is absent (binary lacks SQLCipher), OR
   * - Decryption verification (`SELECT count(*) FROM sqlite_master`) fails (wrong key / tamper).
   */
  readonly encryptionKeyHex?: string;
  readonly requireSqlCipher?: boolean;
  /**
   * Defaults to `true` (B-004): always open an isolated native SQLite connection so
   * `PRAGMA key`, wrong-key probes, and restore file-swaps never collide with
   * `expo-sqlite`'s shared cached connection pool.
   */
  readonly useNewConnection?: boolean;
}

export interface OpenedNativeDatabase {
  readonly db: SQLite.SQLiteDatabase;
  readonly cipherVersion: string | null;
  readonly resolvedFilePath: string | null;
}

interface DatabaseListRow {
  readonly seq: number;
  readonly name: string;
  readonly file: string;
}

/**
 * The single call site that opens an `expo-sqlite` database on device (enforced by static test).
 *
 * 1. Splits absolute paths into `{ directory, name }` so `expo-sqlite` never nests paths (B-131).
 * 2. Opens an isolated handle (`useNewConnection: true` by default, B-004).
 * 3. Checks `PRAGMA cipher_version` BEFORE setting `PRAGMA key` (fail-closed if missing).
 * 4. Sets `PRAGMA key` and immediately forces page-1 decryption via `SELECT count(*) FROM sqlite_master`
 *    so a wrong key or tampered database fails closed immediately (`SQLCIPHER_WRONG_KEY`).
 * 5. Enforces `PRAGMA foreign_keys = ON` and `PRAGMA journal_mode = WAL`.
 * 6. Verifies `PRAGMA database_list` filename matches requested `name`.
 */
export async function openDatabaseAtPath(
  path: string,
  options: OpenDatabaseOptions = {},
): Promise<OpenedNativeDatabase> {
  const mustEncrypt = options.requireSqlCipher === true || options.encryptionKeyHex !== undefined;
  if (mustEncrypt && !isValidDatabaseKeyHex(options.encryptionKeyHex)) {
    throw new PersistenceError(
      'SQLCIPHER_KEY_INVALID',
      'SQLCipher requires a valid 64-character hex encryption key; refusing plaintext fallback',
    );
  }

  const { directory, name } = splitDatabasePath(path);
  const openOptions: SQLite.SQLiteOpenOptions = {
    useNewConnection: options.useNewConnection ?? true,
  };
  const db =
    directory === ''
      ? await SQLite.openDatabaseAsync(name, openOptions)
      : await SQLite.openDatabaseAsync(name, openOptions, directory);

  try {
    let cipherVersion: string | null = null;

    if (mustEncrypt) {
      const cipherRow = await db.getFirstAsync<{ cipher_version?: string }>(
        'PRAGMA cipher_version',
      );
      if (!cipherRow?.cipher_version) {
        throw new PersistenceError(
          'SQLCIPHER_NOT_AVAILABLE',
          'SQLCipher is not compiled into this binary; refusing to open unencrypted database',
        );
      }
      cipherVersion = cipherRow.cipher_version;

      await db.execAsync(`PRAGMA key = "x'${options.encryptionKeyHex!}'"`);

      // Force immediate page-1 decryption + HMAC check so a wrong key fails closed here.
      try {
        await db.getFirstAsync<{ cnt: number }>('SELECT count(*) AS cnt FROM sqlite_master');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new PersistenceError(
          'SQLCIPHER_WRONG_KEY',
          `Encrypted database could not be decrypted with the provided key (${msg})`,
        );
      }
    }

    await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');

    const dbList = await db.getAllAsync<DatabaseListRow>('PRAGMA database_list');
    const mainDb = dbList.find((row) => row.name === 'main');
    const resolvedFilePath = mainDb?.file ?? null;
    if (
      resolvedFilePath &&
      name !== ':memory:' &&
      !resolvedFilePath.endsWith(`/${name}`) &&
      resolvedFilePath !== name
    ) {
      throw new PersistenceError(
        'DATABASE_PATH_MISMATCH',
        `Opened SQLite file does not match requested database name "${name}"`,
      );
    }

    return { db, cipherVersion, resolvedFilePath };
  } catch (error) {
    await db.closeAsync().catch(() => undefined);
    throw error;
  }
}
