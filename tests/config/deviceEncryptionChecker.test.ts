import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';

const SCRIPT = join(__dirname, '../../.ci/check-encrypted-db.py');

/**
 * Anti-false-green test (Engineering Lessons §7):
 * Proves that `.ci/check-encrypted-db.py` FAILS on a plaintext SQLite database,
 * FAILS on a missing/too-small file, and PASSES on a real ciphertext-shaped database.
 */
describe('.ci/check-encrypted-db.py negative & positive verification', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-enc-chk-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('FAILS loudly when given a plaintext SQLite database (cannot falsely pass unencrypted DB)', () => {
    const plainDb = join(dir, 'plain.db');
    const verdict = join(dir, 'plain-verdict.txt');
    const db = new Database(plainDb);
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY); INSERT INTO t VALUES (1);');
    db.close();

    let exitCode = 0;
    try {
      execFileSync('python3', [SCRIPT, plainDb, verdict], { stdio: 'pipe' });
    } catch (err) {
      exitCode = (err as { status?: number }).status ?? 1;
    }

    expect(exitCode).toBe(1);
    const report = readFileSync(verdict, 'utf8');
    expect(report).toContain('FAIL header_check=PLAINTEXT_SQLITE_MAGIC_DETECTED');
    expect(report).toContain('FAIL plain_sqlite3_refusal=OPENED_AS_PLAINTEXT');
    expect(report).toContain('verdict=FAIL');
  });

  it('FAILS loudly when file is missing', () => {
    const missing = join(dir, 'missing.db');
    const verdict = join(dir, 'missing-verdict.txt');

    let exitCode = 0;
    try {
      execFileSync('python3', [SCRIPT, missing, verdict], { stdio: 'pipe' });
    } catch (err) {
      exitCode = (err as { status?: number }).status ?? 1;
    }
    expect(exitCode).toBe(1);
    expect(readFileSync(verdict, 'utf8')).toContain('verdict=FAIL');
  });

  it('PASSES when file is >= 4096 bytes of non-SQLite ciphertext refused by plain sqlite3', () => {
    const cipherDb = join(dir, 'cipher.db');
    const verdict = join(dir, 'cipher-verdict.txt');
    const buf = Buffer.alloc(8192);
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = (i * 73 + 19) & 0xff;
    }
    writeFileSync(cipherDb, buf);

    execFileSync('python3', [SCRIPT, cipherDb, verdict], { stdio: 'pipe' });
    const report = readFileSync(verdict, 'utf8');
    expect(report).toContain('PASS header_check=CIPHERTEXT');
    expect(report).toContain('PASS plain_sqlite3_refusal=REFUSED');
    expect(report).toContain('verdict=PASS');
  });
});
