import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../');

function collectFiles(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe('Maestro flows reference only testIDs that actually exist in shipped source (Lesson 32)', () => {
  const sourceText = [...collectFiles(join(ROOT, 'src'), ['.ts', '.tsx']), ...collectFiles(join(ROOT, 'app'), ['.ts', '.tsx'])]
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');

  const flowFiles = collectFiles(join(ROOT, '.maestro'), ['.yaml', '.yml']);

  it('has at least one Maestro flow', () => {
    expect(flowFiles.length).toBeGreaterThan(0);
  });

  it('every id: in every .maestro/*.yaml exists in src/ or app/', () => {
    const missing: string[] = [];
    for (const file of flowFiles) {
      const yaml = readFileSync(file, 'utf8');
      for (const match of yaml.matchAll(/^\s*id:\s*([A-Za-z0-9_-]+)\s*$/gm)) {
        const id = match[1]!;
        if (!sourceText.includes(`'${id}'`) && !sourceText.includes(`"${id}"`)) {
          missing.push(`${file.replace(ROOT, '')}: ${id}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
