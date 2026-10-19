import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { RuleTester } from 'eslint';
import rule, { GUARDED_FORMATTERS } from './require-masking-annotation.mjs';

// Route RuleTester's internal grouping through vitest.
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

/**
 * Formatters whose output is public BY CONSTRUCTION and therefore exempt from
 * the annotation requirement: percentages, R multiples, and dates never reveal
 * the portfolio's absolute size. A new `format*` export under `src/utils/`
 * must be added either to GUARDED_FORMATTERS (money/quantity — the default
 * assumption) or here, with the reasoning — otherwise the sync test below
 * fails. Scope: the sync check covers `export function|const format*`
 * declarations under `src/utils/` (where all shared formatters live by
 * convention) — a formatter defined elsewhere or under another name is on the
 * rule's name-based matching alone.
 */
const PUBLIC_FORMATTERS = new Set([
  'formatPercent', // always a percentage
  'formatReturnR', // always an R multiple
  'formatDate', // dates are not amounts
  'formatDateTime',
  'formatTime',
]);

describe('GUARDED_FORMATTERS allowlist sync', () => {
  // Vitest runs with the package root as cwd (vite.config.ts lives there).
  const utilsDir = path.resolve(process.cwd(), 'src/utils');
  const formatterExports = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.ts$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        for (const m of readFileSync(full, 'utf8').matchAll(
          /export (?:function|const) (format\w+)/g,
        )) {
          formatterExports.push(m[1]);
        }
      }
    }
  };
  walk(utilsDir);

  it('classifies every format* export under src/utils as guarded or public', () => {
    expect(formatterExports.length).toBeGreaterThan(0);
    const unclassified = formatterExports.filter(
      (name) => !GUARDED_FORMATTERS.has(name) && !PUBLIC_FORMATTERS.has(name),
    );
    expect(
      unclassified,
      'New formatter(s) found — add each to GUARDED_FORMATTERS in eslint-rules/require-masking-annotation.mjs (money/quantity) or to PUBLIC_FORMATTERS in this test (public by construction, with reasoning)',
    ).toEqual([]);
  });

  it('has no stale guarded names — every guarded formatter still exists', () => {
    const stale = [...GUARDED_FORMATTERS].filter(
      (name) => !formatterExports.includes(name),
    );
    expect(stale).toEqual([]);
  });
});

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const error = (name) => ({ messageId: 'missingAnnotation', data: { name } });

ruleTester.run('require-masking-annotation', rule, {
  valid: [
    // Direct wraps — both annotators.
    'mask(formatCurrency(v, ccy));',
    'keepVisible(formatPriceCompact(p));',
    'keepVisible(formatNumberClean(q));',
    'mask(formatDecimal(v, { maxDp: 2 }));',
    // Member-call annotator (e.g. a threaded masking context).
    'masking.mask(formatCurrency(v, ccy));',
    // Composed within the SAME expression still counts — the decision is local.
    'mask(`${sign}${formatCurrency(v, ccy)}`);',
    'mask(ccy ? formatCurrency(v, ccy) : formatNumberClean(v));',
    'keepVisible(`${formatDecimal(v, { maxDp: 2 })}%`);',
    // Annotated result assigned to a variable.
    'const s = mask(formatCurrency(v, ccy));',
    // Annotated inside JSX.
    '<span>{mask(formatCurrency(v, ccy))}</span>;',
    '<span>{keepVisible(formatPriceCompact(p))}</span>;',
    // Annotated inside an i18n interpolation object.
    "t('key', { qty: keepVisible(formatNumberClean(q)) });",
    // Unguarded formatters need no annotation.
    'formatPercent(v);',
    'formatReturnR(v);',
    'formatDate(d, tz);',
  ],
  invalid: [
    // Bare calls.
    { code: 'formatCurrency(v, ccy);', errors: [error('formatCurrency')] },
    { code: 'formatNumberClean(q);', errors: [error('formatNumberClean')] },
    { code: 'formatPriceCompact(p);', errors: [error('formatPriceCompact')] },
    { code: 'formatDecimal(v);', errors: [error('formatDecimal')] },
    // Unannotated in JSX.
    {
      code: '<span>{formatCurrency(v, ccy)}</span>;',
      errors: [error('formatCurrency')],
    },
    // Unannotated in a JSX attribute.
    {
      code: '<span title={formatCurrency(v, ccy)} />;',
      errors: [error('formatCurrency')],
    },
    // Unannotated inside an i18n interpolation object.
    {
      code: "t('key', { qty: formatNumberClean(q) });",
      errors: [error('formatNumberClean')],
    },
    // Masking in a LATER statement does not annotate the formatter call —
    // the decision must sit at the call site.
    {
      code: 'const s = formatNumberClean(q); use(mask(s));',
      errors: [error('formatNumberClean')],
    },
    // A function boundary breaks the enclosing-annotation link.
    {
      code: 'mask(items.map((x) => formatCurrency(x, ccy)).join(", "));',
      errors: [error('formatCurrency')],
    },
    // Only one of two composed calls annotated → the other still errors.
    {
      code: 'use(`${mask(formatCurrency(v, ccy))} ${formatNumberClean(q)}`);',
      errors: [error('formatNumberClean')],
    },
  ],
});
