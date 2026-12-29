import { gcm } from '@noble/ciphers/aes.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

import type { Clock } from '../../core/domain/clock';
import { DomainError, PersistenceError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import type { SqlDriver } from '../../core/ports/storage';
import type { RandomBytesPort } from '../security/encryptionKeyManager';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB hard limit
const SALT_BYTES = 16;
const NONCE_BYTES = 12;

export type AttachmentOwnerType = 'TXN' | 'PAY_PERIOD' | 'SHIFT';

export interface AttachmentRecord {
  readonly id: string;
  readonly bookId: string;
  readonly ownerType: AttachmentOwnerType;
  readonly ownerId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly saltHex: string;
  readonly nonceHex: string;
  readonly storageRelPath: string;
  readonly createdAtUtc: string;
}

export interface AttachmentStorageGateway {
  writeEncryptedBytes(relPath: string, ciphertext: Uint8Array): Promise<void>;
  readEncryptedBytes(relPath: string): Promise<Uint8Array | null>;
  deleteEncryptedBytes(relPath: string): Promise<void>;
}

export interface PortableAttachmentBlob {
  readonly id: string;
  readonly sha256: string;
  readonly plaintextBytes: Uint8Array;
}

interface AttachmentRow {
  id: string;
  book_id: string;
  owner_type: AttachmentOwnerType;
  owner_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  salt_hex: string;
  nonce_hex: string;
  storage_rel_path: string;
  created_at_utc: string;
}

function sanitizeFileName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new DomainError('ATTACHMENT_INVALID', 'Attachment filename contains illegal path characters');
  }
  return trimmed.slice(0, 140);
}

function derivePerFileKey(masterKeyHex: string, attachmentId: string, salt: Uint8Array): Uint8Array {
  const masterBytes = hexToBytes(masterKeyHex);
  const info = utf8ToBytes(`shiftwallet-att-v1|${attachmentId}|${bytesToHex(salt)}`);
  return hmac(sha256, masterBytes, info);
}

function buildAttachmentAad(attachmentId: string, bookId: string, sha256Hex: string): Uint8Array {
  return utf8ToBytes(`sw-att-v1|${attachmentId}|${bookId}|${sha256Hex}`);
}

function mapAttachment(r: AttachmentRow): AttachmentRecord {
  return {
    id: r.id,
    bookId: r.book_id,
    ownerType: r.owner_type,
    ownerId: r.owner_id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    sha256: r.sha256,
    saltHex: r.salt_hex,
    nonceHex: r.nonce_hex,
    storageRelPath: r.storage_rel_path,
    createdAtUtc: r.created_at_utc,
  };
}

/** In-memory vault storage gateway for Jest / unit tests. */
export class InMemoryAttachmentStorageGateway implements AttachmentStorageGateway {
  readonly files = new Map<string, Uint8Array>();

  async writeEncryptedBytes(relPath: string, ciphertext: Uint8Array): Promise<void> {
    this.files.set(relPath, new Uint8Array(ciphertext));
  }

  async readEncryptedBytes(relPath: string): Promise<Uint8Array | null> {
    const found = this.files.get(relPath);
    return found ? new Uint8Array(found) : null;
  }

  async deleteEncryptedBytes(relPath: string): Promise<void> {
    this.files.delete(relPath);
  }
}

/**
 * Phase 5 Encrypted Attachments Vault Service.
 *
 * Every attachment (receipt, invoice, payslip) is encrypted at rest with a dedicated
 * per-file AES-256-GCM key derived from the device master key + random salt/nonce.
 * Ciphertext blobs live under app-private storage (`attachments/<id>.enc`), never world-readable cache.
 */
export class AttachmentVaultService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly storage: AttachmentStorageGateway,
    private readonly getMasterKeyHex: () => string,
    private readonly randomBytes: RandomBytesPort,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async attachFile(params: {
    readonly bookId: string;
    readonly ownerType: AttachmentOwnerType;
    readonly ownerId: string;
    readonly fileName: string;
    readonly mimeType: string;
    readonly bytes: Uint8Array;
  }): Promise<AttachmentRecord> {
    const fileName = sanitizeFileName(params.fileName);
    if (params.bytes.byteLength === 0) {
      throw new DomainError('ATTACHMENT_INVALID', 'Attachment cannot be empty');
    }
    if (params.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new DomainError(
        'ATTACHMENT_INVALID',
        `Attachment exceeds maximum allowed size (${MAX_ATTACHMENT_BYTES} bytes)`,
      );
    }

    const id = this.ids.next('att');
    const relPath = `attachments/${id}.enc`;
    const plaintextSha256 = bytesToHex(sha256(params.bytes));
    const salt = await this.randomBytes.getRandomBytes(SALT_BYTES);
    const nonce = await this.randomBytes.getRandomBytes(NONCE_BYTES);
    const key = derivePerFileKey(this.getMasterKeyHex(), id, salt);
    const aad = buildAttachmentAad(id, params.bookId, plaintextSha256);
    const ciphertext = gcm(key, nonce, aad).encrypt(params.bytes);

    await this.storage.writeEncryptedBytes(relPath, ciphertext);

    const now = this.clock.nowIso();
    try {
      await this.driver.run(
        `INSERT INTO attachments (
          id, book_id, owner_type, owner_id, file_name, mime_type, size_bytes,
          sha256, salt_hex, nonce_hex, storage_rel_path, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          params.bookId,
          params.ownerType,
          params.ownerId,
          fileName,
          params.mimeType.trim() || 'application/octet-stream',
          params.bytes.byteLength,
          plaintextSha256,
          bytesToHex(salt),
          bytesToHex(nonce),
          relPath,
          now,
        ],
      );
    } catch (err) {
      await this.storage.deleteEncryptedBytes(relPath).catch(() => undefined);
      throw err;
    }

    const row = await this.driver.get<AttachmentRow>('SELECT * FROM attachments WHERE id = ?', [id]);
    return mapAttachment(row!);
  }

  async listAttachmentsForOwner(
    bookId: string,
    ownerType: AttachmentOwnerType,
    ownerId: string,
  ): Promise<readonly AttachmentRecord[]> {
    const rows = await this.driver.all<AttachmentRow>(
      `SELECT * FROM attachments
       WHERE book_id = ? AND owner_type = ? AND owner_id = ?
       ORDER BY created_at_utc DESC`,
      [bookId, ownerType, ownerId],
    );
    return rows.map(mapAttachment);
  }

  async listAllAttachments(bookId?: string): Promise<readonly AttachmentRecord[]> {
    const rows = bookId
      ? await this.driver.all<AttachmentRow>(
          'SELECT * FROM attachments WHERE book_id = ? ORDER BY created_at_utc DESC',
          [bookId],
        )
      : await this.driver.all<AttachmentRow>('SELECT * FROM attachments ORDER BY created_at_utc DESC');
    return rows.map(mapAttachment);
  }

  async readDecryptedAttachment(attachmentId: string): Promise<{
    readonly record: AttachmentRecord;
    readonly bytes: Uint8Array;
  }> {
    const row = await this.driver.get<AttachmentRow>('SELECT * FROM attachments WHERE id = ?', [
      attachmentId,
    ]);
    if (!row) {
      throw new DomainError('ATTACHMENT_INVALID', `Attachment not found: ${attachmentId}`);
    }
    const record = mapAttachment(row);
    const ciphertext = await this.storage.readEncryptedBytes(record.storageRelPath);
    if (!ciphertext) {
      throw new PersistenceError(
        'ATTACHMENT_BLOB_MISSING',
        `Encrypted vault file missing for attachment ${record.id}`,
      );
    }

    const salt = hexToBytes(record.saltHex);
    const nonce = hexToBytes(record.nonceHex);
    const key = derivePerFileKey(this.getMasterKeyHex(), record.id, salt);
    const aad = buildAttachmentAad(record.id, record.bookId, record.sha256);

    let plaintext: Uint8Array;
    try {
      plaintext = gcm(key, nonce, aad).decrypt(ciphertext);
    } catch {
      throw new PersistenceError(
        'ATTACHMENT_DECRYPT_FAILED',
        `Failed to decrypt or authenticate attachment ${record.id}`,
      );
    }

    const actualSha = bytesToHex(sha256(plaintext));
    if (actualSha !== record.sha256) {
      throw new PersistenceError(
        'ATTACHMENT_CHECKSUM_MISMATCH',
        `Attachment checksum mismatch for ${record.id}`,
      );
    }

    return { record, bytes: plaintext };
  }

  async deleteAttachment(attachmentId: string): Promise<void> {
    const row = await this.driver.get<AttachmentRow>('SELECT * FROM attachments WHERE id = ?', [
      attachmentId,
    ]);
    if (!row) return;
    await this.driver.run('DELETE FROM attachments WHERE id = ?', [attachmentId]);
    await this.storage.deleteEncryptedBytes(row.storage_rel_path).catch(() => undefined);
  }

  /**
   * Decrypts all attachments in the current vault for inclusion inside a password-encrypted
   * portable `.swbak` v2 backup (so they survive cross-device / cross-Keystore fresh installs).
   */
  async exportAllForPortableBackup(): Promise<readonly PortableAttachmentBlob[]> {
    const all = await this.listAllAttachments();
    const out: PortableAttachmentBlob[] = [];
    for (const rec of all) {
      const { bytes } = await this.readDecryptedAttachment(rec.id);
      out.push({ id: rec.id, sha256: rec.sha256, plaintextBytes: bytes });
    }
    return out;
  }

  /**
   * Re-encrypts restored `.swbak` v2 attachment plaintext blobs under the TARGET device's
   * Keystore master key with fresh salts/nonces, updating the restored `attachments` rows.
   */
  async importFromPortableBackup(blobs: readonly PortableAttachmentBlob[]): Promise<number> {
    let restored = 0;
    for (const blob of blobs) {
      const row = await this.driver.get<AttachmentRow>('SELECT * FROM attachments WHERE id = ?', [
        blob.id,
      ]);
      if (!row) continue;

      const actualSha = bytesToHex(sha256(blob.plaintextBytes));
      if (actualSha !== blob.sha256 || actualSha !== row.sha256) {
        throw new PersistenceError(
          'BACKUP_ATTACHMENT_CHECKSUM_MISMATCH',
          `Restored attachment checksum mismatch for ${blob.id}`,
        );
      }

      const salt = await this.randomBytes.getRandomBytes(SALT_BYTES);
      const nonce = await this.randomBytes.getRandomBytes(NONCE_BYTES);
      const key = derivePerFileKey(this.getMasterKeyHex(), row.id, salt);
      const aad = buildAttachmentAad(row.id, row.book_id, row.sha256);
      const ciphertext = gcm(key, nonce, aad).encrypt(blob.plaintextBytes);

      await this.storage.writeEncryptedBytes(row.storage_rel_path, ciphertext);
      await this.driver.run(
        'UPDATE attachments SET salt_hex = ?, nonce_hex = ? WHERE id = ?',
        [bytesToHex(salt), bytesToHex(nonce), row.id],
      );
      restored += 1;
    }
    return restored;
  }
}
