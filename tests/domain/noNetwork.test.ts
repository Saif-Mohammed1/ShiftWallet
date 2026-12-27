import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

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

describe('S01: offline-first by construction (no network calls in shipped source)', () => {
  const files = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'app'))];

  it('contains no fetch, XMLHttpRequest, WebSocket, or axios calls', () => {
    const offenders = files.filter((file) => {
      const content = readFileSync(file, 'utf8');
      return /\b(fetch\s*\(|XMLHttpRequest|new\s+WebSocket|axios)\b/.test(content);
    });
    expect(offenders.map((f) => f.replace(ROOT, ''))).toEqual([]);
  });
});
