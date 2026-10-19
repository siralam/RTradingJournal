// Rebuild dist/ if the source changed since the last build — and do nothing
// (in well under a second) if it did not.
//
// Why: both apps read this package's built dist/, never its src/. Without
// this, editing a file here (or pulling someone's change) leaves the apps,
// their dev servers and their tests silently running the OLD maths while
// staying green. Each app runs this script before `dev`, `start`, `test` and
// `build` (the npm `pre*` scripts in its package.json).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_DIR, STAMP_FILE, sourceHash } from './source-hash.mjs';

const current = sourceHash();
const built = existsSync(STAMP_FILE)
  ? readFileSync(STAMP_FILE, 'utf8').trim()
  : null;
if (built === current) process.exit(0);

if (!existsSync(join(PACKAGE_DIR, 'node_modules', '.bin', 'tsc'))) {
  console.error(
    '\n[@rtj/shared] dist/ is missing or out of date, and the package has no ' +
      'node_modules to rebuild it with. Run:\n\n' +
      '  cd packages/shared && npm ci\n',
  );
  process.exit(1);
}

console.log(
  built === null
    ? '[@rtj/shared] dist/ not built yet — building…'
    : '[@rtj/shared] source changed since the last build — rebuilding…',
);
execFileSync('node', [join(PACKAGE_DIR, 'scripts', 'build.mjs')], {
  stdio: 'inherit',
});
