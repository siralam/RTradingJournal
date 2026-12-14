---
trigger: always_on
---

# Cross-Cutting Conventions — detailed reference (AI agent rules)

The root `AGENTS.md` keeps a one-line index of every convention; the full detail,
rationale, and examples live here. Complements `technical-best-practises.md`
(abstraction) and `frontend_conventions.md` (the "emptiness is not absence"
principle, which elaborates the frontend angle of #9 / #14 / #15).

Convention numbers match the `AGENTS.md` index.

## 9. Decimal contract

All monetary/quantity values use arbitrary-precision decimals end-to-end — **no
IEEE-754 floats**. Postgres columns are `numeric(65,30)` (Prisma default); the wire
format is JSON **string** (e.g. `"123.45"`). Both sides compute with ONE `decimal.js`
class at ONE setting (precision 50, `ROUND_HALF_UP`), owned by the shared package
(`packages/shared/src/decimal.ts`): the backend imports `Decimal` from
`src/common/decimal.ts`, the frontend from `src/utils/decimal.ts`, and both of those
re-export the shared one. Neither app may install or import `decimal.js` itself (a
second copy is a second class without the setting; the web's node_modules holds one
for jsdom) — ESLint blocks the import on both sides. Backend: never use
`Prisma.Decimal` — it is Prisma's private copy of decimal.js, and when the two mix,
the left-hand number silently decides the precision. Values Prisma reads are still
instances of its copy, so `src/prisma/prisma-decimal.ts` (loaded by `PrismaService`)
gives that copy the same setting; writes take a decimal.js value directly. ESLint
enforces this (only `src/prisma/prisma-decimal.ts` may touch Prisma's copy; test
doubles use `test/support/db-decimal.ts` to return database-like values); check a
value with `Decimal.isDecimal(v)`, not `instanceof`, since a database value is the
other class.
Parse-on-ingress at the TanStack Query boundary via `src/utils/parsers.ts`.
Serialize on egress without exponent notation: the backend uses `serializeDecimal`
for computed values and `.toFixed()` for raw model fields; never `.toString()`,
which prints a value below 1e-7 as `"1e-8"` (the web then rejects it and shows
`--`). The type-aware ESLint rule `rtj/no-decimal-to-string`
(`eslint-rules/no-decimal-to-string.mjs`, tested by `npm run test:lint-rules`)
catches `toString` / `toJSON` / `valueOf` / `toPrecision` / `toExponential` and
`String(d)` on a Decimal in backend code; `${d}` is already caught by
`restrict-template-expressions`. It is off in tests, where the text never reaches
the wire. It cannot see `JSON.stringify` of an object holding a Decimal, so
response DTOs type money fields as `string`. Backend DTOs validate numeric strings
with `@IsDecimalString()` (rejects scientific notation). Form inputs use `<DecimalInput>`
(type="text", inputMode="decimal", no step buttons) — never `<Input type="number">`
for money/quantities. Use `ZERO`/`HUNDRED` constants from `src/utils/decimal.ts`.
`.toNumber()` only at Recharts boundaries.

## 10. Currency display rule

Entity-level amounts (position price, cost, P&L, transaction amounts, cashflow
amounts) are always in **their own currency** — no conversion. Portfolio-level
aggregations (NAV, total P&L, market exposure, % NAV, R units, exposure by tag,
XIRR) convert all amounts to the **user's base currency** via FX rates before
aggregation. The base currency and R percentage live on the user's `Portfolio` row
(not `UserSettings`); `PortfolioService.getDefaultPortfolioId(userId)` resolves the
active portfolio at the controller boundary (cached). FX is server-side: when FX
rates are needed but unavailable the metrics endpoint returns 503 /
`FX_RATES_UNAVAILABLE`, the layout shows a banner, and the dashboard renders `--`
for affected metrics.

## 12. User timezone

`UserSettings.timezone` (IANA, default `'UTC'`, canonicalised on write via
`Intl.DateTimeFormat`) affects **only** (a) the recurring-cashflow /
recurring-FX-conversion schedulers — each occurrence is worked out from the
template's start day and clock time in `userTz` (`occurrenceAt` in
`src/common/utils/recurrence.ts`), so schedules keep their wall-clock across DST
and month ends; (b) frontend display / form-input rendering. The `currentYear`
of `GET /portfolio/nav` (the YTD year) is the **UTC** year, the same boundary the YTD
maths uses (`portfolio.controller.ts`). **All historical NAV math (`nav-sweep`,
`getNavOnDate`, YTD opening anchor, equity-curve buckets, date-FX flow
classification) is universally UTC** — no per-user TZ awareness in those code paths.
See `DECISIONS.md` ADR-20 (universal UTC math invariant + future-cutoff invariant;
it also fixes the date-FX "own date" of a flow as its UTC calendar date). TZ helpers live in
`src/common/utils/timezone.ts` (`normalizeIanaTimezone`,
`rebaseInstantBetweenZones`, `frequencyToCalendarUnit`; wall-clock ↔ instant,
`partsInZone` / `instantFromZoneParts`, comes from `@rtj/shared`, which the web
uses too) and
`src/common/utils/user-timezone.ts` (`getUserTimezone(tx, userId)` — call inside
`$transaction` so the TZ read joins the same snapshot as template reads).
`PATCH /user/settings` accepts optional `shiftRecurringSchedules: boolean` (default
`false`); when true alongside a TZ change, every active recurring template's
`startDate` / `endDate` / `lastGeneratedDate` is rebased so each fires at the same
wall-clock in the new TZ.

## 13. Soft-delete policy

**User-initiated deletes are soft-delete only** — every API path that removes a
user-owned entity (Position, Transaction, Cashflow, FXConversion, RecurringCashflow,
RecurringFXConversion, Tag) sets `deletedAt = NOW()` instead of issuing `DELETE`.
Cascading deletes triggered by user intent (e.g. deleting a Position archives its
Transactions) follow the same rule and must be implemented in app code — Prisma's
`onDelete: Cascade` does **not** fire on soft-delete. Every read query against a
soft-deletable entity must filter `deletedAt: null`; this is explicit (no Prisma
middleware magic) so the filter is greppable and AI-edits stay correct. Hard
`DELETE` is reserved for: schema migrations, test fixtures, internal cleanup/admin
scripts — i.e. anything not initiated by an authenticated user. Write hooks (Balance
/ denormalized columns) **must still run** on soft-delete: archiving a cashflow
reverses its Balance impact, archiving a position reverses its cash impact and
recomputes nothing.

## 14. Never fabricate `0` (or any sentinel) for an unknown meaningful number

`0` is a real, meaningful value (a flat price change, a zero balance), so it can
never stand in for "unavailable". When a numeric value is genuinely missing
(provider omitted it, no data yet), surface an explicit `null` / gap, or raise a
loud error — never `?? 0`, never a fabricated `"0%"`. This is the egress-boundary
corollary of the gap-never-fabricate policy; applies to
every API field, calculator output, and DTO. Distinguish the two cases in tests: a
genuine `0` must serialize as `"0"`, while unavailable must serialize as `null`. The
frontend angle (the `||` / `??` falsy trap, omit-vs-clear on PATCH) is in
`frontend_conventions.md`.

## 15. Do not model API responses on how the UI will display them

Return raw domain values, not display-formatted strings — e.g. a change ratio
crosses the wire as the decimal-string fraction `"0.0095"` (per the convention-9
decimal contract), NOT `9.5`, NOT `"9.5%"`. Percent signs, rounding, locale, and
unit suffixes are presentation concerns the client owns. The API's job is to
transmit the accurate value; the value's *type* on the wire still follows the
decimal-string contract for any monetary/quantity/ratio field.

---

## Lint/format gates — backend (`r_trading_journal_backend/`)

Backend CI runs `eslint "{src,apps,libs,test}/**/*.ts" --max-warnings 0` and
`prettier --check "src/**/*.ts" "test/**/*.ts"` before typecheck/build/test. ESLint
extends `tseslint.configs.recommendedTypeChecked` (all `no-unsafe-*` rules active).
Conventions established during cleanup:

- Never introduce `any` — use Prisma generated types (`Prisma.<Entity>UpdateInput`,
  `Prisma.<Entity>CreateManyInput`) for service update/create payloads, and Prisma
  model types (`RecurringCashflow`, etc.) for service helper params.
- Controllers receiving `req.user` use `@Request() req: AuthenticatedRequest` from
  `src/common/types/authenticated-request.ts`. Import it with `import type` (TS1272
  with `emitDecoratorMetadata`).
- Untyped JSON sources (`JSON.parse`, `await fetch(...).json()`) require an explicit
  `as <Interface>` cast at the boundary.
- Use `??` for env-var/optional fallbacks, not `||`.
- In specs, type Jest mock arg extraction (e.g.
  `mock.calls as [Prisma.PositionCreateArgs][]`) instead of `as any`.
- Run `npm run lint` and `npm run format` locally before pushing — CI will fail on
  any error or warning.

## Lint/format gates — frontend (`r_trading_journal_web/`)

Web CI runs `npm run lint` (eslint flat config: `@eslint/js` + `typescript-eslint`
recommended + `eslint-plugin-react-hooks` v7 + `eslint-plugin-react-refresh` +
`eslint-config-prettier`) and `npm run format:check` before typecheck/build/test.
Conventions established during cleanup:

- Never introduce `any` — use `Record<string, unknown>` for opaque JSON request
  bodies (the apiClient body type is `unknown`), or `Parameters<typeof fn>[0]` to
  derive input types from existing functions.
- Prefix genuinely unused parameters/destructures with `_` (rule allows `^_`); don't
  suppress with `// eslint-disable`.
- Three React 19 hook rules are downgraded to **warn**, not error:
  `react-hooks/set-state-in-effect`, `react-hooks/refs`,
  `react-refresh/only-export-components`. Reason: these flag legacy prop→state sync
  patterns and shadcn-generated UI files that are out of scope for routine work.
  Treat new warnings as smells worth investigating, not blockers.
- `recommendedTypeChecked` is intentionally **not** enabled (would surface
  `no-unsafe-*` against `Record<string, unknown>` API bodies). Revisit if specific
  bug classes warrant it.
- Run `npm run lint` and `npm run format` locally before pushing — CI will fail on
  any error.
