import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { unzipSync, zipSync } from 'fflate';

import { PersistenceError } from '../../core/domain/errors';
import type { SqlDriver, SqlValue } from '../../core/ports/storage';
import { readDatabaseKind } from '../../data/db/migrator';
import { LATEST_SCHEMA_VERSION } from '../../data/migrations';
import type { DatabaseKind } from '../../platform/native/databaseNames';
import type { RandomBytesPort } from '../security/encryptionKeyManager';

export const SWBAK_FORMAT_VERSION = 2;
export const SWBAK_APP_VERSION = '0.5.1';
export const SWBAK_KDF_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const KEY_BYTES = 32;

export interface SnapshotTable {
  readonly name: string;
  readonly rows: readonly Readonly<Record<string, SqlValue>>[];
}

export interface SnapshotAttachmentEntry {
  readonly id: string;
  readonly sha256: string;
  readonly contentBase64: string;
}

export interface DatabaseSnapshot {
  readonly formatVersion: number;
  readonly schemaVersion: number;
  readonly createdAtUtc: string;
  readonly kind: DatabaseKind;
  readonly tables: readonly SnapshotTable[];
  readonly attachments?: readonly SnapshotAttachmentEntry[];
  readonly checksumSha256: string;
}

export interface SwbakManifest {
  readonly formatVersion: number;
  readonly appVersion: string;
  readonly schemaVersion: number;
  readonly databaseKind: DatabaseKind;
  readonly createdAtUtc: string;
  readonly tableCount: number;
  readonly rowCount: number;
  readonly attachmentCount?: number;
  readonly kdf: {
    readonly algorithm: 'PBKDF2-HMAC-SHA256';
    readonly iterations: number;
    readonly saltHex: string;
  };
  readonly cipher: {
    readonly algorithm: 'AES-256-GCM';
    readonly nonceHex: string;
  };
  readonly payloadSha256: string;
  readonly plaintextSha256: string;
}

/** Never copied across restores; rebuilt from migrations or target file identity. */
const EXCLUDED_SNAPSHOT_TABLES = new Set(['database_identity', 'schema_migration']);

function canonicalizeRow(row: Readonly<Record<string, SqlValue>>): Record<string, SqlValue> {
  const keys = Object.keys(row).sort();
  const sorted: Record<string, SqlValue> = {};
  for (const k of keys) {
    sorted[k] = row[k] ?? null;
  }
  return sorted;
}

export function computeTablesChecksumSha256(tables: readonly SnapshotTable[]): string {
  const normalized = [...tables]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({
      name: t.name,
      rows: t.rows
        .map(canonicalizeRow)
        .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
    }));
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(normalized))));
}

export function computeBytesSha256Hex(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

function buildAad(manifest: {
  readonly formatVersion: number;
  readonly schemaVersion: number;
  readonly databaseKind: DatabaseKind;
  readonly createdAtUtc: string;
  readonly plaintextSha256: string;
}): Uint8Array {
  return utf8ToBytes(
    `shiftwallet-swbak-v${manifest.formatVersion}|${manifest.schemaVersion}|${manifest.databaseKind}|${manifest.createdAtUtc}|${manifest.plaintextSha256}`,
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? alphabet[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? alphabet[triple & 63] : '=';
  }
  return out;
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(128).fill(255);
  for (let i = 0; i < alphabet.length; i += 1) {
    lookup[alphabet.charCodeAt(i)] = i;
  }
  const padLen = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = Math.floor((clean.length * 3) / 4) - padLen;
  const out = new Uint8Array(outLen);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const v0 = lookup[clean.charCodeAt(i)] ?? 0;
    const v1 = lookup[clean.charCodeAt(i + 1)] ?? 0;
    const v2 = clean[i + 2] === '=' ? 0 : (lookup[clean.charCodeAt(i + 2)] ?? 0);
    const v3 = clean[i + 3] === '=' ? 0 : (lookup[clean.charCodeAt(i + 3)] ?? 0);
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (pos < outLen) out[pos++] = (triple >> 16) & 0xff;
    if (pos < outLen) out[pos++] = (triple >> 8) & 0xff;
    if (pos < outLen) out[pos++] = triple & 0xff;
  }
  return out;
}

/**
 * Exports a consistent logical snapshot of every user data table (flushing WAL first),
 * optionally including decrypted portable attachment blobs (`.swbak` formatVersion 2).
 * Works identically on encrypted SQLCipher on Android and `better-sqlite3` in Jest.
 */
export async function createDatabaseSnapshot(
  driver: SqlDriver,
  createdAtUtc: string,
  options?: {
    readonly attachments?: readonly { readonly id: string; readonly sha256: string; readonly plaintextBytes: Uint8Array }[];
  },
): Promise<DatabaseSnapshot> {
  const kind = await readDatabaseKind(driver);
  if (kind === null) {
    throw new PersistenceError(
      'BACKUP_NO_IDENTITY',
      'Database has no database_identity row; refusing to create an unlabelled backup',
    );
  }

  // Ensure WAL pages are checkpointed before reading consistent snapshot tables.
  try {
    await driver.execute('PRAGMA wal_checkpoint(PASSIVE);');
  } catch {
    // Non-WAL in-memory DBs ignore wal_checkpoint cleanly.
  }

  const versionRow = await driver.get<{ user_version: number }>('PRAGMA user_version');
  const schemaVersion = versionRow?.user_version ?? LATEST_SCHEMA_VERSION;

  const tableRows = await driver.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC",
  );
  const tableNames = tableRows
    .map((r) => r.name)
    .filter((name) => !EXCLUDED_SNAPSHOT_TABLES.has(name));

  const tables: SnapshotTable[] = [];
  for (const name of tableNames) {
    const rows = await driver.all<Record<string, SqlValue>>(`SELECT * FROM "${name}"`);
    tables.push({
      name,
      rows: rows.map(canonicalizeRow),
    });
  }

  const attachments: SnapshotAttachmentEntry[] | undefined =
    options?.attachments && options.attachments.length > 0
      ? options.attachments.map((a) => ({
          id: a.id,
          sha256: a.sha256,
          contentBase64: bytesToBase64(a.plaintextBytes),
        }))
      : undefined;

  return {
    formatVersion: SWBAK_FORMAT_VERSION,
    schemaVersion,
    createdAtUtc,
    kind,
    tables,
    ...(attachments ? { attachments } : {}),
    checksumSha256: computeTablesChecksumSha256(tables),
  };
}

export function assertValidSnapshot(snapshot: DatabaseSnapshot): void {
  if (snapshot.formatVersion > SWBAK_FORMAT_VERSION) {
    throw new PersistenceError(
      'BACKUP_UNSUPPORTED_VERSION',
      `Backup format v${snapshot.formatVersion} is newer than supported v${SWBAK_FORMAT_VERSION}`,
    );
  }
  if (snapshot.kind !== 'REAL' && snapshot.kind !== 'SYNTHETIC') {
    throw new PersistenceError('BACKUP_INVALID', 'Backup has invalid database kind');
  }
  const actual = computeTablesChecksumSha256(snapshot.tables);
  if (actual !== snapshot.checksumSha256) {
    throw new PersistenceError(
      'BACKUP_CHECKSUM_MISMATCH',
      'Backup table checksum does not match snapshot contents',
    );
  }
  if (snapshot.attachments) {
    for (const att of snapshot.attachments) {
      const decoded = base64ToBytes(att.contentBase64);
      if (computeBytesSha256Hex(decoded) !== att.sha256) {
        throw new PersistenceError(
          'BACKUP_ATTACHMENT_CHECKSUM_MISMATCH',
          `Backup attachment ${att.id} checksum does not match payload`,
        );
      }
    }
  }
}

/**
 * Encrypts a database snapshot with AES-256-GCM + PBKDF2-HMAC-SHA256 (100,000 rounds)
 * and packages `manifest.json` + `payload.enc` into a `.swbak` ZIP archive.
 *
 * Portable across fresh installs and new devices (Mandate #5): encrypted with the
 * user's backup password, NOT tied to the originating device's Android Keystore key.
 */
export async function sealEncryptedSwbak(
  snapshot: DatabaseSnapshot,
  password: string,
  randomBytes: RandomBytesPort,
  options?: { readonly kdfIterations?: number },
): Promise<{ readonly bytes: Uint8Array; readonly manifest: SwbakManifest }> {
  if (typeof password !== 'string' || password.length < 6) {
    throw new PersistenceError(
      'BACKUP_PASSWORD_WEAK',
      'Backup password must be at least 6 characters long',
    );
  }
  assertValidSnapshot(snapshot);

  const iterations = options?.kdfIterations ?? SWBAK_KDF_ITERATIONS;
  const salt = await randomBytes.getRandomBytes(SALT_BYTES);
  const nonce = await randomBytes.getRandomBytes(NONCE_BYTES);

  const plaintextBytes = utf8ToBytes(JSON.stringify(snapshot));
  const plaintextSha256 = computeBytesSha256Hex(plaintextBytes);

  const key = pbkdf2(sha256, utf8ToBytes(password), salt, {
    c: iterations,
    dkLen: KEY_BYTES,
  });

  const formatVersion = snapshot.formatVersion || SWBAK_FORMAT_VERSION;
  const aad = buildAad({
    formatVersion,
    schemaVersion: snapshot.schemaVersion,
    databaseKind: snapshot.kind,
    createdAtUtc: snapshot.createdAtUtc,
    plaintextSha256,
  });

  const cipher = gcm(key, nonce, aad);
  const ciphertext = cipher.encrypt(plaintextBytes);
  const payloadSha256 = computeBytesSha256Hex(ciphertext);

  const rowCount = snapshot.tables.reduce((sum, t) => sum + t.rows.length, 0);
  const attachmentCount = snapshot.attachments?.length ?? 0;
  const manifest: SwbakManifest = {
    formatVersion,
    appVersion: SWBAK_APP_VERSION,
    schemaVersion: snapshot.schemaVersion,
    databaseKind: snapshot.kind,
    createdAtUtc: snapshot.createdAtUtc,
    tableCount: snapshot.tables.length,
    rowCount,
    attachmentCount,
    kdf: {
      algorithm: 'PBKDF2-HMAC-SHA256',
      iterations,
      saltHex: bytesToHex(salt),
    },
    cipher: {
      algorithm: 'AES-256-GCM',
      nonceHex: bytesToHex(nonce),
    },
    payloadSha256,
    plaintextSha256,
  };

  const archive = zipSync({
    'manifest.json': [utf8ToBytes(JSON.stringify(manifest, null, 2)), { level: 0 }],
    'payload.enc': [ciphertext, { level: 0 }],
  });

  return { bytes: archive, manifest };
}

/**
 * Inspects unencrypted manifest metadata for Restore Preview (S04) before decrypting.
 * Fails closed on malformed ZIP or missing/unsupported manifest.
 */
export function inspectSwbakManifest(swbakBytes: Uint8Array): SwbakManifest {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(swbakBytes);
  } catch {
    throw new PersistenceError('BACKUP_CORRUPTED', 'Backup file is not a valid .swbak ZIP archive');
  }

  const manifestBytes = entries['manifest.json'];
  const payloadBytes = entries['payload.enc'];
  if (!manifestBytes || !payloadBytes || payloadBytes.length < 16) {
    throw new PersistenceError(
      'BACKUP_CORRUPTED',
      'Backup archive is missing required manifest.json or payload.enc',
    );
  }

  let parsed: SwbakManifest;
  try {
    const decoder = new TextDecoder();
    parsed = JSON.parse(decoder.decode(manifestBytes)) as SwbakManifest;
  } catch {
    throw new PersistenceError('BACKUP_CORRUPTED', 'Backup manifest.json is malformed');
  }

  if (
    typeof parsed.formatVersion !== 'number' ||
    parsed.formatVersion > SWBAK_FORMAT_VERSION ||
    (parsed.databaseKind !== 'REAL' && parsed.databaseKind !== 'SYNTHETIC') ||
    parsed.kdf?.algorithm !== 'PBKDF2-HMAC-SHA256' ||
    parsed.cipher?.algorithm !== 'AES-256-GCM'
  ) {
    throw new PersistenceError(
      'BACKUP_UNSUPPORTED_VERSION',
      'Backup manifest version or cryptographic parameters are unsupported',
    );
  }

  const actualPayloadSha = computeBytesSha256Hex(payloadBytes);
  if (actualPayloadSha !== parsed.payloadSha256) {
    throw new PersistenceError(
      'BACKUP_TAMPERED',
      'Encrypted payload checksum mismatch; backup file appears corrupted or tampered',
    );
  }

  return parsed;
}

/**
 * Decrypts and fully authenticates a `.swbak` archive using the user's password.
 * Fails closed on wrong password, tampered manifest, tampered ciphertext, or checksum drift (T19).
 */
export function openEncryptedSwbak(
  swbakBytes: Uint8Array,
  password: string,
): { readonly manifest: SwbakManifest; readonly snapshot: DatabaseSnapshot } {
  const manifest = inspectSwbakManifest(swbakBytes);
  const entries = unzipSync(swbakBytes);
  const payloadBytes = entries['payload.enc']!;

  let salt: Uint8Array;
  let nonce: Uint8Array;
  try {
    salt = hexToBytes(manifest.kdf.saltHex);
    nonce = hexToBytes(manifest.cipher.nonceHex);
  } catch {
    throw new PersistenceError('BACKUP_CORRUPTED', 'Backup cryptographic metadata is malformed');
  }

  const key = pbkdf2(sha256, utf8ToBytes(password), salt, {
    c: manifest.kdf.iterations,
    dkLen: KEY_BYTES,
  });
  const aad = buildAad(manifest);

  let plaintext: Uint8Array;
  try {
    const cipher = gcm(key, nonce, aad);
    plaintext = cipher.decrypt(payloadBytes);
  } catch {
    throw new PersistenceError(
      'BACKUP_WRONG_PASSWORD',
      'Wrong backup password or tampered backup file; active data left untouched',
    );
  }

  if (computeBytesSha256Hex(plaintext) !== manifest.plaintextSha256) {
    throw new PersistenceError(
      'BACKUP_TAMPERED',
      'Decrypted payload hash does not match manifest',
    );
  }

  let snapshot: DatabaseSnapshot;
  try {
    const decoder = new TextDecoder();
    snapshot = JSON.parse(decoder.decode(plaintext)) as DatabaseSnapshot;
  } catch {
    throw new PersistenceError('BACKUP_CORRUPTED', 'Decrypted backup JSON is malformed');
  }

  assertValidSnapshot(snapshot);
  if (snapshot.kind !== manifest.databaseKind) {
    throw new PersistenceError(
      'BACKUP_TAMPERED',
      'Snapshot database kind disagrees with manifest',
    );
  }

  return { manifest, snapshot };
}
