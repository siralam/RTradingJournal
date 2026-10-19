/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PRICE_COLORS_STORAGE_KEY,
  applyPriceColors,
  browserUsesRedUp,
  resolvePriceColors,
} from './priceColors';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const initScript = readFileSync(join(repoRoot, 'public/theme-init.js'), 'utf8');
const css = readFileSync(join(repoRoot, 'src/styles/globals.css'), 'utf8');

function runInitScript() {
  // The script is plain browser JS with no imports — run it as-is.
  new Function(initScript)();
}

function withBrowserLanguage(language: string) {
  return vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.priceDirection;
});

describe('browserUsesRedUp', () => {
  it.each([
    'zh',
    'zh-CN',
    'zh-Hans',
    'zh-Hans-CN',
    'zh-TW',
    'zh-Hant',
    'zh-Hant-TW',
    'zh-MO',
    'zh-Hant-MO',
    'ja',
    'ja-JP',
  ])('red up for %s', (language) => {
    expect(browserUsesRedUp(language)).toBe(true);
  });

  it.each([
    // Hong Kong: most users trade US stocks, so green up.
    'zh-HK',
    'zh-Hant-HK',
    'zh-SG',
    'en',
    'en-US',
    'en-HK',
    // An English-language browser in Japan is not a Japanese-language one.
    'en-JP',
    'ko-KR',
    '',
    'not a language',
  ])('green up for %s', (language) => {
    expect(browserUsesRedUp(language)).toBe(false);
  });

  it('green up when there is no language at all', () => {
    expect(browserUsesRedUp(undefined)).toBe(false);
  });
});

describe('resolvePriceColors', () => {
  it('a saved choice always beats the browser language', () => {
    expect(resolvePriceColors('up-green', 'zh-TW')).toBe('up-green');
    expect(resolvePriceColors('up-red', 'en-US')).toBe('up-red');
  });

  it('with no choice (null), the browser language decides', () => {
    expect(resolvePriceColors(null, 'zh-TW')).toBe('up-red');
    expect(resolvePriceColors(null, 'zh-HK')).toBe('up-green');
    expect(resolvePriceColors(undefined, 'ja')).toBe('up-red');
  });
});

describe('applyPriceColors', () => {
  it('sets up-red on <html> and remembers it', () => {
    applyPriceColors('up-red');
    expect(document.documentElement.dataset.priceDirection).toBe('up-red');
    expect(localStorage.getItem(PRICE_COLORS_STORAGE_KEY)).toBe('up-red');
  });

  it('remembers an explicit up-green, so it beats a red-up browser language', () => {
    withBrowserLanguage('zh-CN');
    applyPriceColors('up-green');
    expect(document.documentElement.dataset.priceDirection).toBeUndefined();
    expect(localStorage.getItem(PRICE_COLORS_STORAGE_KEY)).toBe('up-green');
  });

  it('forgets the copy for null and lets the browser language decide', () => {
    withBrowserLanguage('ja-JP');
    applyPriceColors('up-green');
    applyPriceColors(null);
    expect(document.documentElement.dataset.priceDirection).toBe('up-red');
    expect(localStorage.getItem(PRICE_COLORS_STORAGE_KEY)).toBeNull();
  });
});

describe('public/theme-init.js — price colours', () => {
  // The early script cannot import resolvePriceColors, so it repeats the
  // rule. This keeps the two copies from drifting apart.
  const stored = ['up-red', 'up-green', null, 'garbage'] as const;
  const languages = ['zh-TW', 'zh-HK', 'zh-MO', 'zh', 'ja', 'en-US', 'en-JP'];
  it.each(stored.flatMap((s) => languages.map((l) => [s, l] as const)))(
    'agrees with resolvePriceColors for stored %s + browser %s',
    (value, language) => {
      withBrowserLanguage(language);
      if (value !== null) localStorage.setItem(PRICE_COLORS_STORAGE_KEY, value);
      runInitScript();
      const expected = resolvePriceColors(
        value === 'up-red' || value === 'up-green' ? value : null,
        language,
      );
      expect(document.documentElement.dataset.priceDirection).toBe(
        expected === 'up-red' ? 'up-red' : undefined,
      );
    },
  );

  it('reads the same storage key the app writes', () => {
    withBrowserLanguage('en-US');
    applyPriceColors('up-red');
    delete document.documentElement.dataset.priceDirection;
    runInitScript();
    expect(document.documentElement.dataset.priceDirection).toBe('up-red');
  });
});

describe('globals.css price-direction rules', () => {
  // Both options must be real CSS rules: `up-red` is what <html> gets, and
  // `up-green` is what the Settings preview uses inside a red-up page.
  it('shares ONE rule between the default and up-green, so the preview cannot drift', () => {
    expect(css).toContain(":root,\n[data-price-direction='up-green'] {");
    expect(css.match(/--color-price-up:/g)?.length).toBe(3); // default, up-red, @theme
  });

  it('never colours a direction rule with success / destructive (it would not flip)', () => {
    // A heuristic guard: a rule whose selector names a direction (buy/sell,
    // in/out, up/down, positive/negative, gain/loss, cashflow types, P&L)
    // must use the price tokens.
    const direction =
      /(buy|sell|--in\b|--out\b|inflow|outflow|up\b|down\b|--pos|--neg|gain|loss|profit|deposit|withdraw|cost|pnl)/;
    const offenders = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(
        ([, selector, body]) =>
          direction.test(selector) &&
          /--color-(success|destructive)/.test(body) &&
          !selector.includes('[data-price-direction'),
      )
      .map(([, selector]) => selector.trim());
    expect(offenders).toEqual([]);
  });

  it('has a rule for up-red, after the default so it wins', () => {
    const upRed = css.indexOf("[data-price-direction='up-red'] {");
    expect(upRed).toBeGreaterThan(
      css.indexOf("[data-price-direction='up-green'] {"),
    );
  });
});

describe('TS / TSX colours', () => {
  // A colour set in code (e.g. a filter dot's `dotColor`) cannot be seen by
  // the CSS guard above. In this app, every such colour so far was an up/down
  // direction, so the raw success / destructive tokens are not allowed in
  // code at all: use `var(--color-price-up/-down)`, or a class.
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
  }

  it('never uses var(--color-success / --color-destructive) in code', () => {
    const offenders = ['src', 'admin']
      .flatMap((dir) => sourceFiles(join(repoRoot, dir)))
      .filter((path) =>
        /var\(--color-(success|destructive)/.test(readFileSync(path, 'utf8')),
      )
      .map((path) => relative(repoRoot, path));
    expect(offenders).toEqual([]);
  });
});
