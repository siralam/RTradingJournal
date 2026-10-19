// A fingerprint of everything that decides what `dist/` contains: the
// library source (tests excluded), the build configs and the build script.
// `build.mjs` stores it in dist/; `ensure-built.mjs` compares against it.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const PACKAGE_DIR = new URL('..', import.meta.url).pathname;
export const STAMP_FILE = join(PACKAGE_DIR, 'dist', '.source-hash');

const FIXED_INPUTS = [
  'package.json',
  'tsconfig.json',
  'tsconfig.build.esm.json',
  'tsconfig.build.cjs.json',
  'scripts/build.mjs',
];

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
      ? [path]
      : [];
  });
}

export function sourceHash() {
  const files = [
    ...FIXED_INPUTS.map((f) => join(PACKAGE_DIR, f)),
    ...sourceFiles(join(PACKAGE_DIR, 'src')),
  ].sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(relative(PACKAGE_DIR, file));
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}
