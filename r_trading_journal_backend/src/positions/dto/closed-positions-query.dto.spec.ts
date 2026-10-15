import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ClosedPositionsQueryDto,
  MAX_CLOSED_POSITION_TAG_FILTER,
} from './closed-positions-query.dto';

/**
 * Targeted validation tests for the comma-separated `tagIds` query param the
 * global ValidationPipe relies on for `GET /positions/closed`.
 */
describe('ClosedPositionsQueryDto — tagIds', () => {
  const A = '0b6f4f8e-3c1a-4c2e-9a51-2f1d7c9e8b10';
  const B = '6a3e2d1c-7b8f-4e5d-a1c2-3b4d5e6f7a8b';

  async function validateQuery(query: Record<string, unknown>) {
    const instance = plainToInstance(ClosedPositionsQueryDto, query);
    return { instance, errors: await validate(instance) };
  }

  it('splits a comma list into ids (trimmed, duplicates removed)', async () => {
    const { instance, errors } = await validateQuery({
      tagIds: `${A}, ${B},${A},`,
    });
    expect(errors).toEqual([]);
    expect(instance.tagIds).toEqual([A, B]);
  });

  it('repeated form (?tagIds=a&tagIds=b) is trimmed and de-duplicated too', async () => {
    const { instance, errors } = await validateQuery({
      tagIds: [` ${A}`, `${B},${A}`],
    });
    expect(errors).toEqual([]);
    expect(instance.tagIds).toEqual([A, B]);
  });

  it('an empty value means no tag filter', async () => {
    const { instance, errors } = await validateQuery({ tagIds: '' });
    expect(errors).toEqual([]);
    expect(instance.tagIds).toEqual([]);
  });

  it('is optional', async () => {
    const { instance, errors } = await validateQuery({});
    expect(errors).toEqual([]);
    expect(instance.tagIds).toBeUndefined();
  });

  it('rejects an id that is not a UUID', async () => {
    const { errors } = await validateQuery({ tagIds: `${A},not-a-uuid` });
    const err = errors.find((e) => e.property === 'tagIds');
    expect(Object.keys(err?.constraints ?? {})).toContain('isUuid');
  });

  it('rejects more ids than the cap', async () => {
    const ids = Array.from(
      { length: MAX_CLOSED_POSITION_TAG_FILTER + 1 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const { errors } = await validateQuery({ tagIds: ids.join(',') });
    const err = errors.find((e) => e.property === 'tagIds');
    expect(Object.keys(err?.constraints ?? {})).toContain('arrayMaxSize');
  });
});
