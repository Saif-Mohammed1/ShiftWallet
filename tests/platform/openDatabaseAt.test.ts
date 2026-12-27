import * as SQLite from 'expo-sqlite';

import { PersistenceError } from '../../src/core/domain/errors';
import { openDatabaseAtPath } from '../../src/platform/native/openDatabaseAt';

jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(),
  defaultDatabaseDirectory: '/data/user/0/com.shiftwallet.app/files/SQLite',
}));

describe('openDatabaseAtPath: B-131 split, PRAGMA database_list, and fail-closed SQLCipher (ADR-005)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  function makeFakeDb(overrides?: {
    cipherVersion?: string | null;
    dbListFile?: string;
  }) {
    const execAsync = jest.fn(async () => undefined);
    const closeAsync = jest.fn(async () => undefined);
    const getFirstAsync = jest.fn(async (sql: string) => {
      if (sql.includes('cipher_version')) {
        return overrides?.cipherVersion ? { cipher_version: overrides.cipherVersion } : null;
      }
      return null;
    });
    const getAllAsync = jest.fn(async (sql: string) => {
      if (sql.includes('database_list')) {
        return [
          {
            seq: 0,
            name: 'main',
            file:
              overrides?.dbListFile ??
              '/data/user/0/com.shiftwallet.app/files/SQLite/shiftwallet_real.db',
          },
        ];
      }
      return [];
    });
    return { execAsync, closeAsync, getFirstAsync, getAllAsync };
  }

  it('splits absolute path into (name, undefined, directory) and enforces foreign_keys + WAL', async () => {
    const fakeDb = makeFakeDb();
    (SQLite.openDatabaseAsync as jest.Mock).mockResolvedValue(fakeDb);

    await openDatabaseAtPath('/data/user/0/com.shiftwallet.app/files/SQLite/shiftwallet_real.db');

    expect(SQLite.openDatabaseAsync).toHaveBeenCalledWith(
      'shiftwallet_real.db',
      undefined,
      '/data/user/0/com.shiftwallet.app/files/SQLite',
    );
    expect(fakeDb.execAsync).toHaveBeenCalledWith('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  });

  it('fails closed when encryption key is provided but binary lacks SQLCipher (PRAGMA cipher_version empty)', async () => {
    const fakeDb = makeFakeDb({ cipherVersion: null });
    (SQLite.openDatabaseAsync as jest.Mock).mockResolvedValue(fakeDb);

    let caught: unknown;
    try {
      await openDatabaseAtPath('/data/user/0/com.shiftwallet.app/files/SQLite/shiftwallet_real.db', {
        encryptionKeyHex: 'a'.repeat(64),
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PersistenceError);
    expect((caught as PersistenceError).code).toBe('SQLCIPHER_NOT_AVAILABLE');
    expect(fakeDb.closeAsync).toHaveBeenCalledTimes(1);
  });

  it('sets PRAGMA key when PRAGMA cipher_version confirms SQLCipher is present', async () => {
    const fakeDb = makeFakeDb({ cipherVersion: '4.6.1 community' });
    (SQLite.openDatabaseAsync as jest.Mock).mockResolvedValue(fakeDb);

    const key = '0123456789abcdef'.repeat(4);
    await openDatabaseAtPath('/data/user/0/com.shiftwallet.app/files/SQLite/shiftwallet_real.db', {
      encryptionKeyHex: key,
    });

    expect(fakeDb.execAsync).toHaveBeenCalledWith(`PRAGMA key = "x'${key}'"`);
    expect(fakeDb.closeAsync).not.toHaveBeenCalled();
  });

  it('fails closed if PRAGMA database_list reports an unexpected filename', async () => {
    const fakeDb = makeFakeDb({ dbListFile: '/data/wrong_dir/other.db' });
    (SQLite.openDatabaseAsync as jest.Mock).mockResolvedValue(fakeDb);

    let caught: unknown;
    try {
      await openDatabaseAtPath('/data/user/0/com.shiftwallet.app/files/SQLite/shiftwallet_real.db');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PersistenceError);
    expect((caught as PersistenceError).code).toBe('DATABASE_PATH_MISMATCH');
    expect(fakeDb.closeAsync).toHaveBeenCalledTimes(1);
  });
});
