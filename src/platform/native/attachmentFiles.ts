import { Directory, File, Paths } from 'expo-file-system';

import { DomainError } from '../../core/domain/errors';
import type { AttachmentStorageGateway } from '../../services/phase5/attachmentVaultService';

const VAULT_ROOT_NAME = 'shiftwallet_vault';

function resolveVaultFile(relPath: string): File {
  const normalized = relPath.replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\\')) {
    throw new DomainError('ATTACHMENT_INVALID', 'Invalid attachment vault relative path');
  }
  const parts = normalized.split('/').filter((p) => p.length > 0);
  if (parts.length < 1 || parts.length > 2) {
    throw new DomainError('ATTACHMENT_INVALID', 'Attachment path must be inside vault root');
  }
  const root = new Directory(Paths.document, VAULT_ROOT_NAME);
  if (!root.exists) {
    root.create({ intermediates: true, idempotent: true });
  }
  if (parts.length === 2) {
    const sub = new Directory(root, parts[0]!);
    if (!sub.exists) {
      sub.create({ intermediates: true, idempotent: true });
    }
    return new File(sub, parts[1]!);
  }
  return new File(root, parts[0]!);
}

/**
 * Native app-private encrypted attachment storage gateway using `expo-file-system`.
 * Stores ONLY AES-256-GCM ciphertext blobs under `Paths.document/shiftwallet_vault/`.
 */
export const nativeAttachmentStorageGateway: AttachmentStorageGateway = {
  async writeEncryptedBytes(relPath: string, ciphertext: Uint8Array): Promise<void> {
    const file = resolveVaultFile(relPath);
    file.write(ciphertext);
  },

  async readEncryptedBytes(relPath: string): Promise<Uint8Array | null> {
    const file = resolveVaultFile(relPath);
    if (!file.exists) return null;
    return file.bytes();
  },

  async deleteEncryptedBytes(relPath: string): Promise<void> {
    const file = resolveVaultFile(relPath);
    if (file.exists) {
      file.delete();
    }
  },
};
