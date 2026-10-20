import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The plain-text rendering invariant, enforced instead of merely asserted.
 *
 * `API_CONTRACTS.md` (Roadmap), the Prisma schema comment and the response DTO
 * all state the same rule: roadmap item text is rendered as TEXT — never
 * `dangerouslySetInnerHTML`, never `<Trans components={...}>` (which DOES
 * interpret markup, and is used elsewhere in this codebase), never
 * auto-linkified. That rule is the reason the feature needs no sanitiser, and
 * it is what carries the safety — the content is admin-authored but is served
 * to every signed-in user.
 *
 * Four repeated comments are exactly the "remember to" this project converts
 * into a guard (`.agent/rules`, and the precedent of the
 * `rtj/require-masking-annotation` lint rule). Nothing in the backend phases
 * could enforce a rendering rule; this is where it becomes checkable.
 */
const ROADMAP_DIR = __dirname;

const FORBIDDEN: { pattern: RegExp; why: string }[] = [
  {
    pattern: /dangerouslySetInnerHTML/,
    why: 'renders admin-authored text as HTML',
  },
  {
    // ANY <Trans>, not just the `components` prop: <Trans> also interpolates
    // markup through its CHILDREN (`<Trans i18nKey="x"><b/></Trans>`), so
    // targeting the prop alone would enforce half the rule. Nothing on this
    // page needs <Trans> at all — item text is never a translation key — so a
    // blanket ban costs nothing and leaves no gap to reason about.
    pattern: /<Trans[\s/>]/,
    why: 'interprets markup, through either its components prop or children',
  },
  {
    pattern: /\blinkify\w*/i,
    why: 'auto-linkifies, which turns text into clickable markup',
  },
];

/**
 * Comments are stripped before matching — the files under test DOCUMENT this
 * rule by naming the forbidden APIs, and a guard that trips on its own
 * explanation would just get deleted.
 */
function strippedSource(file: string): string {
  return (
    readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      // Only WHOLE-LINE `//` comments. Stripping from any `//` to end of line
      // would also cut a URL inside a string literal ('https://…'), which
      // could delete real code and hand back a false negative.
      .replace(/^[ \t]*\/\/.*$/gm, '')
  );
}

function sourceFiles(): string[] {
  return (
    readdirSync(ROADMAP_DIR)
      // `.test.` catches `.test.tsx` too — the previous `.test.ts` suffix check
      // did not, so this file was scanning a test file as production source.
      .filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.'))
      .map((name) => join(ROADMAP_DIR, name))
  );
}

describe('roadmap components render item text as plain text', () => {
  it('sweeps the production sources, and only those', () => {
    const names = sourceFiles().map((file) => file.split('/').pop());
    expect(names).toContain('RoadmapPage.tsx');
    expect(names).toContain('roadmapText.ts');
    expect(names.some((name) => name?.includes('.test.'))).toBe(false);
  });

  it('has source files to check — an empty sweep would pass vacuously', () => {
    expect(sourceFiles().length).toBeGreaterThan(0);
  });

  it('would actually catch a violation', () => {
    // Guards that only ever pass are indistinguishable from guards that do
    // nothing, so prove the patterns match what they are meant to match.
    const sample =
      '<p dangerouslySetInnerHTML={{__html: x}} />' +
      '<Trans i18nKey="k" components={{b: <b />}} />' +
      'linkifyText(x)';
    for (const { pattern } of FORBIDDEN) {
      expect(pattern.test(sample)).toBe(true);
    }
  });

  it.each(FORBIDDEN)('uses no $pattern — it $why', ({ pattern }) => {
    const offenders = sourceFiles().filter((file) =>
      pattern.test(strippedSource(file)),
    );
    expect(offenders).toEqual([]);
  });
});
