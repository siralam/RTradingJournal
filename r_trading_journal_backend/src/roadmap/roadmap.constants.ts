import { Prisma } from '@prisma/client';

/**
 * Field caps for roadmap item content.
 *
 * These become the gate that produces a 400 once the admin write DTOs land
 * and validate against them with `@MaxLength`; until then the `VarChar`
 * widths in `schema.prisma` are the only length check, and hitting one is a
 * Prisma 500 rather than a validation error. Those widths stay a DB-level
 * backstop either way — reaching a column width means the DTO gate was
 * bypassed.
 *
 * The two are kept in step by a test (`roadmap.constants.spec.ts`) that reads
 * the widths out of `schema.prisma`, rather than by this comment: three copies
 * of a number with a "remember to" between them is exactly the coupling this
 * project converts into a guard.
 */
export const ROADMAP_TIME_LABEL_MAX = 60;
export const ROADMAP_TITLE_MAX = 120;
export const ROADMAP_DESCRIPTION_MAX = 2000;

/**
 * Safety ceiling on either read path. A roadmap is a handful of rows and
 * neither endpoint paginates, so this is not a page size.
 *
 * The read fetches `ROADMAP_MAX_ITEMS + 1` and logs loudly when the extra row
 * comes back (the admin read will do the same). A bare `take` cannot tell "that is all of them" from "that
 * is the first 200 of 250", and silently serving a truncated timeline is the
 * same class of lie as fabricating a value: the page would look complete and
 * be wrong, with nothing visible from either the user or the admin side.
 */
export const ROADMAP_MAX_ITEMS = 200;

/**
 * The one ordering rule, shared by the user-facing read and the admin read so
 * the two can never disagree about what "the roadmap order" is.
 *
 * `sortOrder` is not unique (a reorder rewrites the whole set), so the
 * `createdAt` tiebreak is what makes the rendered order deterministic rather
 * than whatever Postgres returns for equal keys.
 *
 * A FUNCTION returning a fresh array, not an exported array constant: a shared
 * mutable value that both read paths pass straight into `findMany` could be
 * sorted or pushed onto in place by either caller, silently re-ordering the
 * other. Deliberately not a query helper either — the two paths differ in
 * their `where` and their selected columns, and only this rule must live in
 * one place (`.agent/rules/technical-best-practises.md`).
 */
export function roadmapOrderBy(): Prisma.RoadmapItemOrderByWithRelationInput[] {
  return [{ sortOrder: 'asc' }, { createdAt: 'asc' }];
}
