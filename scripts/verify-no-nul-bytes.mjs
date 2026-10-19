#!/usr/bin/env node
// Fails when any git-tracked text/source file contains a NUL (\x00) byte.
//
// Why this exists: a NUL byte once landed inside a committed .ts file
// (import-symbol-resolver.service.ts — the symbolGroupKey separator was a
// literal \x00 instead of the documented space). BSD grep and file(1) then
// classified the whole file as BINARY and silently skipped it in every
// content search, so repo-wide sweeps missed real matches inside it for
// months. grep itself cannot be the guard — being blinded by the NUL is
// exactly the failure mode — hence this byte-level Node scan.
// ("Automate invariants, don't rely on memory.")
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// NOTE on `csv`: import-parser fixtures are scanned too. If a future fixture
// must intentionally embed a NUL to test malformed-input rejection, exempt
// that path explicitly here rather than dropping the extension.
const TEXT_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'mjs',
  'cjs',
  'json',
  'md',
  'yml',
  'yaml',
  'css',
  'html',
  'sql',
  'prisma',
  'sh',
  'svg',
  'txt',
  'xml',
  'csv',
  'toml',
  'conf',
  'webmanifest',
  'env',
  'example',
  'nvmrc',
  'gitignore',
  'dockerignore',
  'prettierrc',
  'prettierignore',
]);

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

let checked = 0;
const offenders = [];
for (const file of files) {
  const base = file.slice(file.lastIndexOf('/') + 1);
  // Extension from the BASENAME (a dotted directory must not leak into it).
  const dot = base.lastIndexOf('.');
  const ext = dot === -1 ? '' : base.slice(dot + 1).toLowerCase();
  // Extension whitelist (dotfiles like .nvmrc resolve via their "extension"),
  // plus Dockerfile/Caddyfile-style names incl. variants (Dockerfile.admin).
  if (
    !TEXT_EXTENSIONS.has(ext) &&
    !/^[A-Z][A-Za-z]*file(\.[A-Za-z0-9]+)?$/.test(base)
  ) {
    continue;
  }
  let buf;
  try {
    buf = readFileSync(file);
  } catch {
    continue; // tracked but locally absent (e.g. mid-rebase) — CI re-checks
  }
  checked++;
  if (buf.includes(0)) offenders.push(file);
}

if (offenders.length > 0) {
  console.error(
    `verify:no-nul-bytes FAILED — NUL (\\x00) byte(s) in ${offenders.length} tracked text file(s):`,
  );
  for (const f of offenders) console.error(`  ${f}`);
  console.error(
    'A NUL makes grep/file(1) treat the file as binary and silently skip it in content searches. Remove the byte(s).',
  );
  process.exit(1);
}
console.log(`verify:no-nul-bytes OK — ${checked} tracked text files scanned`);
