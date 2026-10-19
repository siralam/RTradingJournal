/// <reference types="node" />
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  readAppliedTheme,
  readStoredTheme,
  resolveTheme,
} from './theme';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const initScript = readFileSync(join(repoRoot, 'public/theme-init.js'), 'utf8');
const indexHtml = readFileSync(join(repoRoot, 'index.html'), 'utf8');

function runInitScript() {
  // The script is plain browser JS with no imports — run it as-is.
  new Function(initScript)();
}

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('resolveTheme', () => {
  it('shows dark only for an explicit dark choice', () => {
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
  });

  it('shows light when the user has not chosen (null)', () => {
    expect(resolveTheme(null)).toBe('light');
    expect(resolveTheme(undefined)).toBe('light');
  });
});

describe('applyTheme', () => {
  it('sets data-theme on <html> and remembers an explicit choice', () => {
    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(readAppliedTheme()).toBe('dark');
  });

  it('forgets the stored copy for null (not chosen), rather than storing "light"', () => {
    applyTheme('dark');
    applyTheme(null);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });
});

describe('public/theme-init.js', () => {
  // The early script cannot import resolveTheme, so it repeats the rule.
  // This keeps the two copies from drifting apart.
  it.each([['dark'], ['light'], [null], ['garbage']])(
    'agrees with applyTheme + resolveTheme for a stored %s',
    (stored) => {
      if (stored !== null) localStorage.setItem(THEME_STORAGE_KEY, stored);
      runInitScript();
      expect(document.documentElement.dataset.theme).toBe(
        resolveTheme(stored as 'light' | 'dark' | null),
      );
    },
  );

  it('reads the same storage key the app writes', () => {
    applyTheme('dark');
    delete document.documentElement.dataset.theme;
    runInitScript();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('is loaded by index.html as a blocking script in <head>', () => {
    const head = indexHtml.slice(0, indexHtml.indexOf('</head>'));
    const tag = /<script\b[^>]*src="\/theme-init\.js"[^>]*>/.exec(head);
    expect(tag).not.toBeNull();
    // `type="module"`, `defer` or `async` would run it after the first paint.
    expect(tag?.[0]).not.toMatch(/\b(type="module"|defer|async)\b/);
  });
});

describe('readStoredTheme', () => {
  it.each(['dark', 'light', 'purple', null])(
    'agrees with public/theme-init.js for a stored %s',
    (stored) => {
      if (stored !== null) localStorage.setItem(THEME_STORAGE_KEY, stored);
      runInitScript();
      expect(document.documentElement.dataset.theme).toBe(
        resolveTheme(readStoredTheme()),
      );
      expect(readStoredTheme()).toBe(
        stored === 'dark' || stored === 'light' ? stored : null,
      );
    },
  );
});
