import { File } from 'expo-file-system';

import { SystemClock } from '../../core/domain/clock';
import { PersistenceError } from '../../core/domain/errors';
import { UuidGenerator } from '../../core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../data/db/migrator';
import { MIGRATIONS } from '../../data/migrations';
import { LedgerService } from '../../services/ledgerService';
import {
  deriveWrongTestKeyHex,
  EncryptionKeyManager,
  isPlaintextSqliteHeader,
} from '../../services/security/encryptionKeyManager';
import { fileUriOf, pathForKind, sqliteDirectory } from './databaseLocation';
import type { DatabaseKind } from './databaseNames';
import { ExpoSqliteDriver } from './expoSqliteDriver';
import { openDatabaseAtPath } from './openDatabaseAt';
import { nativeKeyStore, nativeRandomBytes } from './secureStoreKeyStore';

export interface EncryptionVerificationReport {
  readonly cipherVersion: string;
  readonly headerIsCiphertext: boolean;
  readonly wrongKeyRefused: boolean;
  readonly wrongKeyErrorCode: string | null;
  readonly integrityOk: boolean;
  readonly foreignKeysOk: boolean;
  readonly resolvedFilePath: string | null;
}

export interface BootstrappedAppContext {
  readonly kind: DatabaseKind;
  readonly dbPath: string;
  readonly resolvedFilePath: string | null;
  readonly cipherVersion: string;
  readonly driver: ExpoSqliteDriver;
  readonly ledger: LedgerService;
  readonly bookId: string;
  readonly verifyEncryptionAtRest: () => Promise<EncryptionVerificationReport>;
  readonly close: () => Promise<void>;
}

async function readFirst16Bytes(path: string): Promise<Uint8Array> {
  const file = new File(fileUriOf(path));
  if (!file.exists) {
    return new Uint8Array(0);
  }
  const bytes = await file.bytes();
  return bytes.slice(0, 16);
}

/**
 * Bootstraps the encrypted `REAL` database with zero plaintext fallback:
 * 1. Resolves canonical path under `SQLite.defaultDatabaseDirectory`.
 * 2. Obtains/provisions 256-bit master key from Android Keystore (fail-closed if DB exists without key).
 * 3. Opens SQLite via `openDatabaseAtPath(..., { requireSqlCipher: true })`.
 * 4. Applies migrations, enforces immutable `database_identity`, verifies `integrity_check` & `foreign_key_check`.
 * 5. Ensures default personal book exists (ZERO financial transactions seeded).
 */
export async function bootstrapEncryptedDatabase(
  kind: DatabaseKind = 'REAL',
): Promise<BootstrappedAppContext> {
  const dbPath = pathForKind(sqliteDirectory(), kind);
  const existingFile = new File(fileUriOf(dbPath));
  const databaseAlreadyExists = existingFile.exists && existingFile.size > 0;

  const keyManager = new EncryptionKeyManager(nativeKeyStore, nativeRandomBytes);
  const encryptionKeyHex = await keyManager.getOrCreateDatabaseKeyHex({ databaseAlreadyExists });

  const opened = await openDatabaseAtPath(dbPath, {
    encryptionKeyHex,
    requireSqlCipher: true,
  });

  if (!opened.cipherVersion) {
    await opened.db.closeAsync().catch(() => undefined);
    throw new PersistenceError('SQLCIPHER_NOT_AVAILABLE', 'SQLCipher cipher_version was empty');
  }

  const driver = new ExpoSqliteDriver(opened.db);
  const clock = new SystemClock();
  const ids = new UuidGenerator();

  try {
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, kind, () => clock.nowIso(), `bootstrapped encrypted ${kind}`);

    const integrityRow = await driver.get<{ integrity_check?: string }>('PRAGMA integrity_check');
    if (integrityRow?.integrity_check !== 'ok') {
      throw new PersistenceError(
        'INTEGRITY_CHECK_FAILED',
        `SQLite integrity_check failed: ${integrityRow?.integrity_check ?? 'empty'}`,
      );
    }

    const fkRows = await driver.all<Record<string, unknown>>('PRAGMA foreign_key_check');
    if (fkRows.length > 0) {
      throw new PersistenceError(
        'INTEGRITY_CHECK_FAILED',
        `SQLite foreign_key_check found ${fkRows.length} violation(s)`,
      );
    }

    const ledger = new LedgerService(driver, clock, ids);
    const book = await ledger.bootstrapBook();
    // Flush initial encrypted schema pages to disk so on-disk file immediately carries ciphertext.
    await driver.execute('PRAGMA wal_checkpoint(TRUNCATE);');

    const verifyEncryptionAtRest = async (): Promise<EncryptionVerificationReport> => {
      await driver.execute('PRAGMA wal_checkpoint(TRUNCATE);');
      const header = await readFirst16Bytes(dbPath);
      const headerIsCiphertext = header.length === 16 && !isPlaintextSqliteHeader(header);

      const wrongKey = deriveWrongTestKeyHex(encryptionKeyHex);
      let wrongKeyRefused = false;
      let wrongKeyErrorCode: string | null = null;
      try {
        const probe = await openDatabaseAtPath(dbPath, {
          encryptionKeyHex: wrongKey,
          requireSqlCipher: true,
          useNewConnection: true,
        });
        await probe.db.closeAsync().catch(() => undefined);
        wrongKeyRefused = false;
      } catch (err) {
        if (err instanceof PersistenceError && err.code === 'SQLCIPHER_WRONG_KEY') {
          wrongKeyRefused = true;
          wrongKeyErrorCode = err.code;
        } else {
          wrongKeyErrorCode = err instanceof PersistenceError ? err.code : 'UNEXPECTED';
        }
      }

      const ic = await driver.get<{ integrity_check?: string }>('PRAGMA integrity_check');
      const fk = await driver.all<Record<string, unknown>>('PRAGMA foreign_key_check');

      return {
        cipherVersion: opened.cipherVersion!,
        headerIsCiphertext,
        wrongKeyRefused,
        wrongKeyErrorCode,
        integrityOk: ic?.integrity_check === 'ok',
        foreignKeysOk: fk.length === 0,
        resolvedFilePath: opened.resolvedFilePath,
      };
    };

    return {
      kind,
      dbPath,
      resolvedFilePath: opened.resolvedFilePath,
      cipherVersion: opened.cipherVersion,
      driver,
      ledger,
      bookId: book.id,
      verifyEncryptionAtRest,
      close: () => driver.close(),
    };
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
