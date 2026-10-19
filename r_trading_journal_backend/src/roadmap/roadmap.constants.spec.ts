import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROADMAP_DESCRIPTION_MAX,
  ROADMAP_TIME_LABEL_MAX,
  ROADMAP_TITLE_MAX,
} from './roadmap.constants';

/**
 * The length caps live in three files — this module, `schema.prisma`, and the
 * migration that created the columns. That is a deliberate layering (DTO gate
 * in front, DB backstop behind), but keeping three copies of a number aligned
 * by a comment is the "remember to" this project converts into a guard.
 *
 * So the guard reads the widths out of the schema. Raising a cap in one place
 * and not the other fails here instead of surfacing in production as a Prisma
 * 500 on a value the DTO happily accepted.
 *
 * The migration is not checked: it cannot be edited once applied (checksum
 * guard), so a future widening is a NEW migration plus a schema change, and
 * the schema is what Prisma actually issues queries against.
 */
describe('roadmap length caps match the columns they guard', () => {
  const schema = readFileSync(
    join(__dirname, '..', '..', 'prisma', 'schema.prisma'),
    'utf8',
  );

  function varcharWidthOf(field: string): number {
    const match = new RegExp(
      `^\\s*${field}\\s+String\\??\\s+@db\\.VarChar\\((\\d+)\\)`,
      'm',
    ).exec(schema);
    if (!match) {
      throw new Error(
        `RoadmapItem.${field} has no @db.VarChar(...) in schema.prisma — ` +
          `the DB-level backstop for this field is gone.`,
      );
    }
    return Number(match[1]);
  }

  it.each([
    ['timeLabelEn', ROADMAP_TIME_LABEL_MAX],
    ['timeLabelZhTw', ROADMAP_TIME_LABEL_MAX],
    ['titleEn', ROADMAP_TITLE_MAX],
    ['titleZhTw', ROADMAP_TITLE_MAX],
    ['descriptionEn', ROADMAP_DESCRIPTION_MAX],
    ['descriptionZhTw', ROADMAP_DESCRIPTION_MAX],
  ])('%s column width equals its constant', (field, cap) => {
    expect(varcharWidthOf(field)).toBe(cap);
  });

  it('applies the same cap to both language variants of a field', () => {
    // An asymmetric pair would let an item be translatable in one language
    // and truncated in the other, which no product decision asks for.
    expect(varcharWidthOf('titleEn')).toBe(varcharWidthOf('titleZhTw'));
    expect(varcharWidthOf('descriptionEn')).toBe(
      varcharWidthOf('descriptionZhTw'),
    );
    expect(varcharWidthOf('timeLabelEn')).toBe(varcharWidthOf('timeLabelZhTw'));
  });
});
