// Build the package twice from the same source:
//   dist/esm — ES modules, for Vite (the web app and its tests)
//   dist/cjs — CommonJS, for NestJS and jest (the backend)
// Each folder gets its own type files, so each kind of consumer reads types
// that match the module format it actually loads.
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_DIR, STAMP_FILE, sourceHash } from './source-hash.mjs';

const tsc = (project) =>
  execFileSync('npx', ['tsc', '-p', project], {
    cwd: PACKAGE_DIR,
    stdio: 'inherit',
  });

// Fingerprint BEFORE building, so a file edited during the build makes the
// next ensure-built run rebuild rather than trust a stale stamp.
const hash = sourceHash();
rmSync(join(PACKAGE_DIR, 'dist'), { recursive: true, force: true });
tsc('tsconfig.build.esm.json');
tsc('tsconfig.build.cjs.json');
// The package is "type": "module", so Node would read dist/cjs/*.js as ES
// modules without this marker.
writeFileSync(
  join(PACKAGE_DIR, 'dist/cjs/package.json'),
  '{ "type": "commonjs" }\n',
);
writeFileSync(STAMP_FILE, `${hash}\n`);
