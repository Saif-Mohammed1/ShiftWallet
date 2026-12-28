import { Directory, File, Paths } from 'expo-file-system';

import type { RestoreFileGateway } from '../../services/backup/restoreToNewFile';
import { fileUriOf } from './databaseLocation';

/**
 * On-device `.swbak` storage and atomic database file gateway (B-110 / B-119 / B-133).
 *
 * - Backups are stored outside the SQLite directory under `Paths.document/backups`
 *   (and can also be read from any explicit path/URI for cross-install restores).
 * - Every native file `copy`/`move` is strictly `await`ed (B-133).
 * - `-wal` and `-shm` sidecars are always deleted alongside active/scratch swaps (B-119).
 */
export function backupsDirectory(): Directory {
  const dir = new Directory(Paths.document, 'backups');
  if (!dir.exists) {
    dir.create({ intermediates: true });
  }
  return dir;
}

export function swbakFilePath(createdAtUtc: string, label = 'shiftwallet'): string {
  const stamp = createdAtUtc.replace(/[^0-9]/g, '').slice(0, 14);
  return new File(backupsDirectory(), `${label}-${stamp}.swbak`).uri;
}

export function writeSwbakFile(bytes: Uint8Array, targetUri: string): string {
  const file = new File(fileUriOf(targetUri));
  if (file.exists) {
    file.delete();
  }
  file.create({ intermediates: true, overwrite: true });
  // writeSync (not async write) prevents B-133 race where an immediate read sees 0 bytes.
  file.writeSync(bytes);
  if (!file.exists || file.size !== bytes.byteLength) {
    throw new Error(`Backup write verification failed at ${targetUri}`);
  }
  return file.uri;
}

export async function readSwbakFile(targetUri: string): Promise<Uint8Array> {
  const file = new File(fileUriOf(targetUri));
  if (!file.exists) {
    throw new Error(`Backup file does not exist: ${targetUri}`);
  }
  return file.bytes();
}

export interface BackupFileInfo {
  readonly uri: string;
  readonly fileName: string;
  readonly size: number;
}

export function listSwbakFiles(): readonly BackupFileInfo[] {
  const dir = backupsDirectory();
  return dir
    .list()
    .filter((entry): entry is File => entry instanceof File && entry.name.endsWith('.swbak'))
    .map((file) => ({
      uri: file.uri,
      fileName: file.name,
      size: file.size,
    }))
    .sort((a, b) => b.fileName.localeCompare(a.fileName));
}

export const deviceRestoreFileGateway: RestoreFileGateway = {
  async removeIfExists(path: string): Promise<void> {
    for (const suffix of ['', '-wal', '-shm']) {
      const f = new File(fileUriOf(`${path}${suffix}`));
      if (f.exists) {
        f.delete();
      }
    }
  },

  async swap(activePath: string, newPath: string, previousPath: string): Promise<void> {
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = new File(fileUriOf(`${activePath}${suffix}`));
      if (sidecar.exists) {
        sidecar.delete();
      }
    }

    const active = new File(fileUriOf(activePath));
    const next = new File(fileUriOf(newPath));

    let movedActiveToPrevious = false;
    if (active.exists) {
      const previous = new File(fileUriOf(previousPath));
      if (previous.exists) {
        previous.delete();
      }
      // Strictly awaited (B-133) so delete never races copy.
      await active.copy(previous);
      active.delete();
      movedActiveToPrevious = true;
    }

    // Clear any sidecars beside newPath before moving it into place.
    for (const suffix of ['-wal', '-shm']) {
      const nextSidecar = new File(fileUriOf(`${newPath}${suffix}`));
      if (nextSidecar.exists) {
        nextSidecar.delete();
      }
    }

    try {
      await next.move(new File(fileUriOf(activePath)));
    } catch (err) {
      if (movedActiveToPrevious) {
        const prev = new File(fileUriOf(previousPath));
        const restoredActive = new File(fileUriOf(activePath));
        if (prev.exists && !restoredActive.exists) {
          await prev.copy(restoredActive);
        }
      }
      throw err;
    }
  },

  async exists(path: string): Promise<boolean> {
    return new File(fileUriOf(path)).exists;
  },
};
