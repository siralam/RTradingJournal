import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VALIDATION_PIPE_OPTIONS } from '../../common/validation-pipe.options';
import {
  CreateRoadmapItemDto,
  ReorderRoadmapDto,
  UpdateRoadmapItemDto,
} from './roadmap.dto';
import {
  ROADMAP_DESCRIPTION_MAX,
  ROADMAP_MAX_ITEMS,
  ROADMAP_TIME_LABEL_MAX,
  ROADMAP_TITLE_MAX,
} from '../../roadmap/roadmap.constants';

async function validateCreate(input: Record<string, unknown>) {
  return validate(plainToInstance(CreateRoadmapItemDto, input));
}

/**
 * Runs a body through the ACTUAL global pipe, not a bare `validate()`.
 *
 * A bare call reproduces neither `whitelist` nor `enableImplicitConversion`,
 * and both of the defects these cases exist for slipped past a spec written
 * that way: implicit conversion turns the string "false" into `true` before
 * `@IsBoolean()` ever sees it, and `@ValidateNested()` accepts an array by
 * validating its (zero) elements. Testing the real configuration is the only
 * way those show up.
 */
const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);

async function throughPipe<T>(
  metatype: new () => T,
  body: Record<string, unknown>,
): Promise<T> {
  return (await pipe.transform(body, {
    type: 'body',
    metatype,
  })) as T;
}

async function pipeRejects(
  metatype: new () => unknown,
  body: Record<string, unknown>,
): Promise<boolean> {
  try {
    await throughPipe(metatype, body);
    return false;
  } catch {
    return true;
  }
}

/** Nested errors report on the parent property, so flatten to find children. */
function properties(
  errors: Awaited<ReturnType<typeof validateCreate>>,
): string[] {
  return errors.flatMap((e) => [
    e.property,
    ...(e.children ?? []).map((c) => c.property),
  ]);
}

const EN = { title: 'Multi-portfolio support', description: 'Body text' };

describe('CreateRoadmapItemDto', () => {
  it('accepts an en-only item — zh-TW is optional by design', async () => {
    expect(await validateCreate({ en: EN })).toHaveLength(0);
  });

  it('accepts both variants with a time label', async () => {
    const errors = await validateCreate({
      en: { ...EN, timeLabel: 'Q4 2026' },
      zhTW: {
        title: '多組合支援',
        description: '內文',
        timeLabel: '2026 第四季',
      },
      isPublished: true,
    });
    expect(errors).toHaveLength(0);
  });

  it('requires the en variant — there is no other fallback', async () => {
    expect(properties(await validateCreate({}))).toContain('en');
  });

  it('rejects a null isPublished rather than silently defaulting it', async () => {
    expect(
      properties(await validateCreate({ en: EN, isPublished: null })),
    ).toContain('isPublished');
  });

  it('accepts a null zhTW on create — the same absent state', async () => {
    expect(await validateCreate({ en: EN, zhTW: null })).toHaveLength(0);
  });

  it('rejects a whitespace-only title — the one required field', async () => {
    const errors = await validateCreate({ en: { ...EN, title: '   ' } });
    expect(properties(errors)).toContain('title');
  });

  // `title` is the ONLY required field. Everything else may be absent, blank,
  // or whitespace-only, and the service collapses all three to null. These
  // cases are the ones the admin form used to forbid, so they are pinned
  // here: a re-tightened validator would fail loudly instead of silently
  // taking the feature back.
  it.each([
    ['omitted', {}],
    ['blank', { description: '' }],
    ['whitespace-only', { description: '   ' }],
  ])(
    'accepts a title-only en variant (description %s)',
    async (_case, part) => {
      const errors = await validateCreate({
        en: { title: 'Multi-portfolio support', ...part },
      });
      expect(errors).toHaveLength(0);
    },
  );

  it('accepts a zhTW variant that translates the title only', async () => {
    // The half-translated state: Chinese title, English body. The client
    // falls back per field, so this renders correctly and must validate.
    const errors = await validateCreate({
      en: EN,
      zhTW: { title: '多組合支援' },
    });
    expect(errors).toHaveLength(0);
  });

  it('still requires a title inside a zhTW variant', async () => {
    // Blank is not the clear signal — `zhTW: null` is. Accepting a
    // title-less variant would make a description with nothing to head it.
    const errors = await validateCreate({
      en: EN,
      zhTW: { description: '在同一個帳戶下追蹤多個投資組合。' },
    });
    expect(properties(errors)).toContain('title');
  });

  it.each([
    ['title', ROADMAP_TITLE_MAX],
    ['description', ROADMAP_DESCRIPTION_MAX],
    ['timeLabel', ROADMAP_TIME_LABEL_MAX],
  ])('accepts %s exactly at the cap', async (field, cap) => {
    const errors = await validateCreate({
      en: { ...EN, [field]: 'x'.repeat(cap) },
    });
    expect(errors).toHaveLength(0);
  });

  it.each([
    ['title', ROADMAP_TITLE_MAX],
    ['description', ROADMAP_DESCRIPTION_MAX],
    ['timeLabel', ROADMAP_TIME_LABEL_MAX],
  ])('rejects %s one character over the cap', async (field, cap) => {
    const errors = await validateCreate({
      en: { ...EN, [field]: 'x'.repeat(cap + 1) },
    });
    expect(properties(errors)).toContain(field);
  });

  it.each([['title'], ['description'], ['timeLabel']])(
    'rejects a NUL byte in %s — length-valid but UNSTORABLE',
    async (field) => {
      // Without @IsStorableText this passes every other check and then aborts
      // the Postgres INSERT, turning an odd paste into a 500 instead of a 400.
      const errors = await validateCreate({
        en: { ...EN, [field]: `bad${'\u0000'}value` },
      });
      expect(properties(errors)).toContain(field);
    },
  );

  it('rejects an unpaired surrogate', async () => {
    const errors = await validateCreate({
      en: { ...EN, title: 'broken\uD800' },
    });
    expect(properties(errors)).toContain('title');
  });

  it('allows newlines — descriptions are multi-line by design', async () => {
    const errors = await validateCreate({
      en: { ...EN, description: 'Line one\nLine two\n\nLine four' },
    });
    expect(errors).toHaveLength(0);
  });

  it('applies the same rules to the zh-TW variant', async () => {
    const errors = await validateCreate({
      en: EN,
      zhTW: { title: '', description: 'x'.repeat(ROADMAP_DESCRIPTION_MAX + 1) },
    });
    expect(properties(errors)).toContain('zhTW');
  });
});

describe('UpdateRoadmapItemDto', () => {
  it('accepts an empty body — every field is optional on a PATCH', async () => {
    const errors = await validate(plainToInstance(UpdateRoadmapItemDto, {}));
    expect(errors).toHaveLength(0);
  });

  it('accepts a lone isPublished:false, the unpublish case', async () => {
    const errors = await validate(
      plainToInstance(UpdateRoadmapItemDto, { isPublished: false }),
    );
    expect(errors).toHaveLength(0);
  });

  it('accepts an explicit zhTW:null — that is how a translation is CLEARED', async () => {
    // Three distinct states, on purpose: omitted leaves it alone, an object
    // replaces it, null removes it. Blank strings are NOT the remove signal,
    // because the variant's own title/description are required.
    const errors = await validate(
      plainToInstance(UpdateRoadmapItemDto, { zhTW: null }),
    );
    expect(errors).toHaveLength(0);
  });

  it('rejects a blank zh-TW variant rather than reading it as "remove"', async () => {
    const errors = await validate(
      plainToInstance(UpdateRoadmapItemDto, {
        zhTW: { title: '', description: '' },
      }),
    );
    expect(errors).not.toHaveLength(0);
  });

  it.each([
    ['en', { en: null }],
    ['isPublished', { isPublished: null }],
  ])(
    'rejects an explicit null %s instead of treating it as absent',
    async (_field, body) => {
      // class-validator's @IsOptional collapses null into undefined. That
      // would make `{ isPublished: null }` a 500 (Prisma rejects null on a
      // non-nullable column) and `{ en: null }` a silent 200 no-op. Both are
      // worse than a 400.
      const errors = await validate(
        plainToInstance(UpdateRoadmapItemDto, body),
      );
      expect(errors).not.toHaveLength(0);
    },
  );

  it('still accepts a null zhTW — that field genuinely has three states', async () => {
    const errors = await validate(
      plainToInstance(UpdateRoadmapItemDto, { zhTW: null }),
    );
    expect(errors).toHaveLength(0);
  });

  it('still validates a variant that IS present', async () => {
    const errors = await validate(
      plainToInstance(UpdateRoadmapItemDto, {
        en: { title: 'x'.repeat(ROADMAP_TITLE_MAX + 1), description: 'ok' },
      }),
    );
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('ReorderRoadmapDto', () => {
  async function validateReorder(input: Record<string, unknown>) {
    return validate(plainToInstance(ReorderRoadmapDto, input));
  }

  it('accepts a list of ids', async () => {
    expect(await validateReorder({ ids: ['a', 'b'] })).toHaveLength(0);
  });

  it('rejects an empty list — there is nothing to reorder', async () => {
    expect(await validateReorder({ ids: [] })).not.toHaveLength(0);
  });

  it('rejects a list longer than the roadmap can ever be', async () => {
    const ids = Array.from({ length: ROADMAP_MAX_ITEMS + 1 }, (_, i) => `${i}`);
    expect(await validateReorder({ ids })).not.toHaveLength(0);
  });

  it('rejects a blank id', async () => {
    expect(await validateReorder({ ids: ['a', ''] })).not.toHaveLength(0);
  });
});

/**
 * The shapes that pass a bare `validate()` but misbehave — or used to — under
 * the configuration the server actually runs. Each of these was a live defect.
 */
describe('roadmap DTOs under the real global ValidationPipe', () => {
  it.each([
    ['CreateRoadmapItemDto', CreateRoadmapItemDto],
    ['UpdateRoadmapItemDto', UpdateRoadmapItemDto],
  ])(
    '%s rejects an ARRAY where a language variant belongs',
    async (_name, metatype) => {
      // @ValidateNested validates an array's ELEMENTS, so `[]` satisfied it
      // vacuously and the service then read `.title` off an array — a 500 on
      // input the API had declared valid.
      await expect(pipeRejects(metatype, { en: [] })).resolves.toBe(true);
      await expect(
        pipeRejects(metatype, { en: [{ title: 'T', description: 'D' }] }),
      ).resolves.toBe(true);
    },
  );

  it('rejects an array zhTW rather than treating it as a clear', async () => {
    // `zhTW: []` used to pass and silently clear the translation, through a
    // spelling the contract says does not exist — only `null` clears.
    await expect(pipeRejects(UpdateRoadmapItemDto, { zhTW: [] })).resolves.toBe(
      true,
    );
  });

  it.each([['false'], ['maybe'], ['0'], [1]])(
    'rejects %p as isPublished instead of coercing it',
    async (value) => {
      // enableImplicitConversion turned the STRING "false" into `true`, so an
      // unpublish request would have published. This flag decides what every
      // signed-in user can see.
      await expect(
        pipeRejects(UpdateRoadmapItemDto, { isPublished: value }),
      ).resolves.toBe(true);
    },
  );

  it('still accepts real booleans, both of them', async () => {
    await expect(
      throughPipe(UpdateRoadmapItemDto, { isPublished: false }),
    ).resolves.toMatchObject({ isPublished: false });
    await expect(
      throughPipe(UpdateRoadmapItemDto, { isPublished: true }),
    ).resolves.toMatchObject({ isPublished: true });
  });

  it('keeps zhTW:null intact through the pipe, so clearing survives', async () => {
    // whitelist strips properties with no validation metadata; @ValidateIf
    // counts as metadata, so this must arrive as present-and-null rather than
    // being quietly dropped into "omitted".
    const dto = await throughPipe(UpdateRoadmapItemDto, { zhTW: null });
    expect(dto).toHaveProperty('zhTW', null);
  });

  it('trims reorder ids', async () => {
    const dto = await throughPipe(ReorderRoadmapDto, { ids: ['  a  '] });
    expect(dto.ids).toEqual(['a']);
  });

  it('rejects an unknown field rather than ignoring it', async () => {
    await expect(
      pipeRejects(UpdateRoadmapItemDto, { isPublishd: true }),
    ).resolves.toBe(true);
  });
});
