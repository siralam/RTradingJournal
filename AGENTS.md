# R Trading Journal — Project Overview

## What belongs in this file

Every session loads this whole file, so keep it small (about 6–7k tokens). A line stays only if BOTH are true:

1. **Most sessions need it**: what the project is, where things are, how to build and test, and rules for all code.
2. **It is hard to find elsewhere**, in the code or in the topic doc the task will open anyway.

Exception: a **trap that silently causes damage** (see Reminders) stays even if it is rare.

Everything else goes where it belongs: a comment in the code it is about, `schema.prisma`, `.env.example`, or a topic doc (see On-Demand Notes). A decision that differs from normal practice and matters far from its code goes to `DECISIONS.md` (rule: `/adr-clean-up`). Before adding a line here, ask: "would most sessions be worse without it?" If not, write it in its home and add at most a short pointer here. `/agents-md-clean-up` checks this file against this rule; `/adr-clean-up` does the same for `DECISIONS.md`.

## Business Context

A personal portfolio and trading journal. Users record positions, transactions, cashflows and FX conversions, and see portfolio analytics.

- **R units**: a risk unit, a set percentage of NAV.
- **NAV**: Net Asset Value of the portfolio.
- **Returns** (`GET /portfolio/nav`, computed by the server in base currency): `xirr` (yearly rate, money-weighted), `projectedAnnualReturn`, `ytdReturn` / `pnlSinceInceptionReturn` (money-weighted, not yearly), and their time-weighted twins `ytdReturnTwr` / `pnlSinceInceptionReturnTwr`. On a data gap the four YTD / since-inception rates are `null`. Some older fields (`xirr`, `projectedAnnualReturn`, `ytdPnl`, `totalPnl`) still give "0" (tracked in `TODO.md`). Definitions: field descriptions in `portfolio-nav.dto.ts`. Methods: `HISTORICAL_DATA_DESIGN.md` §6.4, `twrr-calculator.ts`.
- **Dashboard**: KPI cards, the performance chart (portfolio vs benchmarks vs one tag), Exposure by tag, and the first-run screen. Layout: `API_CONTRACTS.md`. Chart maths: header of `packages/shared/src/performance/performanceSeries.ts`.
- **Cashflows and P&L**: `DEPOSIT` / `WITHDRAWAL` move the user's own money and are **not** P&L. `PROFIT` / `COST` **are** P&L (`nav-sweep.ts` header).
- **Currencies**: each user has a base currency. If the FX provider is down for long, the server uses the last good rates (up to 24h old) and the dashboard shows a banner (`MARKET_DATA.md`).
- **Recurring entries**: cashflows and FX conversions can repeat daily/weekly/monthly/yearly (`common/utils/recurrence.ts`).
- **Tags**: coloured labels on positions, transactions, cashflows and FX conversions.
- **Market data**: live stock/crypto prices and benchmarks (`MARKET_DATA.md`).
- **Position benchmark**: a position can be compared with a benchmark ticker (allowed list: `src/common/benchmarks.ts`), both as total return. Details: `benchmark-price.service.ts` header, web `positionBenchmark.ts` / `positionCost.ts`.

## Repository Layout

One git repo (ADR-84). Each app has its own `package.json` and lockfile, and builds, tests and lints on its own (no npm workspaces). Each CI workflow (`backend-ci.yml`, `web-ci.yml`, `shared-ci.yml`, `mcp-ci.yml`) runs only when its folder (or `packages/shared` for the apps) changes. A change to both apps is ONE commit.

```
r_trading_journal/               ← root: docs, compose stack, CI, deploy scripts
├── packages/shared/             ← code both apps use (Decimal, benchmarks, performance maths, time-zone ↔ instant)
├── packages/mcp/                ← local stdio MCP server (thin client over REST API via scoped API token; not in Docker images)
├── r_trading_journal_backend/   ← NestJS REST API
│   ├── src/                     ← modules, controllers, services, DTOs
│   └── prisma/                  ← schema and migrations
└── r_trading_journal_web/       ← React app (Vite)
    ├── src/                     ← user app and shared source
    └── admin/                   ← separate admin app (reuses src/; see `vite.admin.config.ts`)
```

The apps link `packages/shared` as `@rtj/shared`. npm only links it and does not install it (see Reminders). Each app's `dev` / `start` / `test` / `build` script rebuilds it when its source changed. Docker images build from the root. More: `packages/shared/README.md`.

## Domain Entities

Field details and reasons are in the `schema.prisma` comments. Read them before changing a model.

| Entity | What it is |
|---|---|
| User / UserIdentity / ApiToken | A login (password is null for Google-only accounts) / a link to Google sign-in / a hashed scoped personal API token (`rtj_...`) for programmatic or MCP access |
| UserSettings | Language, display name, timezone, theme, up/down colours |
| Role / UserRole / AiUsageLedger | Roles and their abilities (list: `src/entitlements/entitlements.catalog.ts`) / who has which role, until when / AI spend per user per month (ADR-44) |
| Portfolio / Balance | A user's portfolio (base currency, R %) / cash per currency, updated by write hooks |
| Position | A holding: `STOCK`, `CRYPTO` or `CUSTOM` (price typed by the user). Saved totals (`currentQuantity`, `averageEntryPrice`, `realisedPnl`, …) are updated by write hooks |
| Transaction | BUY / SELL / DIVIDEND / OTHERS on a position |
| Cashflow / RecurringCashflow | DEPOSIT / WITHDRAWAL / COST / PROFIT / a repeating template for one |
| FXConversion / RecurringFXConversion | A currency exchange / a repeating template (its `toAmount` is worked out when each entry is made) |
| FxRate | Latest rate per currency pair; the fallback when the provider is down |
| StockAsset / Exchange | A stock (its display name) / the exchange it trades on |
| CryptoAsset / CryptoProviderMapping | A coin, one row per `symbol` (ADR-23) / the ONLY place a provider's coin id is stored |
| Tag | A coloured label |
| Notification | A message under the header bell |
| SupportRequest | A Help & Feedback message; never changed after it is saved |
| RoadmapItem | Roadmap text written by the admin, shown to every user (no `userId`) |
| ImportSession (+ Upload / ChatMessage / ChatFile) | One CSV or AI import (`IMPORT_DESIGN.md`) |
| BrokerConnection / BrokerSyncRun / BrokerPendingItem | IBKR Flex & Futu (HK) OpenAPI encrypted config (JWT-only), sync runs, and approval inbox (`DECISIONS.md` ADR-85/86, `API_CONTRACTS.md`) |
| *History tables, NavSnapshot | Daily prices / FX / splits / dividends, and saved daily NAV (`HISTORICAL_DATA_DESIGN.md`, ADR-38) |

---

## Backend — `r_trading_journal_backend/`

### Tech Stack

- **Runtime**: Node.js + TypeScript (strict)
- **Framework**: NestJS 11 on Fastify
- **Database**: PostgreSQL + TimescaleDB, through Prisma 5.22
- **Cache**: Redis, for live prices, FX rates and rate-limit counters. Everything in it can be rebuilt from Postgres or a provider.
- **Market data**: background jobs write prices to Redis; requests read only from Redis. Read `MARKET_DATA.md` before changing providers, refresh jobs, symbol search, cache times or FX.
- **Historical data**: daily price / FX / split tables (TimescaleDB) and the saved daily NAV. Read `HISTORICAL_DATA_DESIGN.md` and ADR-38 before changing them.
- **Scheduled jobs**: `@nestjs/schedule`. Find them with `grep -rn "@Cron" src`; each service's header explains its job.
- **Events**: `@nestjs/event-emitter`, used when a lower module must not import a higher one. The event type lives with the module that sends it.
- **Auth**: JWT + bcrypt, Google sign-in, and a sign-up flow that never reveals whether an email has an account. Before changing auth or the sign-in screens, read ADR-34 and the comments in `google-auth.service.ts`, `password-reset.service.ts` and `LoginResult` (`auth.service.ts`).
- **Validation**: class-validator with a global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`)
- **API docs**: Swagger at `/api`. **Config**: `@nestjs/config`.

### Architecture & Patterns

- **Modules**: one NestJS module per feature; its header explains its own rules. Numbers that need many tables (NAV, P&L, %NAV, sizeR) live in `portfolio/`: pure maths in `calculators/`, Prisma-to-maths shaping in `adapters/`.
- **Write hooks** (`src/portfolio/write-hooks/`): every change to cash or a position goes through an apply/reverse hook pair, inside one database transaction. An update first reverses the old row, then applies the new one. Position totals are rebuilt by replaying all its transactions.
- **List endpoints** filter, sort and paginate on the server. Their query params, DTOs and pages are in **`API_CONTRACTS.md`**. Read it before changing one.
- **Decimal**: all maths uses `Decimal` from `src/common/decimal.ts`, never `Prisma.Decimal` (ESLint checks this). Output: `serializeDecimal` for computed values, `.toFixed()` for stored fields, never `.toString()`. Convention #9.
- **Layers**: controller → service → Prisma (no repository layer).
- **Users' data**: every service method takes `userId` first. Another user's data returns **404**.
- **DTOs**: separate Create / Update / Response DTOs, with `class-validator` and `@ApiProperty()`.
- **Sessions**: `JwtAuthGuard` on controllers; opted-in journal/read/export routes use `JwtOrApiTokenGuard` + method-level `@AllowApiToken(scope)` (fail-closed; `API_CONTRACTS.md`). The web gets a fresh token from `POST /auth/refresh` on load and about once a day, so `JWT_EXPIRATION` is how long a user can be away. Changing the password, or "sign out other sessions", makes older tokens fail with 401 (`auth.service.ts`, `auth/strategies/jwt.strategy.ts`, ADR-34); admin `signOutAllSessions` also revokes active `ApiToken` rows.
- **Rate limits**: limit names are registered once in `src/common/throttler.config.ts`. A `@Throttle` with an unregistered name is **silently ignored**, so each route's test checks the name. For a per-account limit, use `UserThrottlerGuard` after `JwtAuthGuard` or `JwtOrApiTokenGuard`.
- **Pagination**: `page` (default 1), `pageSize` (default 50) → `{ data, pagination: { page, pageSize, totalItems, totalPages } }`. **Bulk delete**: `POST /{resource}/bulk-delete` with `{ ids }`.
- **Tests**: `npm test` for unit tests (`npx jest` skips the `packages/shared` rebuild). `npm run test:integration` runs `test/integration/` on a temporary real database (never the dev DB). Use it for SQL and database transactions, which unit tests cannot check.
- **CI checks**: the full list is in `.github/workflows/backend-ci.yml`. The main ones: `npx eslint "{src,apps,libs,test}/**/*.ts" --max-warnings 0`, `npx prettier --check "src/**/*.ts" "test/**/*.ts"`, `npx tsc --noEmit`, `npm test`. (`npm run lint` and `npm run format` change files.) More rules: `.agent/rules/conventions.md`.

### Environment Variables

Listed and explained in `.env.example` (root, production) and `r_trading_journal_backend/.env.example` (local). Production stops at start-up if `JWT_SECRET` is missing or a placeholder. `TURNSTILE_SECRET` is also required in production; in dev, a missing one makes the CAPTCHA accept everything. `COOKIE_SECRET` must be set in production. Without `RESEND_API_KEY`, emails are only logged, not sent. Google, OpenRouter and file-storage keys turn their feature off when missing.

---

## Frontend — `r_trading_journal_web/`

### Tech Stack

React 19 + TypeScript 5 (strict) · Vite 6 · shadcn/ui (Radix + Tailwind CSS 4, light/dark via `data-theme` on `<html>`; `next-themes` is installed but not used) and our own components in `src/components/ds/` · Lucide icons · Framer Motion · React Hook Form · Recharts · i18next (`en`, `zh-TW`) · Sonner · date-fns · TanStack Query.

### Architecture & Patterns

- **Routes**: React Router. Signed out, `/`, `/login` and `/reset-password` show the public front page (`src/components/landing/`). `/legal` is public and sits outside `AuthenticatedLayout`. The admin app is separate (`admin/`), not a route. Each page in `src/routes/` loads its own data. Quick-add links use `?action=add`.
- **Adding a page** needs four things: a loader in `src/routes/pageLoaders.ts`, a `lazyPage` in `src/routes/pages.ts`, an entry in `PAGE_FILE_MODULES` (`src/buildPlugins/pageFilesPlugin.ts`; the build fails without it), and its path in `OWN_FILE_PAGES` (`src/routes/firstScreen.ts`; without it the page is silently never preloaded). Never import a page directly from shell code. Why: `src/routes/lazyPage.tsx` header.
- **Data**: TanStack Query hooks in `src/hooks/`, keys in `queryKeys.ts`. Mutations refresh related data. NAV, %NAV, sizeR and riskInR come from the server; the web does not add them up.
- **API calls**: `src/utils/api/` (`client.ts` has `apiClient` and `ApiError`). Import from `utils/api`.
- **Components**: grouped by feature in `src/components/`. Shared pieces in `src/components/ui/` and `src/components/ds/`. Types in `src/types/index.ts`. Dialogs through `useDialog()`.
- **Hiding amounts**: the eye button in the header hides money and quantities (`src/masking-context.tsx`). Wrap every money/quantity formatter call in `mask(...)` or `keepVisible(...)`; the ESLint rule `rtj/require-masking-annotation` checks this.
- **Up/down colours**: every green/red for a price move, P&L, return or BUY/SELL uses `--color-price-up` / `--color-price-down`, which swap for users who want red for up. Never use `success` / `destructive` for up/down; `src/utils/priceColors.test.ts` checks this.
- **Mobile**: mobile-first Tailwind; the mobile menu is a Sheet drawer.
- **CI checks**: the full list is in `.github/workflows/web-ci.yml`. The main ones: `npm run lint`, `npm run format:check`, `npx tsc --noEmit`, `npm test`. More rules: `.agent/rules/conventions.md`.

### Environment Variables

`VITE_API_BASE` (default `http://localhost:3001`), `VITE_GOOGLE_CLIENT_ID`, `VITE_TURNSTILE_SITE_KEY`. `VITE_BUILD_STAMP` has **no default**: without it or a git checkout, the build fails (`vite.config.ts`, `DEPLOY.md` §4).

---

## Conventions

Short list. Full rules for #9, #10, #12, #13, #14, #15 are in **`.agent/rules/conventions.md`**; read them before relying on one.

1. **Language**: TypeScript, strict mode, everywhere
2. **Formatting**: ESLint + Prettier, everywhere
3. **Naming**: camelCase for variables/functions; PascalCase for types/classes/components; kebab-case for NestJS module folders
4. **API**: REST + JSON; dates are ISO 8601 strings in JSON and `Date` in the backend
5. **Auth**: log in → JWT in localStorage → `Authorization: Bearer <token>` on every request
6. **i18n**: every text the user sees goes through `t('key')`, keys grouped by feature (`dashboard.*`); update `en` and `zh-TW` together
7. **CORS**: set by `CORS_ORIGINS`; when unset, the local dev ports are allowed (`main.ts`)
8. **Default ports**: backend 3001, frontend 3000
9. **Decimals**: exact decimals everywhere, **no floats**; sent as JSON strings; use `<DecimalInput>` for money and quantities, never `<Input type="number">`
10. **Currency**: a single record shows its own currency; portfolio totals are converted to the base currency on the server (503 `FX_RATES_UNAVAILABLE` if rates are missing)
11. **Scale**: write fast, scalable code by default whenever it stays simple (avoid N+1 queries, unnecessary full-table loads, or wasteful work). Because this is a single-instance app for a handful of users, do **not** trade simplicity for high-traffic scale (extra caches, streaming layers, queues, or multi-instance locks) unless a real user hits a limit.
12. **Timezone**: the user's timezone affects ONLY schedules and display; **all historical NAV maths uses UTC** (ADR-20), and so does the YTD year (`currentYear`)
13. **Soft delete**: user deletes set `deletedAt`, never a real `DELETE`; every read filters `deletedAt: null`; write hooks still run
14. **Never make up `0`** (or any placeholder) for an unknown number: use `null`, a gap, or a clear error; never `?? 0`
15. **Don't shape API data for display**: send raw values (a ratio is `"0.0095"`, not `"9.5%"`)

---

## On-Demand Notes

Read the matching note before working in its area.

- `API_CONTRACTS.md`: query params, response DTOs and page layout for every list and dashboard endpoint.
- `MARKET_DATA.md`: price providers, refresh jobs, cache times, FX rates, alarms.
- `HISTORICAL_DATA_DESIGN.md`: price/FX/split history, backfill, market hours, `ytdReturn`, NAV history. Update it in the same commit as the code.
- `IMPORT_DESIGN.md`: CSV and AI import (backend `src/import/`, web `src/components/import/`).
- `DEPLOY.md`: MacBook Air home server + Cloudflare Tunnel + Docker Compose setup; deploy locally via `./scripts/deploy-local.sh` (§5); test a migration before deploy (§8a); dual backups to R2 + Google Drive (§7); Postgres/Redis settings (§7b, §7c); disk clean-up (§7e). There is no staging server.
- `DECISIONS.md`: decisions that matter far from their code. Read the related ADR before reversing or extending one. What may become an ADR: the `/adr-clean-up` skill.
- `TODO.md`: future work. Remove finished items; add new ones under the right priority.
- `.agent/rules/*.md`: detailed conventions, when to share code, frontend rules.

---

## Reminders

- **Update docs in the same commit as the code.** Details go to their home (see "What belongs in this file"). Change this file only for things most sessions need: a new module, a new tool, a new convention, a new trap.
- Write in simple English for a non-native speaker: common words, short sentences.
- Every frontend change must also work on mobile.
- Every text change goes into all languages (`en`, `zh-TW`).
- **`packages/shared` needs its own `npm ci`** after a fresh clone or a change to its lockfile: `cd packages/shared && npm ci`. A running dev server sees changes there only after a restart, and `npx jest` / `npx tsc` do not rebuild it.
- **The local DB is not migrated for you.** After pulling a new migration, or if the web app keeps loading after a `git pull`, run `cd r_trading_journal_backend && npx prisma migrate deploy`. Prisma errors `P2021` / `P2022` are the sign.
- **The privacy policy (`/legal`) states facts about the running system**: data processors, cookies and browser storage, how long data is kept, backups, hosting region. If you change one of these, update the policy text (`en` and `zh-TW`) in the same commit (ADR-71).
- **The local dev DB holds the owner's real data.** Never accept a reset that deletes it.
- **Never edit a migration file after it has run.** Prisma saves a checksum, and an edited file makes `migrate dev` ask to wipe the database. Finish the SQL before you apply it. Check: `npm run verify:migration-checksums` (steps in the script header).
- **Prisma cannot see partial indexes**, so `migrate dev` will try to `DROP` them (ADR-16). Read the generated SQL and remove any unexpected `DROP INDEX`. Add every new partial index to `prisma/partial-index-guard.sql`. Check: `npm run verify:partial-indexes`.
- **Every hypertable needs an explicit `chunk_time_interval`.** The 7-day default made thousands of chunks and took production down (`out of shared memory`, `DEPLOY.md` §7b). Check: `npm run verify:chunk-intervals`.
