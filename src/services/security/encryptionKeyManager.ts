import { sha256 } from '@noble/hashes/sha2.js';

import { PersistenceError } from '../../core/domain/errors';

/**
 * Master database encryption key lifecycle manager (ADR-005 / Phase 2 Mandates #2 & #3).
 *
 * Non-negotiable security rules:
 * 1. Never falls back to an unencrypted database if a key is missing or malformed.
 * 2. Never silently regenerates a key when an existing database file is already on disk
 *    (that would lock the user out or overwrite real data).
 * 3. Never logs or returns key material in diagnostic messages.
 * 4. Verifies every generated key by reading it back from Keystore before using it.
 */

export const MASTER_DB_KEY_STORAGE_ID = 'shiftwallet.db.master_key.v1';
export const HEX_KEY_LENGTH = 64; // 32 bytes = 256-bit key

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const SQLITE_PLAINTEXT_MAGIC = 'SQLite format 3\0';
const KEY_FINGERPRINT_DOMAIN = 'shiftwallet-sqlcipher-key-fp-v1:';

export interface KeyStorePort {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

export interface RandomBytesPort {
  getRandomBytes(byteLength: number): Promise<Uint8Array>;
}

export function isValidDatabaseKeyHex(value: string | null | undefined): value is string {
  return typeof value === 'string' && HEX_64_RE.test(value);
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Computes a non-reversible, domain-separated 16-hex-char fingerprint of a 256-bit key.
 * Safe for diagnostics & fresh-install key-distinctness verification without exposing
 * any raw key bytes (Owner Phase 2 conditional-approval Requirement #3).
 */
export function computeKeyFingerprint(validKeyHex: string): string {
  if (!isValidDatabaseKeyHex(validKeyHex)) {
    throw new PersistenceError(
      'SQLCIPHER_KEY_INVALID',
      'Cannot compute fingerprint from invalid hex key',
    );
  }
  const input = new TextEncoder().encode(`${KEY_FINGERPRINT_DOMAIN}${validKeyHex.toLowerCase()}`);
  const digest = sha256(input);
  return bytesToHex(digest.slice(0, 8));
}

/**
 * Inspects the first 16 raw bytes of a SQLite file on disk.
 * Plaintext SQLite always begins with ASCII "SQLite format 3\0".
 * A SQLCipher-encrypted file begins with a random 16-byte salt.
 */
export function isPlaintextSqliteHeader(headerBytes: Uint8Array): boolean {
  if (headerBytes.length < SQLITE_PLAINTEXT_MAGIC.length) {
    return false;
  }
  for (let i = 0; i < SQLITE_PLAINTEXT_MAGIC.length; i += 1) {
    if (headerBytes[i] !== SQLITE_PLAINTEXT_MAGIC.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/**
 * Derives a guaranteed-different valid 64-hex key for self-testing SQLCipher wrong-key refusal
 * without logging or exposing the real key.
 */
export function deriveWrongTestKeyHex(validKeyHex: string): string {
  if (!isValidDatabaseKeyHex(validKeyHex)) {
    throw new PersistenceError('SQLCIPHER_KEY_INVALID', 'Cannot derive wrong test key from invalid hex key');
  }
  const firstNibble = Number.parseInt(validKeyHex[0]!, 16);
  const flipped = ((firstNibble ^ 0xf) & 0xf).toString(16);
  return `${flipped}${validKeyHex.slice(1)}`;
}

export class EncryptionKeyManager {
  constructor(
    private readonly keyStore: KeyStorePort,
    private readonly randomBytes: RandomBytesPort,
    private readonly storageId: string = MASTER_DB_KEY_STORAGE_ID,
  ) {}

  async getOrCreateDatabaseKeyHex(params: {
    readonly databaseAlreadyExists: boolean;
  }): Promise<string> {
    const existing = await this.keyStore.getItem(this.storageId);

    if (existing !== null) {
      if (!isValidDatabaseKeyHex(existing)) {
        throw new PersistenceError(
          'SQLCIPHER_KEY_INVALID',
          'Stored database encryption key failed format validation; refusing plaintext fallback',
        );
      }
      return existing.toLowerCase();
    }

    // Fail closed: an existing database file with no Keystore key must NEVER silently
    // receive a freshly generated key or open unencrypted.
    if (params.databaseAlreadyExists) {
      throw new PersistenceError(
        'SQLCIPHER_KEY_MISSING_FOR_EXISTING_DB',
        'Existing encrypted database found on disk but Keystore has no master key',
      );
    }

    const raw = await this.randomBytes.getRandomBytes(32);
    if (raw.length !== 32) {
      throw new PersistenceError(
        'SQLCIPHER_KEY_INVALID',
        `Expected 32 random bytes for master key, received ${raw.length}`,
      );
    }
    const generatedHex = bytesToHex(raw).toLowerCase();
    if (!isValidDatabaseKeyHex(generatedHex)) {
      throw new PersistenceError('SQLCIPHER_KEY_INVALID', 'Generated master key is malformed');
    }

    await this.keyStore.setItem(this.storageId, generatedHex);
    const verifiedReadBack = await this.keyStore.getItem(this.storageId);
    if (verifiedReadBack !== generatedHex) {
      throw new PersistenceError(
        'SQLCIPHER_KEY_WRITE_FAILED',
        'Master encryption key could not be verified after writing to Keystore',
      );
    }
    return generatedHex;
  }

  async readExistingKeyHex(): Promise<string | null> {
    const existing = await this.keyStore.getItem(this.storageId);
    if (existing === null) return null;
    if (!isValidDatabaseKeyHex(existing)) {
      throw new PersistenceError('SQLCIPHER_KEY_INVALID', 'Stored master key is malformed');
    }
    return existing.toLowerCase();
  }
}
