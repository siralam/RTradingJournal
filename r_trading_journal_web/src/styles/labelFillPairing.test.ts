/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guards two colour pairings that look fine in light mode and break in dark
 * mode, where nobody notices them until the theme is switched.
 *
 * `--color-<role>-fg` is the LABEL colour for a solid fill. In dark mode it
 * is light, so it needs the deeper `bg-<role>-fill` background:
 *
 *  1. `bg-<role>-soft` + `text-<role>-fg`: a label colour is picked for a
 *     solid fill, so on a soft tint it fails in one of the two themes
 *     (`text-warning-fg` is dark in both → dark on the dark-mode tint;
 *     `text-primary-fg` is white in light mode → white on a pale tint).
 *     Use `text-fg` or `text-<role>` on a soft fill.
 *  2. `bg-<role>` + `text-<role>-fg`: the base colour is bright in dark mode
 *     (it is meant for text, lines and icons) → light label on a bright fill.
 *     Use `bg-<role>-fill`.
 *
 * Scope (a text scan, not a render): it checks class strings inside one
 * string literal in .ts/.tsx files. It does NOT see `.ds-*` rules in
 * globals.css, a background and a label split across two literals of one
 * `cn(...)`, or arbitrary values like `bg-[var(--color-primary)]`.
 * `warning` is left out on purpose: its label is dark ink in both themes,
 * which is correct on the bright amber fill.
 */

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

// Quotes stay on one line; template literals may span lines.
const STRING_LITERAL = /(['"])((?:(?!\1).)*)\1|`([^`]*)`/g;
const LABEL_FG = /\btext-[a-z-]+-fg\b/;
const SOFT_BG = /\bbg-[a-z-]+-soft\b/;
// A base-colour background (optionally behind variants like `hover:` or
// `data-[x]:`), i.e. NOT followed by `-fill`, `-soft` or another suffix.
const BASE_BG =
  /(?:^|[\s:])bg-(?:primary|success|destructive|price-up|price-down|dividends|accent|neutral-accent)(?:-hover)?(?![-\w])/;

function offendersFor(test: (classes: string) => boolean): string[] {
  const offenders: string[] = [];
  for (const file of [
    ...sourceFiles(join(webRoot, 'src')),
    ...sourceFiles(join(webRoot, 'admin')),
  ]) {
    for (const match of readFileSync(file, 'utf8').matchAll(STRING_LITERAL)) {
      const classes = match[2] ?? match[3];
      if (test(classes)) {
        offenders.push(`${relative(webRoot, file)}: ${classes.trim()}`);
      }
    }
  }
  return offenders;
}

const softWithLabel = (c: string) => SOFT_BG.test(c) && LABEL_FG.test(c);
const baseWithLabel = (c: string) => BASE_BG.test(c) && LABEL_FG.test(c);

describe('label colour pairings', () => {
  it('never puts a solid-fill label colour on a soft fill', () => {
    expect(offendersFor(softWithLabel)).toEqual([]);
  });

  it('never puts a solid-fill label colour on a base (text) colour background', () => {
    expect(offendersFor(baseWithLabel)).toEqual([]);
  });

  it('the rules catch the broken pairs and pass the correct ones (self-check)', () => {
    expect(softWithLabel('rounded bg-warning-soft px-2 text-warning-fg')).toBe(
      true,
    );
    expect(baseWithLabel('bg-primary text-primary-fg')).toBe(true);
    expect(baseWithLabel('hover:bg-primary-hover text-primary-fg')).toBe(true);
    expect(
      baseWithLabel(
        'bg-primary-fill text-primary-fg hover:bg-primary-fill-hover',
      ),
    ).toBe(false);
    expect(baseWithLabel('bg-primary-soft text-primary')).toBe(false);
  });
});
