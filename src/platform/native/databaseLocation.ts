import * as SQLite from 'expo-sqlite';

import {
  DEMO_DATABASE_FILE,
  REAL_DATABASE_FILE,
  type DatabaseKind,
} from './databaseNames';

export { DEMO_DATABASE_FILE, REAL_DATABASE_FILE, type DatabaseKind };

/**
 * Single owner of every database path on device (Engineering Lesson 15 / B-110).
 * Always rooted in `SQLite.defaultDatabaseDirectory`, never `Paths.document`.
 */
export function sqliteDirectory(): string {
  const directory = SQLite.defaultDatabaseDirectory;
  return directory.endsWith('/') ? directory : `${directory}/`;
}

export function databasePathIn(directory: string, name: string): string {
  const base = directory.endsWith('/') ? directory : `${directory}/`;
  return `${base}${name}`;
}

export function fileUriOf(path: string): string {
  if (path.startsWith('file://') || path.startsWith('content://')) {
    return path;
  }
  return `file://${path}`;
}

export function plainPathOf(uri: string): string {
  return uri.startsWith('file://') ? uri.slice('file://'.length) : uri;
}

export interface ShiftWalletDatabasePaths {
  readonly sqliteDirectory: string;
  readonly realPath: string;
  readonly demoPath: string;
}

export function resolveDatabasePaths(sqliteDir: string): ShiftWalletDatabasePaths {
  const base = sqliteDir.endsWith('/') ? sqliteDir : `${sqliteDir}/`;
  return {
    sqliteDirectory: base,
    realPath: databasePathIn(base, REAL_DATABASE_FILE),
    demoPath: databasePathIn(base, DEMO_DATABASE_FILE),
  };
}

export function pathForKind(sqliteDir: string, kind: DatabaseKind): string {
  const paths = resolveDatabasePaths(sqliteDir);
  return kind === 'REAL' ? paths.realPath : paths.demoPath;
}
