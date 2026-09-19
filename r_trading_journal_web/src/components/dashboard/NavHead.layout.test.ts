import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The page head's shrink-to-fit is a CSS fact, and jsdom loads no stylesheet
 * and computes no layout — so a component test cannot see it. Flipping
 * `.ds-navhead` back to a flex column, or letting the first grid track size to
 * its content, would leave every other test green while a JPY-scale NAV
 * overflows the screen on a phone.
 *
 * So this reads the stylesheet as text and pins the three declarations that
 * make the shrink work. It is a guard against a silent regression, not a
 * layout test — the real rendering is verified by eye at 390px.
 */
// From the project root — `import.meta.url` is not a file URL under this
// test environment.
const css = readFileSync(resolve('src/styles/globals.css'), 'utf8');

/** The body of one top-level rule, e.g. `.ds-navhead { ... }`. */
function ruleBody(selector: string): string {
  const start = css.indexOf(`  ${selector} {`);
  expect(start, `${selector} rule is missing`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf('\n  }', start));
}

describe('.ds-navhead layout invariants (FitText depends on these)', () => {
  it('is a grid whose first column can shrink below its content', () => {
    const body = ruleBody('.ds-navhead');
    expect(body).toContain('display: grid');
    // `1fr` alone would NOT do: a grid track's implicit `min-width: auto`
    // grows it to the widest item, which is exactly what defeats FitText.
    expect(body).toContain('grid-template-columns: minmax(0, 1fr) auto');
  });

  it('gives the NAV value its own full-width row', () => {
    const body = ruleBody('.ds-navhead-value');
    expect(body).toContain('grid-column: 1 / -1');
    expect(body).toContain('grid-row: 2');
  });

  it('keeps the fetch chip on the first row beside the label', () => {
    // The chip comes LAST in the DOM (so a screen reader hears the NAV value
    // right after its label); only this placement puts it back top-right.
    expect(ruleBody('.ds-navhead-meta')).toContain('grid-row: 1');
    expect(ruleBody('.ds-navhead-label')).toContain('grid-row: 1');
  });
});
