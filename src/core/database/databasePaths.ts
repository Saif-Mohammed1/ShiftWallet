/**
 * Pure database path utilities.
 *
 * `expo-sqlite` strips leading slashes when handed an absolute path as a database name
 * and appends it under `defaultDatabaseDirectory` (Language Notebook B-131 / Lesson 34).
 * Every open call MUST split a path into `{ directory, name }` here and go through
 * `openDatabaseAtPath` so both name and directory are passed explicitly to expo-sqlite.
 */

export function sqliteDirectoryOf(directoryWithSlash: string): string {
  return directoryWithSlash.replace(/\/+$/, '');
}

export interface DatabaseFileLocation {
  readonly directory: string;
  readonly name: string;
}

export function splitDatabasePath(path: string): DatabaseFileLocation {
  const withoutScheme = path.startsWith('file://') ? path.slice('file://'.length) : path;
  const trimmed = withoutScheme.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  if (slash <= 0) {
    return { directory: '', name: trimmed };
  }
  return {
    directory: trimmed.slice(0, slash),
    name: trimmed.slice(slash + 1),
  };
}
