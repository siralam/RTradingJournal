import { validateSync } from 'class-validator';
import { IsStorableText } from './is-storable-text.validator';

class Dto {
  @IsStorableText()
  value!: unknown;

  constructor(value: unknown) {
    this.value = value;
  }
}

const accepts = (v: unknown) => validateSync(new Dto(v)).length === 0;

describe('IsStorableText', () => {
  it('accepts ordinary text', () => {
    expect(accepts('The dashboard shows -- after I add a position.')).toBe(
      true,
    );
  });

  it('accepts newlines, carriage returns and tabs', () => {
    // Multi-line free text is the whole point of the field this guards.
    expect(accepts('line one\nline two\r\n\tindented')).toBe(true);
  });

  it('accepts non-Latin scripts and emoji', () => {
    expect(accepts('看不到淨值 🙃')).toBe(true);
  });

  it('rejects a NUL byte', () => {
    // Postgres cannot store U+0000 in text/varchar, so without this the
    // string passes every length check and then aborts the INSERT — turning
    // ordinary attacker-controlled input into a 500.
    expect(accepts('before\u0000after')).toBe(false);
  });

  it('rejects other C0 control characters', () => {
    expect(accepts('bell\u0007')).toBe(false);
    expect(accepts('escape\u001b[31m')).toBe(false);
  });

  it('rejects DEL and the C1 block', () => {
    expect(accepts('del\u007f')).toBe(false);
    expect(accepts('c1\u0085')).toBe(false);
  });

  it('rejects an unpaired surrogate, which has no UTF-8 encoding', () => {
    // Not reachable through multipart (busboy substitutes U+FFFD), but a JSON
    // body can carry one, and it cannot reach Postgres at all.
    expect(accepts('lone high \ud800')).toBe(false);
    expect(accepts('lone low \udc00')).toBe(false);
    expect(accepts('\ud800 followed by text')).toBe(false);
  });

  it('accepts a correctly paired surrogate — that is just an emoji', () => {
    expect(accepts('\ud83d\ude00')).toBe(true);
    expect('\ud83d\ude00').toBe('😀');
  });

  it('rejects a non-string', () => {
    expect(accepts(42)).toBe(false);
    expect(accepts(null)).toBe(false);
  });
});
