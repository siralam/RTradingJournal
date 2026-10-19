// Run with `npm run test:lint-rules` (node's own test runner: the ESLint
// config is an ES module, which jest cannot load without extra setup).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';

const eslint = new ESLint({ cwd: new URL('..', import.meta.url).pathname });

// Type information needs a file the TypeScript project knows, so the sample
// code is linted AS IF it were this existing file. Its real content is not
// read or changed.
const AS_FILE = 'src/common/splits.ts';

const HEADER = `import type { Transaction } from '@prisma/client';
import { Decimal } from './decimal';
declare const d: Decimal;
declare const n: Decimal | null;
declare const t: Transaction;
`;

async function ruleLines(body) {
  const [result] = await eslint.lintText(HEADER + body, { filePath: AS_FILE });
  const fatal = result.messages.filter((m) => m.fatal);
  assert.deepEqual(fatal, [], 'the sample must parse');
  const offset = HEADER.split('\n').length - 1;
  return result.messages
    .filter((m) => m.ruleId === 'rtj/no-decimal-to-string')
    .map((m) => m.line - offset);
}

test('flags every way a Decimal can print exponent notation', async () => {
  const lines = await ruleLines(
    [
      'export const a = d.toString();',
      'export const b = n?.toString();',
      'export const c = t.quantity?.toString();',
      'export const e = String(d);',
      "export const f = d['toString']();",
      'export const g = d.toJSON();',
      'export const h = d.valueOf();',
      'export const i = d.toPrecision(3);',
      'export const j = d.toExponential();',
      'export const k = d.abs().toString();',
      'export const l = (d as Decimal & { tag: 1 }).toString();',
      'export function m<T extends Decimal>(x: T) { return x.toString(); }',
    ].join('\n'),
  );
  assert.deepEqual(lines, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test('allows plain-digit output and non-Decimal values', async () => {
  const lines = await ruleLines(
    [
      'export const a = d.toFixed();',
      'export const b = n?.toFixed() ?? null;',
      'export const c = (5).toString();',
      "export const e = String('x');",
      'export const f = t.date.toString();',
    ].join('\n'),
  );
  assert.deepEqual(lines, []);
});
