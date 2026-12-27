import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { splitDatabasePath } from '../../src/core/database/databasePaths';
import {
  DEMO_DATABASE_FILE,
  pathForKind,
  REAL_DATABASE_FILE,
  resolveDatabasePaths,
} from '../../src/platform/native/databaseLocation';

const ROOT = join(__dirname, '../../');

function sourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      found.push(...sourceFiles(path));
      continue;
    }
    if (entry.endsWith('.ts') || entry.endsWith('.tsx')) found.push(path);
  }
  return found;
}

const files = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'app'))];

describe('T64: single-sourced database paths guard (prevents B-110 / B-131)', () => {
  it('never opens expo-sqlite by a bare hardcoded filename outside openDatabaseAt.ts', () => {
    const offenders = files
      .filter((file) => !file.endsWith('openDatabaseAt.ts'))
      .filter((file) => /openDatabaseAsync\(/.test(readFileSync(file, 'utf8')));
    expect(offenders.map((f) => f.replace(ROOT, ''))).toEqual([]);
  });

  it('never constructs a .db file path under Paths.document', () => {
    const offenders = files.filter((file) =>
      /Paths\.document,\s*['"][^'"]*\.db['"]/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders.map((f) => f.replace(ROOT, ''))).toEqual([]);
  });

  it('spells database filenames in databaseNames.ts only', () => {
    const offenders = files
      .filter((file) => !file.endsWith('databaseNames.ts'))
      .filter((file) =>
        /['"]shiftwallet_(real|demo)\.db['"]/.test(readFileSync(file, 'utf8')),
      );
    expect(offenders.map((f) => f.replace(ROOT, ''))).toEqual([]);
  });

  it('splits absolute paths and file:// URIs into { directory, name } cleanly', () => {
    expect(splitDatabasePath('/data/user/0/com.shiftwallet.app/files/SQLite/shiftwallet_real.db')).toEqual({
      directory: '/data/user/0/com.shiftwallet.app/files/SQLite',
      name: REAL_DATABASE_FILE,
    });
    expect(splitDatabasePath('file:///data/SQLite/shiftwallet_demo.db')).toEqual({
      directory: '/data/SQLite',
      name: DEMO_DATABASE_FILE,
    });
  });

  it('resolves REAL and SYNTHETIC kinds to strictly separate files', () => {
    const paths = resolveDatabasePaths('/data/user/0/com.shiftwallet.app/files/SQLite');
    expect(paths.realPath).not.toBe(paths.demoPath);
    expect(pathForKind('/data/SQLite', 'REAL')).toBe(`/data/SQLite/${REAL_DATABASE_FILE}`);
    expect(pathForKind('/data/SQLite', 'SYNTHETIC')).toBe(`/data/SQLite/${DEMO_DATABASE_FILE}`);
  });
});
