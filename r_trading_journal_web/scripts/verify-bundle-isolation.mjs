#!/usr/bin/env node
/**
 * Guards ADR-52's core invariant: the USER app bundle (`build/`) contains
 * zero admin bytes. The isolation is structural (separate Vite module
 * graphs), but a future accidental `import ... from '../../admin/src/...'`
 * in user-app code would compile fine and silently re-leak the admin
 * surface — this guard turns that mistake into a loud CI failure.
 *
 * Bidirectional, like prisma/partial-index-guard.sql on the backend: every
 * canary must be ABSENT from `build/` and PRESENT in `build-admin/`. The
 * present-check keeps the guard from rotting — if an admin endpoint or
 * i18n key is ever renamed, the guard fails loudly instead of silently
 * matching nothing forever.
 *
 * Run after BOTH builds:  npm run build && npm run build:admin
 *                         npm run verify:bundle-isolation
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Literal strings that only exist in admin code: two API paths from
// admin/src/api.ts and one i18n key from admin/src/locales/*.json.
const CANARIES = [
  '/admin/entitlement-catalog',
  '/admin/ai-usage',
  'tabAiUsage',
];

function collectText(dir) {
  let text = '';
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      text += collectText(path);
    } else if (/\.(js|css|html|json)$/.test(entry)) {
      text += readFileSync(path, 'utf8');
    }
  }
  return text;
}

let failed = false;

for (const [dir, label] of [
  ['build', 'user'],
  ['build-admin', 'admin'],
]) {
  if (!existsSync(dir)) {
    console.error(
      `bundle-isolation: ${dir}/ missing — run \`npm run build\` and \`npm run build:admin\` first.`,
    );
    process.exit(1);
  }
  const text = collectText(dir);
  for (const canary of CANARIES) {
    const found = text.includes(canary);
    if (label === 'user' && found) {
      console.error(
        `bundle-isolation: FAIL — canary "${canary}" found in the USER bundle (${dir}/). Admin code is leaking into the user app.`,
      );
      failed = true;
    }
    if (label === 'admin' && !found) {
      console.error(
        `bundle-isolation: FAIL — canary "${canary}" NOT found in the admin bundle (${dir}/). The canary has rotted (renamed admin endpoint/key?) — update CANARIES in this script.`,
      );
      failed = true;
    }
  }
}

if (failed) process.exit(1);
console.log(
  `bundle-isolation: OK — ${CANARIES.length} canaries absent from build/, present in build-admin/.`,
);
