import { File } from 'expo-file-system';

import { SystemClock } from '../../core/domain/clock';
import { PersistenceError } from '../../core/domain/errors';
import { UuidGenerator } from '../../core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../data/migrations';
import {
  createDatabaseSnapshot,
  inspectSwbakManifest,
  openEncryptedSwbak,
  sealEncryptedSwbak,
  type SwbakManifest,
} from '../../services/backup/backupPackage';
import {
  restoreSnapshotToNewDatabase,
  type RestoreResult,
} from '../../services/backup/restoreToNewFile';
import { BudgetService } from '../../services/budgetService';
import { ExportService } from '../../services/exportService';
import { LedgerService } from '../../services/ledgerService';
import { PeopleDebtService } from '../../services/peopleDebtService';
import { ReconciliationService } from '../../services/reconciliationService';
import { RefundHoldService } from '../../services/refundHoldService';
import { AppLockService } from '../../services/security/appLockService';
import {
  computeKeyFingerprint,
  deriveWrongTestKeyHex,
  EncryptionKeyManager,
  isPlaintextSqliteHeader,
} from '../../services/security/encryptionKeyManager';
import { PayrollService } from '../../services/work/payrollService';
import { WorkCoreService } from '../../services/work/workCoreService';
import {
  deviceRestoreFileGateway,
  listSwbakFiles,
  readSwbakFile,
  swbakFilePath,
  writeSwbakFile,
  type BackupFileInfo,
} from './backupFiles';
import { fileUriOf, pathForKind, sqliteDirectory } from './databaseLocation';
import type { DatabaseKind } from './databaseNames';
import { ExpoSqliteDriver } from './expoSqliteDriver';
import { nativeBiometricPort } from './localAuthBiometrics';
import { openDatabaseAtPath } from './openDatabaseAt';
import { nativeKeyStore, nativeRandomBytes } from './secureStoreKeyStore';

export interface EncryptionVerificationReport {
  readonly cipherVersion: string;
  readonly keyFingerprint: string;
  readonly headerIsCiphertext: boolean;
  readonly wrongKeyRefused: boolean;
  readonly wrongKeyErrorCode: string | null;
  readonly syntheticIsolationEnforced: boolean;
  readonly integrityOk: boolean;
  readonly foreignKeysOk: boolean;
  readonly resolvedFilePath: string | null;
}

export interface BootstrappedAppContext {
  readonly kind: DatabaseKind;
  readonly dbPath: string;
  readonly resolvedFilePath: string | null;
  readonly cipherVersion: string;
  readonly keyFingerprint: string;
  readonly driver: ExpoSqliteDriver;
  readonly ledger: LedgerService;
  readonly peopleDebt: PeopleDebtService;
  readonly refundHold: RefundHoldService;
  readonly reconciliation: ReconciliationService;
  readonly budgets: BudgetService;
  readonly exporter: ExportService;
  readonly appLock: AppLockService;
  readonly workCore: WorkCoreService;
  readonly payroll: PayrollService;
  readonly bookId: string;
  readonly verifyEncryptionAtRest: () => Promise<EncryptionVerificationReport>;
  readonly createEncryptedBackup: (
    password: string,
    label?: string,
  ) => Promise<{ readonly uri: string; readonly manifest: SwbakManifest; readonly bytesLength: number }>;
  readonly listBackups: () => readonly BackupFileInfo[];
  readonly inspectBackupFile: (uri: string) => Promise<SwbakManifest>;
  readonly restoreEncryptedBackupFile: (uri: string, password: string) => Promise<RestoreResult>;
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
 * 3. Opens SQLite via `openDatabaseAtPath(..., { requireSqlCipher: true, useNewConnection: true })`.
 * 4. Applies migrations (v1 + v2 + v3), enforces immutable `database_identity`, verifies `integrity_check` & `foreign_key_check`.
 * 5. Ensures default personal book exists (ZERO financial transactions seeded).
 * 6. Wires all Phase 2 & Phase 3 services (Ledger, People/IOUs, Refunds/Holds, Reconciliation, Budgets, Export, App Lock, Work Core, Payroll, Encrypted Backup & Atomic Restore).
 */
export async function bootstrapEncryptedDatabase(
  kind: DatabaseKind = 'REAL',
): Promise<BootstrappedAppContext> {
  const dbPath = pathForKind(sqliteDirectory(), kind);
  const existingFile = new File(fileUriOf(dbPath));
  const databaseAlreadyExists = existingFile.exists && existingFile.size > 0;

  const keyManager = new EncryptionKeyManager(nativeKeyStore, nativeRandomBytes);
  const encryptionKeyHex = await keyManager.getOrCreateDatabaseKeyHex({ databaseAlreadyExists });
  const keyFingerprint = computeKeyFingerprint(encryptionKeyHex);

  const opened = await openDatabaseAtPath(dbPath, {
    encryptionKeyHex,
    requireSqlCipher: true,
    useNewConnection: true,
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
    const peopleDebt = new PeopleDebtService(driver, ledger, clock, ids);
    const refundHold = new RefundHoldService(driver, ledger, clock, ids);
    const reconciliation = new ReconciliationService(driver, ledger, clock, ids);
    const budgets = new BudgetService(driver, clock, ids);
    const exporter = new ExportService(driver, ledger, clock);
    const appLock = new AppLockService(nativeKeyStore, nativeRandomBytes, nativeBiometricPort);
    const workCore = new WorkCoreService(driver, clock, ids);
    const payroll = new PayrollService(driver, workCore, ledger, clock, ids);

    const book = await ledger.bootstrapBook();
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

      // Verify REAL <-> SYNTHETIC isolation is enforced at DB identity layer
      let syntheticIsolationEnforced = false;
      const oppositeKind: DatabaseKind = kind === 'REAL' ? 'SYNTHETIC' : 'REAL';
      try {
        await ensureDatabaseIdentity(driver, oppositeKind, () => clock.nowIso(), 'isolation-probe');
        syntheticIsolationEnforced = false;
      } catch (err) {
        syntheticIsolationEnforced =
          err instanceof PersistenceError && err.code === 'DATABASE_KIND_MISMATCH';
      }

      const ic = await driver.get<{ integrity_check?: string }>('PRAGMA integrity_check');
      const fk = await driver.all<Record<string, unknown>>('PRAGMA foreign_key_check');

      return {
        cipherVersion: opened.cipherVersion!,
        keyFingerprint,
        headerIsCiphertext,
        wrongKeyRefused,
        wrongKeyErrorCode,
        syntheticIsolationEnforced,
        integrityOk: ic?.integrity_check === 'ok',
        foreignKeysOk: fk.length === 0,
        resolvedFilePath: opened.resolvedFilePath,
      };
    };

    const createEncryptedBackup = async (password: string, label = 'shiftwallet') => {
      const createdAtUtc = clock.nowIso();
      const snapshot = await createDatabaseSnapshot(driver, createdAtUtc);
      const sealed = await sealEncryptedSwbak(snapshot, password, nativeRandomBytes);
      const targetUri = swbakFilePath(createdAtUtc, label);
      const writtenUri = writeSwbakFile(sealed.bytes, targetUri);
      return {
        uri: writtenUri,
        manifest: sealed.manifest,
        bytesLength: sealed.bytes.byteLength,
      };
    };

    const inspectBackupFile = async (uri: string): Promise<SwbakManifest> => {
      const bytes = await readSwbakFile(uri);
      return inspectSwbakManifest(bytes);
    };

    const restoreEncryptedBackupFile = async (
      uri: string,
      password: string,
    ): Promise<RestoreResult> => {
      // 1. Read, authenticate, and decrypt BEFORE touching or closing the live DB!
      const bytes = await readSwbakFile(uri);
      const { snapshot } = openEncryptedSwbak(bytes, password);
      if (snapshot.kind !== kind) {
        throw new PersistenceError(
          'DATABASE_KIND_MISMATCH',
          `Refusing to restore ${snapshot.kind} backup into ${kind} database`,
        );
      }

      // 2. Close active driver cleanly before atomic swap
      await driver.execute('PRAGMA wal_checkpoint(TRUNCATE);').catch(() => undefined);
      await driver.close();

      const newPath = `${dbPath}.restore-new`;
      const previousPath = `${dbPath}.previous`;

      return restoreSnapshotToNewDatabase(snapshot, dbPath, newPath, previousPath, {
        files: deviceRestoreFileGateway,
        expectedVersion: LATEST_SCHEMA_VERSION,
        now: () => clock.nowIso(),
        readTargetKind: async () => kind,
        openDatabaseAt: async (targetPath: string) => {
          const h = await openDatabaseAtPath(targetPath, {
            encryptionKeyHex,
            requireSqlCipher: true,
            useNewConnection: true,
          });
          return new ExpoSqliteDriver(h.db);
        },
      });
    };

    return {
      kind,
      dbPath,
      resolvedFilePath: opened.resolvedFilePath,
      cipherVersion: opened.cipherVersion,
      keyFingerprint,
      driver,
      ledger,
      peopleDebt,
      refundHold,
      reconciliation,
      budgets,
      exporter,
      appLock,
      workCore,
      payroll,
      bookId: book.id,
      verifyEncryptionAtRest,
      createEncryptedBackup,
      listBackups: listSwbakFiles,
      inspectBackupFile,
      restoreEncryptedBackupFile,
      close: () => driver.close(),
    };
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
