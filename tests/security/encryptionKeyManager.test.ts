import { PersistenceError } from '../../src/core/domain/errors';
import {
  deriveWrongTestKeyHex,
  EncryptionKeyManager,
  isPlaintextSqliteHeader,
  type KeyStorePort,
  type RandomBytesPort,
} from '../../src/services/security/encryptionKeyManager';

function makeMemoryKeyStore(initial?: Record<string, string>): KeyStorePort {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    async getItem(key) {
      return map.get(key) ?? null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async deleteItem(key) {
      map.delete(key);
    },
  };
}

function makeFixedRandom(fillByte: number): RandomBytesPort {
  return {
    async getRandomBytes(length) {
      return new Uint8Array(length).fill(fillByte);
    },
  };
}

describe('EncryptionKeyManager & SQLCipher header/key guards (Phase 2 Mandates #2 & #3)', () => {
  it('provisions a 64-hex 256-bit key on clean install, verifies read-back, and reuses it on restart', async () => {
    const store = makeMemoryKeyStore();
    const mgr = new EncryptionKeyManager(store, makeFixedRandom(0xab));

    const key1 = await mgr.getOrCreateDatabaseKeyHex({ databaseAlreadyExists: false });
    expect(key1).toBe('ab'.repeat(32));

    // Subsequent launch (DB now exists) reuses exact same key without regenerating
    const mgr2 = new EncryptionKeyManager(store, makeFixedRandom(0xcd));
    const key2 = await mgr2.getOrCreateDatabaseKeyHex({ databaseAlreadyExists: true });
    expect(key2).toBe(key1);
  });

  it('FAILS CLOSED when DB exists on disk but Keystore has no master key (no silent key regeneration)', async () => {
    const store = makeMemoryKeyStore();
    const mgr = new EncryptionKeyManager(store, makeFixedRandom(0x11));

    let caught: unknown;
    try {
      await mgr.getOrCreateDatabaseKeyHex({ databaseAlreadyExists: true });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PersistenceError);
    expect((caught as PersistenceError).code).toBe('SQLCIPHER_KEY_MISSING_FOR_EXISTING_DB');
  });

  it('FAILS CLOSED when Keystore contains a malformed key (no plaintext fallback)', async () => {
    const store = makeMemoryKeyStore({ 'shiftwallet.db.master_key.v1': 'not-a-valid-hex-key' });
    const mgr = new EncryptionKeyManager(store, makeFixedRandom(0x22));

    let caught: unknown;
    try {
      await mgr.getOrCreateDatabaseKeyHex({ databaseAlreadyExists: false });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PersistenceError);
    expect((caught as PersistenceError).code).toBe('SQLCIPHER_KEY_INVALID');
  });

  it('FAILS CLOSED if Keystore write cannot be verified on read-back', async () => {
    const brokenStore: KeyStorePort = {
      async getItem() {
        return null; // Simulates silently dropped write
      },
      async setItem() {
        return undefined;
      },
      async deleteItem() {
        return undefined;
      },
    };
    const mgr = new EncryptionKeyManager(brokenStore, makeFixedRandom(0x33));

    let caught: unknown;
    try {
      await mgr.getOrCreateDatabaseKeyHex({ databaseAlreadyExists: false });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PersistenceError);
    expect((caught as PersistenceError).code).toBe('SQLCIPHER_KEY_WRITE_FAILED');
  });

  it('distinguishes plaintext SQLite header from random SQLCipher ciphertext salt', () => {
    const plaintext = new TextEncoder().encode('SQLite format 3\0');
    const ciphertext = new Uint8Array(16).fill(0x9a);
    expect(isPlaintextSqliteHeader(plaintext)).toBe(true);
    expect(isPlaintextSqliteHeader(ciphertext)).toBe(false);
  });

  it('deriveWrongTestKeyHex always produces a different valid 64-hex key', () => {
    const valid = '0123456789abcdef'.repeat(4);
    const wrong = deriveWrongTestKeyHex(valid);
    expect(wrong).not.toBe(valid);
    expect(wrong).toMatch(/^[0-9a-f]{64}$/);
  });
});
