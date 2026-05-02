# R Trading Journal — Project Overview

## Business Context

R Trading Journal is a personal portfolio and trading journal application. It helps users track investment positions, transactions, cashflows, and FX conversions with portfolio analytics. Key domain concepts:

- **R units** — risk management metric based on a configurable percentage of NAV
- **NAV** — Net Asset Value of the portfolio
- **TWRR** — Time-Weighted Rate of Return
- **Multi-currency** — users set a base currency; FX conversions bridge different currencies
- **Recurring entries** — cashflows and FX conversions can be scheduled (daily/weekly/monthly/yearly)
- **Tags** — user-defined color-coded labels for categorising positions, transactions, cashflows, and FX conversions
- **Market data** — live stock/crypto prices and benchmark comparisons (e.g.SPY, QQQ)

## Repository Layout

```
r_trading_journal/          ← you are here (parent workspace)
├── r_trading_journal_backend/   ← NestJS REST API (package.json lives here)
│   ├── src/                     ← source code (modules, controllers, services, DTOs)
│   └── prisma/                  ← Prisma schema & migrations
└── r_trading_journal_web/       ← React SPA (Vite)
    └── src/                     ← source code (components, utils, types, i18n)
```

## Domain Entities

| Entity | Description |
|---|---|
| User | Auth identity (email + hashed password) |
| UserSettings | Base currency, R percentage, FX-in-performance flag, subscription tier (FREE/PREMIUM) |
| Position | An investment position (ticker, asset type, dates, stop losses, tags) |
| Transaction | BUY / SELL / DIVIDEND / OTHERS linked to a position |
| Cashflow | DEPOSIT / WITHDRAWAL / COST / PROFIT with currency |
| RecurringCashflow | Template that auto-generates cashflows on schedule |
| FXConversion | Currency conversion record with transaction cost |
| RecurringFXConversion | Template that auto-generates FX conversions on schedule |
| Tag | User-scoped label with a colour |

---

## Backend — `r_trading_journal_backend/`

### Tech Stack

- **Runtime**: Node.js + TypeScript (ES2023, strict mode)
- **Framework**: NestJS 11
- **HTTP server**: Fastify (`@nestjs/platform-fastify`)
- **Database**: PostgreSQL via Prisma 5.22
- **Cache**: Redis via ioredis (stock prices 5-min TTL, crypto prices 10-min TTL, symbol info 30-day TTL, FX rates 15-min TTL, CoinGecko symbol map 7-day TTL)
- **Market data**: Two independent refresh services write to Redis; `MarketDataService.getBatchPrices()` reads exclusively from Redis. **Stocks**: `StockRefreshService` routes by exchange — US symbols (no dot suffix, e.g. `AAPL`) go through `FinnhubProvider` under the 60 calls/min rate-limited queue; non-US symbols (e.g. `2828.HK`, `VOD.L`) go through `YahooProvider` (`v8/finance/chart`, no API key, ≤5 concurrent requests). Routing exists because Finnhub's free plan returns 403 on non-US `/quote`. Symbol search still uses Finnhub (covers global on free tier). Scheduler: `@Interval(60_000)`. **Crypto**: `CryptoRefreshService` + `CoinGeckoProvider` — single batch call covering all crypto tickers via `/simple/price`, `@Interval(300_000)` (5 min). CoinGecko provides consolidated cross-exchange USD prices; symbol-to-ID mapping cached in Redis from `/coins/list`
- **Scheduler**: `@nestjs/schedule` — `ScheduleModule.forRoot()` in AppModule
- **FX rates**: ExchangeRate-API (`open.er-api.com`) — free, no API key, 161+ currencies. Proxied through `GET /market/fx-rates?base={currency}`
- **Auth**: JWT (passport-jwt) + bcrypt password hashing
- **Validation**: class-validator + class-transformer with a global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`)
- **Docs**: Swagger/OpenAPI at `/api`
- **Config**: `@nestjs/config` (global ConfigModule)

### Architecture & Patterns

- **Modular**: one NestJS module per domain feature (`positions/`, `transactions/`, `cashflows/`, etc.). Cross-entity aggregation (NAV, total P&L, %NAV, sizeR, etc.) lives in `portfolio/` — its `calculators/` subfolder holds framework-free pure functions, `adapters/prisma-to-calc.ts` shapes Prisma rows into calculator types, `portfolio.service.ts` orchestrates fetch → two-pass build → metrics. Future cross-entity reads (dashboard, historical P&L) will live in this module
- **Decimal serialization**: `serializeDecimal(d, maxDp=20)` at `src/common/decimal.ts` converts a `Prisma.Decimal` to a JSON-safe string with at most 20 decimal places (HALF_UP rounding). Use this on the egress boundary for any computed Decimal field; raw model fields can use `.toString()` directly
- **Controller → Service → Prisma**: controllers delegate to services; services call PrismaService directly (no repository layer)
- **Multi-tenancy**: every service method takes `userId` as its first argument; data is isolated per user
- **DTOs**: separate Create, Update, and Response DTOs per entity. Decorated with `class-validator` and `@ApiProperty()` for Swagger
- **Auth guard**: `JwtAuthGuard` applied at controller level; user extracted from `req.user`
- **Error handling**: NestJS built-in exceptions (`NotFoundException`, `UnauthorizedException`, `ConflictException`). Unauthorised access returns 404 (security through obscurity)
- **Pagination**: query params `page` (default 1) and `pageSize` (default 50). Response shape: `{ data: T[], pagination: { page, pageSize, totalItems, totalPages } }`
- **Bulk deletes**: `POST /{resource}/bulk-delete` with body `{ ids: string[] }`
- **Lint/format gates (CI)**: backend CI runs `eslint "{src,apps,libs,test}/**/*.ts" --max-warnings 0` and `prettier --check "src/**/*.ts" "test/**/*.ts"` before typecheck/build/test. ESLint extends `tseslint.configs.recommendedTypeChecked` (all `no-unsafe-*` rules active). Conventions established during cleanup:
  - Never introduce `any` — use Prisma generated types (`Prisma.<Entity>UpdateInput`, `Prisma.<Entity>CreateManyInput`) for service update/create payloads, and Prisma model types (`RecurringCashflow`, etc.) for service helper params.
  - Controllers receiving `req.user` use `@Request() req: AuthenticatedRequest` from `src/common/types/authenticated-request.ts`. Import it with `import type` (TS1272 with `emitDecoratorMetadata`).
  - Untyped JSON sources (`JSON.parse`, `await fetch(...).json()`) require an explicit `as <Interface>` cast at the boundary.
  - Use `??` for env-var/optional fallbacks, not `||`.
  - In specs, type Jest mock arg extraction (e.g. `mock.calls as [Prisma.PositionCreateArgs][]`) instead of `as any`.
  - Run `npm run lint` and `npm run format` locally before pushing — CI will fail on any error or warning.

### Key Environment Variables

`DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRATION`, `PORT` (default 3001), `FINNHUB_API_KEY`, `COINGECKO_API_KEY` (optional), `REDIS_URL`

---

## Frontend — `r_trading_journal_web/`

### Tech Stack

- **Framework**: React 19 + TypeScript 5 (strict)
- **Build tool**: Vite 6 with SWC
- **UI components**: shadcn/ui (Radix UI primitives + Tailwind CSS)
- **Styling**: Tailwind CSS 4 with CSS-variable theming (OKLCH), light/dark mode via `next-themes`
- **Icons**: Lucide React
- **Animations**: Framer Motion
- **Forms**: React Hook Form + custom DateTimePicker (shadcn Calendar + Popover + time inputs)
- **Charts**: Recharts
- **i18n**: i18next + react-i18next (English `en`, Traditional Chinese `zh-TW`)
- **Notifications**: Sonner toasts
- **Date utils**: date-fns

### Architecture & Patterns

- **Router**: React Router (`react-router-dom`) in library mode. Routes: `/` (Dashboard), `/positions`, `/transactions`, `/cashflows`, `/fx-conversions`, `/settings`, `/login`. `AuthenticatedLayout` guards protected routes, provides portfolio data via Outlet context. Thin page-wrapper components in `App.tsx` bridge router context to existing component props. Quick-add triggers use `?action=add` search params. Mobile uses a Sheet drawer with `NavLink` items
- **Component organisation**: feature components organised by domain in `src/components/` — complex features use subdirectories (e.g. `positions/PositionList.tsx` orchestrator + `AddPositionDialog.tsx`, `EditPositionDialog.tsx`, `PositionTable.tsx`, `PositionBulkActions.tsx`; `transactions/TransactionManager.tsx` orchestrator + `TransactionFormDialog.tsx`, `TransactionTable.tsx`, `TransactionBulkActions.tsx`); simpler features remain flat (e.g. `CashflowManager.tsx`); reusable primitives in `src/components/ui/`
- **Data fetching**: TanStack Query (`@tanstack/react-query`) with custom hooks in `src/hooks/`. Query key factory in `queryKeys.ts`. Mutations auto-invalidate related caches. DevTools enabled in development
- **State management**: server state via TanStack Query hooks; auth state in `useAuth` hook; portfolio data + filters in `usePortfolioData` hook; navigation via React Router URL state; remaining UI state (mobile menu, import dialog) in `AuthenticatedLayout`
- **API layer**: `src/utils/api/` directory — `client.ts` has the centralised `apiClient` wrapper, `ApiError` class, auth interceptor, and `onUnauthorized` hook. Domain files (`transactions.ts`, `positions.ts`, `cashflows.ts`, etc.) each contain per-resource functions. `index.ts` barrel re-exports everything so consumers import from `utils/api`. JWT token stored in `localStorage` and a module-level variable
- **Types**: single `src/types/index.ts` file with all shared interfaces
- **Dialog system**: custom `DialogProvider` context with `useDialog()` hook providing `alert()`, `confirm()`, `success()`, `error()` — promise-based
- **Loading states**: skeleton shimmer components in `LoadingShimmers.tsx`
- **Responsive**: mobile-first Tailwind breakpoints; mobile navigation via Sheet component
- **Path alias**: `@/*` maps to `./src/*` (configured but currently unused)
- **Lint/format gates (CI)**: web CI runs `npm run lint` (eslint flat config: `@eslint/js` + `typescript-eslint` recommended + `eslint-plugin-react-hooks` v7 + `eslint-plugin-react-refresh` + `eslint-config-prettier`) and `npm run format:check` before typecheck/build/test. Conventions established during cleanup:
  - Never introduce `any` — use `Record<string, unknown>` for opaque JSON request bodies (the apiClient body type is `unknown`), or `Parameters<typeof fn>[0]` to derive input types from existing functions.
  - Prefix genuinely unused parameters/destructures with `_` (rule allows `^_`); don't suppress with `// eslint-disable`.
  - Three React 19 hook rules are downgraded to **warn**, not error: `react-hooks/set-state-in-effect`, `react-hooks/refs`, `react-refresh/only-export-components`. Reason: these flag legacy prop→state sync patterns and shadcn-generated UI files that are out of scope for routine work. Treat new warnings as smells worth investigating, not blockers.
  - `recommendedTypeChecked` is intentionally **not** enabled (would surface `no-unsafe-*` against `Record<string, unknown>` API bodies). Revisit if specific bug classes warrant it.
  - Run `npm run lint` and `npm run format` locally before pushing — CI will fail on any error.

### Key Environment Variables

`VITE_API_BASE` (default `http://localhost:3001`)

---

## Cross-Cutting Conventions

1. **Language**: all code is TypeScript with strict mode enabled in both projects
2. **Formatting**: ESLint + Prettier in both backend and frontend
3. **Naming**: camelCase for variables/functions; PascalCase for types, classes, and React components; kebab-case for NestJS module folders
4. **API contract**: REST with JSON bodies. Dates are ISO 8601 strings over the wire, `Date` objects in the backend DB layer
5. **Auth flow**: frontend calls `POST /auth/login` → stores JWT in localStorage → sends `Authorization: Bearer <token>` on every subsequent request
6. **i18n**: every user-facing string in the frontend must use `t('key')` from `useTranslation()`. Keys are organised by feature namespace (e.g. `dashboard.*`, `positions.*`)
7. **CORS**: backend allows `localhost:5173` and `localhost:3000`
8. **Port defaults**: backend 3001, frontend 3000
9. **Decimal contract**: all monetary/quantity values use arbitrary-precision decimals end-to-end — **no IEEE-754 floats**. Postgres columns are `numeric(65,30)` (Prisma default); the wire format is JSON **string** (e.g. `"123.45"`); backend operates on Prisma `Decimal`; frontend operates on `decimal.js` `Decimal` (precision 50, `ROUND_HALF_UP`). Parse-on-ingress at the TanStack Query boundary via `src/utils/parsers.ts`; serialize-on-egress via `.toFixed()`. Backend DTOs validate numeric strings with `@IsDecimalString()` (rejects scientific notation). Form inputs use `<DecimalInput>` (type="text", inputMode="decimal", no step buttons) — never `<Input type="number">` for money/quantities. Use `ZERO`/`HUNDRED` constants from `src/utils/decimal.ts`. `.toNumber()` only at Recharts boundaries.
10. **Currency display rule**: entity-level amounts (position price, cost, P&L, transaction amounts, cashflow amounts) are always in **their own currency** — no conversion. Portfolio-level aggregations (NAV, total P&L, market exposure, % NAV, R units, exposure by tag, TWRR) convert all amounts to the **user's base currency** via FX rates before aggregation. `usePortfolioData` exposes `needsFXRates` and `fxRatesError` flags; when FX rates are needed but unavailable, the app shows an error banner and `--` for affected metrics
11. **Scalability target**: design and review every architectural decision for **~100k total users / ~100 concurrent users**. The current testing user is the developer alone, but premature optimisation should still be avoided — favour designs that scale linearly to that target without rewrites, and explicitly defer designs needed only beyond it. Document the reasoning when a "good enough at 100 concurrent" choice is made over a more elaborate one.

---

## TODO list for future reference

This section marks some TODO items here so that we won't forget in the future when trying to improve the codebase. The items should be sorted by priority: P1 (important, should be done before releasing to public), P2 (better do asap after releasing to public), P3 (nice to have).

When an item is done, please remove it from this list.

### P2

- **Sortable position list columns**. After the positions endpoint becomes server-aggregated, implement column-header sorting on `/positions`:
  - Sortable columns: Date, Quantity, Total P&L, % NAV, Size (R).
  - New first column: **Date** (extracted from the Ticker subtitle, no time component, default sort = `date desc`).
  - Active column shows `ChevronUp`/`ChevronDown`; inactive sortable headers look like normal text but have a light-gray hover background. No persistent hover icon on inactive columns.
  - Click on the already-active column toggles direction; click on a different column starts at `desc`.
  - Nulls (e.g. missing entry date, null `sizeR`) sort to the bottom regardless of direction.
  - Sort state is shared across the Open/Closed tabs (single source of truth) and is **not** persisted across page loads.
  - Sort fires a new API call: query params `?sortBy=date|quantity|totalPnl|percentNAV|sizeR&sortDir=asc|desc&status=open|closed|all`. Server sorts the enriched set, then paginates.
  - Loading: show `PositionListShimmer` while a re-sort request is pending.
  - Mobile: replace the sort-by-headers UX with a sort icon button in the search row that opens a Popover with the 5 options (radio list) and an asc/desc toggle.
  - i18n keys under `positions.sort.*` for both `en` and `zh-TW`.

### P3

- **Time-series storage for historical price data** (prerequisite for Historical P&L / 7-day P&L / 30-day P&L / equity curve features). **Requires a technical design discussion before implementation.** Open questions to resolve in that design:
  - Storage choice: TimescaleDB extension on the existing Postgres (preferred — same DB, hypertables + continuous aggregates handle partitioning and rollups out of the box) vs. a dedicated time-series DB (InfluxDB / QuestDB / Clickhouse — better raw perf but adds an operational store to keep in sync) vs. plain Postgres partitioning (manual, fine for early scale).
  - Schema: `price_history (ticker, asset_type, timestamp, price)` hypertable; whether to also store FX rate history (likely yes — historical P&L in base currency requires period-correct FX).
  - Write path: extend `StockRefreshService` / `CryptoRefreshService` to write through to both Redis (current price) and Postgres (history) on each refresh tick. Consider write batching.
  - Retention policy: how far back to keep raw ticks; what continuous-aggregate windows to materialise (1d / 7d / 30d / 1y rolling); compression policy.
  - Backfill: do we backfill historical prices on first user signup or first position add? Where from? (Most providers limit free historical access.)
  - Read path: where the Historical P&L computation lives (likely a new service in the `portfolio/` module that joins user transactions against price history at chosen timestamps).
  - Decision must be revisited only when the Historical P&L feature is on the active roadmap — do not pre-build the infrastructure.

---

## Reminders

- **Update this `CLAUDE.md` whenever any change in this file is needed after a task is done — typically before committing.** This file is the single source of truth for both Claude Code and Cursor; it must reflect the current state of the codebase. Examples of updates that must land in the same commit as the code change: new module / removed module, changed tech-stack item, new convention, new env var, finished TODO (remove the entry), new TODO (add it under the appropriate priority).
- All frontend changes should be applied to responsive mobile design as well.
- All copy/wording updates should be applied to all available languages (`en`, `zh-TW`).
