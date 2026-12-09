// Time is read only through the injected Clock (src/clock.ts). This guards against regressions.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const ALLOWED = new Set(['clock.ts']);
const READS_SYSTEM_TIME = /\bDate\.now\s*\(|\bnew Date\s*\(\s*\)|performance\.now\s*\(|\bCURRENT_(TIMESTAMP|DATE|TIME)\b|'now'/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

it('reads the system time only in src/clock.ts', () => {
  const offenders = sourceFiles(SRC)
    .map((path) => relative(SRC, path))
    .filter((file) => !ALLOWED.has(file) && !file.startsWith('db/migrations'))
    .filter((file) => READS_SYSTEM_TIME.test(readFileSync(join(SRC, file), 'utf8')));
  expect(offenders).toEqual([]);
});
