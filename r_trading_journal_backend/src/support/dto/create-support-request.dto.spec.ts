import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SupportRequestCategory, SupportRequestType } from '@prisma/client';
import { CreateSupportRequestDto } from './create-support-request.dto';
import { SUPPORT_CONTENT_MAX, SUPPORT_TITLE_MAX } from '../support.constants';

/**
 * These assertions ARE the server-side length guarantee. The endpoint is
 * multipart, so the global ValidationPipe never sees the body — this DTO,
 * applied programmatically by the controller, is the only gate in front of the
 * VARCHAR columns.
 */
function validate(overrides: Record<string, unknown> = {}) {
  const dto = plainToInstance(CreateSupportRequestDto, {
    type: SupportRequestType.HELP,
    category: SupportRequestCategory.BUG,
    title: 'Something is wrong',
    content: 'It broke when I clicked the button.',
    ...overrides,
  });
  return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
}

function propertiesInError(overrides: Record<string, unknown>): string[] {
  return validate(overrides).map((e) => e.property);
}

describe('CreateSupportRequestDto', () => {
  it('accepts a well-formed submission', () => {
    expect(validate()).toHaveLength(0);
  });

  it('accepts every type and category the schema defines', () => {
    for (const type of Object.values(SupportRequestType)) {
      for (const category of Object.values(SupportRequestCategory)) {
        expect(validate({ type, category })).toHaveLength(0);
      }
    }
  });

  it('rejects an unknown type or category', () => {
    expect(propertiesInError({ type: 'COMPLAINT' })).toContain('type');
    expect(propertiesInError({ category: 'BILLING' })).toContain('category');
  });

  it('accepts a title at the cap and rejects one past it', () => {
    expect(validate({ title: 'x'.repeat(SUPPORT_TITLE_MAX) })).toHaveLength(0);
    expect(
      propertiesInError({ title: 'x'.repeat(SUPPORT_TITLE_MAX + 1) }),
    ).toContain('title');
  });

  it('accepts content at the cap and rejects content past it', () => {
    expect(validate({ content: 'x'.repeat(SUPPORT_CONTENT_MAX) })).toHaveLength(
      0,
    );
    expect(
      propertiesInError({ content: 'x'.repeat(SUPPORT_CONTENT_MAX + 1) }),
    ).toContain('content');
  });

  it('counts CODE POINTS, not UTF-16 code units', () => {
    // @MaxLength delegates to validator.js `isLength`, which discounts
    // surrogate pairs. So a non-BMP emoji costs 1, not 2 — the same unit
    // Postgres `varchar(n)` counts, which is why the DB backstop can never
    // reject a value this gate accepted.
    //
    // This is pinned because the frontend character counter must use
    // `[...value].length` to agree with it: the naive `value.length` would
    // report double for emoji and block text the server would have taken.
    const atCap = '😀'.repeat(SUPPORT_TITLE_MAX);
    expect(atCap).toHaveLength(SUPPORT_TITLE_MAX * 2); // UTF-16 code units
    expect([...atCap]).toHaveLength(SUPPORT_TITLE_MAX); // code points
    expect(validate({ title: atCap })).toHaveLength(0);
    expect(propertiesInError({ title: atCap + '😀' })).toContain('title');
  });

  it('does not count by grapheme either', () => {
    // A ZWJ family emoji is ONE grapheme but five code points (three people
    // joined by two zero-width joiners). Pinned so a
    // later "improvement" to Intl.Segmenter on the client is caught: it would
    // let the user type far past what this gate accepts.
    const family = '👩‍👩‍👧';
    expect([...family]).toHaveLength(5);
    expect(
      propertiesInError({
        title: family.repeat(Math.ceil(SUPPORT_TITLE_MAX / 5) + 1),
      }),
    ).toContain('title');
  });

  it('rejects empty required text', () => {
    expect(propertiesInError({ title: '' })).toContain('title');
    expect(propertiesInError({ content: '' })).toContain('content');
  });

  it('rejects whitespace-only text rather than storing blanks', () => {
    expect(propertiesInError({ title: '   ' })).toContain('title');
    expect(propertiesInError({ content: '\n\t ' })).toContain('content');
  });

  it('trims surrounding whitespace off accepted values', () => {
    const dto = plainToInstance(CreateSupportRequestDto, {
      type: SupportRequestType.HELP,
      category: SupportRequestCategory.BUG,
      title: '  It broke  ',
      content: '  Here is what happened.\n',
    });
    expect(dto.title).toBe('It broke');
    expect(dto.content).toBe('Here is what happened.');
  });

  it('rejects a NUL byte that Postgres could not store', () => {
    // Length and type checks pass on this string; the INSERT would then fail,
    // turning ordinary input into a 500. @IsStorableText is the gate.
    expect(propertiesInError({ title: 'before\u0000after' })).toContain(
      'title',
    );
    expect(propertiesInError({ content: 'a\u0000b' })).toContain('content');
  });

  it('keeps newlines in content — it is a multi-line field', () => {
    expect(validate({ content: 'line one\nline two' })).toHaveLength(0);
  });

  it('treats appVersion as optional but bounded', () => {
    expect(validate({ appVersion: undefined })).toHaveLength(0);
    expect(propertiesInError({ appVersion: 'v'.repeat(65) })).toContain(
      'appVersion',
    );
  });

  it('accepts a blank appVersion instead of rejecting the whole report', () => {
    // A client that always appends the build stamp sends '' when it has none.
    // Failing the submission over a blank DIAGNOSTIC field would cost the user
    // their 4000 characters.
    expect(validate({ appVersion: '' })).toHaveLength(0);
    expect(validate({ appVersion: '   ' })).toHaveLength(0);
  });

  it('normalises a blank appVersion to undefined, not to ""', () => {
    const dto = plainToInstance(CreateSupportRequestDto, {
      type: SupportRequestType.HELP,
      category: SupportRequestCategory.BUG,
      title: 'It broke',
      content: 'Details.',
      appVersion: '  ',
    });
    expect(dto.appVersion).toBeUndefined();
  });

  it('rejects an unexpected extra field instead of ignoring it', () => {
    expect(propertiesInError({ userId: 'someone-elses-id' })).toContain(
      'userId',
    );
  });
});
