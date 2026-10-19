import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import legalEn from '../../i18n/locales/legal.en.json';

/**
 * The en↔zh-TW parity test in `src/i18n/index.test.ts` catches a key present in
 * one language and missing in the other. It cannot catch either of these, both
 * of which are silent:
 *
 *  - a `t()` call whose key exists in NEITHER bundle — i18next renders the raw
 *    key, so a line of `privacy.rights.erase` appears in the middle of a legal
 *    document;
 *  - a key present in both bundles that nothing renders — dead prose that reads
 *    as published policy when it is not on the page at all.
 *
 * Both matter more here than elsewhere: this text is a legal statement, and
 * nobody re-reads a policy page after every refactor.
 */

const DIR = join(__dirname);
const SOURCES = ['PrivacySection.tsx', 'TermsSection.tsx', 'LegalPage.tsx'];

const flatten = (obj: object, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) =>
    v !== null && typeof v === 'object'
      ? flatten(v as object, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  );

const source = SOURCES.map((f) => readFileSync(join(DIR, f), 'utf8')).join(
  '\n',
);

/** `t('a.b')`, `i18nKey="a.b"` and `i18nKey={'a.b'}`. */
const referencedKeys = new Set(
  [...source.matchAll(/(?:t\(|i18nKey=\{?)['"]([a-zA-Z0-9_.]+)['"]/g)]
    .map((m) => m[1])
    // Keys read from the main bundle (`{ ns: 'translation' }`) are not ours.
    .filter((k) => !/^(common|errors|nav|app)\./.test(k)),
);

const bundleKeys = new Set(flatten(legalEn));

describe('legal namespace keys', () => {
  it('renders no key that is missing from the bundle', () => {
    const missing = [...referencedKeys].filter((k) => !bundleKeys.has(k));
    expect(missing).toEqual([]);
  });

  it('has no bundled key that nothing renders', () => {
    const unused = [...bundleKeys].filter((k) => !referencedKeys.has(k));
    expect(unused).toEqual([]);
  });
});
