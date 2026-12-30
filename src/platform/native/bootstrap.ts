import { Directory, File } from 'expo-file-system';

import { SystemClock } from '../../core/domain/clock';
import { PersistenceError } from '../../core/domain/errors';
import { UuidGenerator } from '../../core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../data/migrations';
import {
  base64ToBytes,
  createDatabaseSnapshot,
  inspectSwbakManifest,
  openEncryptedSwbak,
  sealEncryptedSwbak,
  type SwbakManifest,
} from '../../services/backup/backupPackage';
import {
  restoreSnapshotToNewDatabase,
  RestoreToNewFileError,
  type RestoreFileGateway,
  type RestoreResult,
} from '../../services/backup/restoreToNewFile';
import { BudgetService } from '../../services/budgetService';
import { ExportService } from '../../services/exportService';
import { LedgerService } from '../../services/ledgerService';
import { PeopleDebtService } from '../../services/peopleDebtService';
import { ForecastService } from '../../services/phase4/forecastService';
import { GameyaService } from '../../services/phase4/gameyaService';
import { IntegratedReportsService } from '../../services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../services/phase4/obligationsAndGoalsService';
import {
  honestDeniedNotificationPort,
  ReminderService,
} from '../../services/phase4/reminderService';
import { ScheduleService } from '../../services/phase4/scheduleService';
import { WorkExpenseService } from '../../services/phase4/workExpenseService';
import { AttachmentVaultService } from '../../services/phase5/attachmentVaultService';
import { BookService } from '../../services/phase5/bookService';
import { CalendarIcsService } from '../../services/phase5/calendarIcsService';
import { RichExportService } from '../../services/phase5/richExportService';
import { RulesAndBulkService } from '../../services/phase5/rulesAndBulkService';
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
import { nativeAttachmentStorageGateway } from './attachmentFiles';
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
  /** Only populated/shown in test/diagnostic builds; never exposed in personal release builds. */
  readonly keyFingerprint: string;
  readonly headerIsCiphertext: boolean;
  readonly wrongKeyRefused: boolean;
  readonly wrongKeyErrorCode: string | null;
  readonly syntheticIsolationEnforced: boolean;
  readonly integrityOk: boolean;
  readonly foreignKeysOk: boolean;
  readonly resolvedFilePath: string | null;
}

export interface SwapRollbackSelfTestReport {
  readonly passed: boolean;
  readonly failureCode: string | null;
  readonly originalPreserved: boolean;
  readonly integrityOk: boolean;
}

/**
 * Diagnostic key fingerprints and destructive-fault self-tests are gated STRICTLY
 * to development or explicit E2E test builds (`EXPO_PUBLIC_ENABLE_TEST_DIAGNOSTICS=1`),
 * keeping personal/production ARM64 builds clean of internal diagnostic identifiers.
 */
export function isTestDiagnosticsEnabled(): boolean {
  const devFlag = typeof __DEV__ !== 'undefined' && __DEV__;
  return devFlag || process.env.EXPO_PUBLIC_ENABLE_TEST_DIAGNOSTICS === '1';
}

export interface BootstrappedAppContext {
  readonly kind: DatabaseKind;
  readonly dbPath: string;
  readonly resolvedFilePath: string | null;
  readonly cipherVersion: string;
  readonly keyFingerprint: string;
  readonly showTestDiagnostics: boolean;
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
  readonly schedules: ScheduleService;
  readonly gameya: GameyaService;
  readonly obligationsGoals: ObligationsAndGoalsService;
  readonly workExpenses: WorkExpenseService;
  readonly forecast: ForecastService;
  readonly reports: IntegratedReportsService;
  readonly reminders: ReminderService;
  // Phase 5 Power Services (optional on interface to preserve older test fixtures)
  readonly books?: BookService;
  readonly rulesAndBulk?: RulesAndBulkService;
  readonly attachments?: AttachmentVaultService;
  readonly richExporter?: RichExportService;
  readonly calendarIcs?: CalendarIcsService;
  readonly bookId: string;
  readonly verifyEncryptionAtRest: () => Promise<EncryptionVerificationReport>;
  readonly runSwapRollbackSelfTest: () => Promise<SwapRollbackSelfTestReport>;
  readonly createEncryptedBackup: (
    password: string,
    label?: string,
  ) => Promise<{ readonly uri: string; readonly manifest: SwbakManifest; readonly bytesLength: number }>;
  readonly exportBackupToExternalDirectory: (
    password: string,
    label?: string,
  ) => Promise<{ readonly uri: string; readonly fileName: string; readonly manifest: SwbakManifest; readonly bytesLength: number } | null>;
  readonly exportBytesToExternalDirectory?: (
    fileName: string,
    mimeType: string,
    bytes: Uint8Array,
  ) => Promise<{ readonly uri: string; readonly fileName: string } | null>;
  readonly pickExternalBackupFile: () => Promise<{ readonly uri: string; readonly fileName: string } | null>;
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
 * 4. Applies migrations (v1 + v2 + v3 + v4), enforces immutable `database_identity`, verifies `integrity_check` & `foreign_key_check`.
 * 5. Ensures default personal book exists (ZERO financial transactions seeded).
 * 6. Wires all Phase 2, Phase 3, and Phase 4 services.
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
  const showTestDiagnostics = isTestDiagnosticsEnabled();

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

    // Phase 4 Integrated Product Services
    const schedules = new ScheduleService(driver, ledger, clock, ids);
    const gameya = new GameyaService(driver, ledger, clock, ids);
    const obligationsGoals = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    const forecast = new ForecastService(
      driver,
      ledger,
      payroll,
      schedules,
      gameya,
      obligationsGoals,
      clock,
      ids,
    );
    const reports = new IntegratedReportsService(
      driver,
      ledger,
      workCore,
      payroll,
      workExpenses,
      schedules,
      gameya,
      obligationsGoals,
      reminders,
    );

    // Phase 5 Power Services
    const books = new BookService(driver, clock, ids);
    const rulesAndBulk = new RulesAndBulkService(driver, ledger, clock, ids);
    const attachments = new AttachmentVaultService(
      driver,
      nativeAttachmentStorageGateway,
      () => encryptionKeyHex,
      nativeRandomBytes,
      clock,
      ids,
    );
    const calendarIcs = new CalendarIcsService(driver, workCore, clock, ids);
    const richExporter = new RichExportService(driver, ledger, budgets, reports, clock, {
      payroll,
      workCore,
      calendarIcs,
    });

    const book = await ledger.bootstrapBook();
    // Phase 4.1 (UX-13): Auto-seed official non-financial categories & tags idempotently.
    // Strictly ZERO accounts and ZERO transactions are created.
    await ledger.applyMoneyManagerSeedPack(book.id, 'EGP', { includeStarterAccounts: false });
    const activeBookId = await books.getPersistedActiveBookId(book.id);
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

    /**
     * On-device Android SQLCipher mid-swap rollback self-test (Phase 4 Constraint #7).
     * Operates strictly on an isolated scratch SQLCipher DB (`swap_selftest.db`) and NEVER
     * touches the active `shiftwallet_real.db`.
     */
    const runSwapRollbackSelfTest = async (): Promise<SwapRollbackSelfTestReport> => {
      const scratchActive = `${sqliteDirectory()}/swap_selftest.db`;
      const scratchNew = `${scratchActive}.restore-new`;
      const scratchPrev = `${scratchActive}.previous`;
      const scratchFailed = `${scratchPrev}.swap-failed`;

      const cleanupScratch = async () => {
        for (const p of [scratchActive, scratchNew, scratchPrev, scratchFailed]) {
          await deviceRestoreFileGateway.removeIfExists(p).catch(() => undefined);
        }
      };

      await cleanupScratch();
      const sentinelName = 'OriginalBeforeFailedSwap';
      let failureCode: string | null = null;
      let originalPreserved = false;
      let integrityOk = false;

      try {
        // 1. Create an encrypted scratch DB with a sentinel account
        const initHandle = await openDatabaseAtPath(scratchActive, {
          encryptionKeyHex,
          requireSqlCipher: true,
          useNewConnection: true,
        });
        const initDriver = new ExpoSqliteDriver(initHandle.db);
        const initLedger = new LedgerService(initDriver, clock, new UuidGenerator());
        await runMigrations(initDriver, MIGRATIONS, () => clock.nowIso());
        await ensureDatabaseIdentity(initDriver, kind, () => clock.nowIso(), 'swap-selftest');
        const scratchBook = await initLedger.bootstrapBook();
        await initLedger.createAccount({
          bookId: scratchBook.id,
          accountClass: 'ASSET',
          subType: 'CASH',
          liquidityClass: 'LIQUID',
          currencyCode: 'EGP',
          nameEn: sentinelName,
          nameAr: sentinelName,
        });
        const snapshot = await createDatabaseSnapshot(initDriver, clock.nowIso());
        await initDriver.execute('PRAGMA wal_checkpoint(TRUNCATE);').catch(() => undefined);
        await initDriver.close();

        // 2. Inject a real mid-swap failure AFTER copying active -> .previous and deleting active!
        let swapCalls = 0;
        const faultInjectingGateway: RestoreFileGateway = {
          removeIfExists: (p) => deviceRestoreFileGateway.removeIfExists(p),
          exists: (p) => deviceRestoreFileGateway.exists(p),
          async swap(activePath: string, newPath: string, previousPath: string): Promise<void> {
            swapCalls += 1;
            if (swapCalls === 1) {
              const activeFile = new File(fileUriOf(activePath));
              const prevFile = new File(fileUriOf(previousPath));
              if (prevFile.exists) prevFile.delete();
              await activeFile.copy(prevFile);
              activeFile.delete();
              throw new Error('INJECTED_MID_SWAP_FAILURE');
            }
            // Recovery call uses real on-device swap!
            await deviceRestoreFileGateway.swap(activePath, newPath, previousPath);
          },
        };

        try {
          await restoreSnapshotToNewDatabase(snapshot, scratchActive, scratchNew, scratchPrev, {
            files: faultInjectingGateway,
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
        } catch (err) {
          if (err instanceof RestoreToNewFileError) {
            failureCode = err.code;
          } else {
            failureCode = 'UNEXPECTED_ERROR';
          }
        }

        // 3. Re-open scratchActive with SQLCipher and verify sentinel survived intact!
        const verifyHandle = await openDatabaseAtPath(scratchActive, {
          encryptionKeyHex,
          requireSqlCipher: true,
          useNewConnection: true,
        });
        const verifyDriver = new ExpoSqliteDriver(verifyHandle.db);
        try {
          const ic = await verifyDriver.get<{ integrity_check?: string }>('PRAGMA integrity_check');
          const fk = await verifyDriver.all<Record<string, unknown>>('PRAGMA foreign_key_check');
          integrityOk = ic?.integrity_check === 'ok' && fk.length === 0;
          const acct = await verifyDriver.get<{ name_en: string }>(
            'SELECT name_en FROM accounts WHERE name_en = ?',
            [sentinelName],
          );
          originalPreserved = acct?.name_en === sentinelName;
        } finally {
          await verifyDriver.close().catch(() => undefined);
        }

        return {
          passed: failureCode === 'RESTORE_SWAP_FAILED' && originalPreserved && integrityOk,
          failureCode,
          originalPreserved,
          integrityOk,
        };
      } finally {
        await cleanupScratch();
      }
    };

    const createEncryptedBackup = async (password: string, label = 'shiftwallet') => {
      const createdAtUtc = clock.nowIso();
      const portableAttachments = await attachments.exportAllForPortableBackup().catch(() => []);
      const snapshot = await createDatabaseSnapshot(driver, createdAtUtc, {
        attachments: portableAttachments,
      });
      const sealed = await sealEncryptedSwbak(snapshot, password, nativeRandomBytes);
      const targetUri = swbakFilePath(createdAtUtc, label);
      const writtenUri = writeSwbakFile(sealed.bytes, targetUri);
      return {
        uri: writtenUri,
        manifest: sealed.manifest,
        bytesLength: sealed.bytes.byteLength,
      };
    };

    const exportBackupToExternalDirectory = async (password: string, label = 'shiftwallet') => {
      const createdAtUtc = clock.nowIso();
      const portableAttachments = await attachments.exportAllForPortableBackup().catch(() => []);
      const snapshot = await createDatabaseSnapshot(driver, createdAtUtc, {
        attachments: portableAttachments,
      });
      const sealed = await sealEncryptedSwbak(snapshot, password, nativeRandomBytes);
      const pickedDir = await Directory.pickDirectoryAsync();
      if (!pickedDir || !pickedDir.uri) {
        return null;
      }
      const stamp = createdAtUtc.replace(/[^0-9]/g, '').slice(0, 14);
      const fileName = `${label}-${stamp}.swbak`;
      const targetFile = pickedDir.createFile(fileName, 'application/octet-stream');
      targetFile.writeSync(sealed.bytes);
      return {
        uri: targetFile.uri,
        fileName,
        manifest: sealed.manifest,
        bytesLength: sealed.bytes.byteLength,
      };
    };

    const exportBytesToExternalDirectory = async (
      fileName: string,
      mimeType: string,
      bytes: Uint8Array,
    ) => {
      const pickedDir = await Directory.pickDirectoryAsync();
      if (!pickedDir || !pickedDir.uri) {
        return null;
      }
      const targetFile = pickedDir.createFile(fileName, mimeType);
      targetFile.writeSync(bytes);
      return {
        uri: targetFile.uri,
        fileName,
      };
    };

    const pickExternalBackupFile = async () => {
      const picked = await File.pickFileAsync({ multipleFiles: false });
      if (picked.canceled || !picked.result) {
        return null;
      }
      return {
        uri: picked.result.uri,
        fileName: picked.result.name || 'external-backup.swbak',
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

      const restoreResult = await restoreSnapshotToNewDatabase(snapshot, dbPath, newPath, previousPath, {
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

      // 3. Re-encrypt portable `.swbak` v2 attachments under this device's Keystore master key
      if (snapshot.attachments && snapshot.attachments.length > 0) {
        const reopened = await openDatabaseAtPath(dbPath, {
          encryptionKeyHex,
          requireSqlCipher: true,
          useNewConnection: true,
        });
        const reopenedDriver = new ExpoSqliteDriver(reopened.db);
        try {
          const vault = new AttachmentVaultService(
            reopenedDriver,
            nativeAttachmentStorageGateway,
            () => encryptionKeyHex,
            nativeRandomBytes,
            clock,
            ids,
          );
          await vault.importFromPortableBackup(
            snapshot.attachments.map((a) => ({
              id: a.id,
              sha256: a.sha256,
              plaintextBytes: base64ToBytes(a.contentBase64),
            })),
          );
        } finally {
          await reopenedDriver.close().catch(() => undefined);
        }
      }

      return restoreResult;
    };

    return {
      kind,
      dbPath,
      resolvedFilePath: opened.resolvedFilePath,
      cipherVersion: opened.cipherVersion,
      keyFingerprint,
      showTestDiagnostics,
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
      schedules,
      gameya,
      obligationsGoals,
      workExpenses,
      forecast,
      reports,
      reminders,
      books,
      rulesAndBulk,
      attachments,
      richExporter,
      calendarIcs,
      bookId: activeBookId,
      verifyEncryptionAtRest,
      runSwapRollbackSelfTest,
      createEncryptedBackup,
      exportBackupToExternalDirectory,
      exportBytesToExternalDirectory,
      pickExternalBackupFile,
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
