import { Prisma } from '@prisma/client';

/**
 * Field caps for roadmap item content.
 *
 * The admin write DTOs validate against them with `@MaxLength`, so these are
 * the gate that produces a 400. The `VarChar` widths in `schema.prisma` are
 * the DB-level backstop behind it: reaching a column width means the DTO gate
 * was bypassed, and it surfaces as a Prisma 500 rather than a validation
 * error.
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
 * Ceiling on how many live items the roadmap may hold. Neither endpoint
 * paginates, so this is not a page size.
 *
 * It binds at WRITE time: `AdminRoadmapService.create` refuses the item that
 * would exceed it (`ROADMAP_FULL`). That is what makes it a real bound —
 * enforced only on the read, the timeline would silently drop entries past it
 * AND reorder would become permanently impossible, because the full id set
 * would trip the DTO's `@ArrayMaxSize`.
 *
 * The user-facing read still fetches `ROADMAP_MAX_ITEMS + 1` and warns if the
 * extra row appears — defence in depth rather than the enforcement point,
 * because a bare `take` could not tell "that is all of them" from "that is
 * the first 200 of 250", and that endpoint has no next page to reveal the
 * loss. Silently serving a truncated timeline is the same class of lie as
 * fabricating a value: the page would look complete and be wrong.
 *
 * The admin read applies neither, on purpose: the write gate already bounds
 * the table, and an admin who somehow IS over capacity needs to see every row
 * in order to delete one. A bare `take` cannot tell "that is all of them" from "that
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
