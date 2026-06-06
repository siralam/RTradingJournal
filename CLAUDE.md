# R Trading Journal — Project Overview

## Business Context

R Trading Journal is a personal portfolio and trading journal application. It helps users track investment positions, transactions, cashflows, and FX conversions with portfolio analytics. Key domain concepts:

- **R units** — risk management metric based on a configurable percentage of NAV
- **NAV** — Net Asset Value of the portfolio
- **XIRR** — money-weighted, **annualised** rate of return from external cashflows + terminal NAV. Same definition as Excel / Google Sheets XIRR. Surfaced on `GET /portfolio/nav` as a percent
- **projectedAnnualReturn** — same XIRR but the terminal NAV is dated at the current year's 31 Dec instead of "now", so the metric reads as a realistic "on-track annual return" rather than an inflated short-horizon annualisation. Anchor resets each 1 Jan. Surfaced on `GET /portfolio/nav` as a percent
- **ytdReturn** — *true* calendar-YTD money-weighted return, **NON-annualised** (the actual fraction earned this year). Methodology: de-annualised XIRR (Method A) over [1 Jan, now] with opening NAV anchored at the **prior-year 31 Dec close**, YTD flows valued at each flow's own-date FX, terminal NAV at now. See `DECISIONS.md` ADR-01 (windowed-return baseline invariant) + ADR-02 (Method A choice). Gap → "0", total loss → "−100". Surfaced on `GET /portfolio/nav` as a percent
- **Supplementary dashboard return metrics** (all on `GET /portfolio/nav`, base currency, gap → "0" — never fabricated). **totalPnl** ("P&L since inception" value) = `live NAV − Σ lifetime DEPOSIT/WITHDRAWAL at each flow's own-date FX` — NAV-identity form (see `DECISIONS.md` ADR-03 for why this replaced the older per-event accumulation and ADR-04 for the date-FX rule). **ytdPnl** = `(live NAV − openingNAV at prior year-end) − net YTD external capital at date-FX`. **pnlSinceInceptionReturn** = lifetime de-annualised XIRR (Method A, same machinery as `ytdReturn`, but over the lifetime window). **exposurePercent** = `marketExposure ÷ NAV × 100`. Dashboard KPI cards: **NAV** · **P&L since inception** (`totalPnl` + `pnlSinceInceptionReturn`) · **YTD** (`ytdPnl` + `ytdReturn`) · **Exposure** (`exposurePercent` + value/cash). The equity-curve chart is intentionally NOT built (owner is redesigning it) — do not re-add a stub
- **Cashflow P&L semantics** — `DEPOSIT` / `WITHDRAWAL` are external capital, **excluded from P&L** (contribution baseline). `PROFIT` / `COST` are realised P&L events, **included in P&L** (absorbed into NAV via the cash-effect write-hooks, so the NAV-identity formulas don't need an explicit PROFIT/COST term). See `DECISIONS.md` ADR-07. A per-day **delta P&L** distinct from the cumulative `pnl` on `GET /portfolio/nav/history` is a deferred metric — see `TODO.md`
- **Multi-currency** — users set a base currency; FX conversions bridge different currencies
- **Recurring entries** — cashflows and FX conversions can be scheduled (daily/weekly/monthly/yearly)
- **Tags** — user-defined color-coded labels for categorising positions, transactions, cashflows, and FX conversions
- **Market data** — live stock/crypto prices and benchmark comparisons (e.g. SPY, QQQ)
- **Position benchmark** — optional per-position comparison ticker (whitelist in `src/common/benchmarks.ts`: SPY, QQQ, IWM, SPMO, VTI, VXUS, ARKK, BTC, ETH). `GET /positions/open` and `GET /positions/closed` return `benchmarkPriceAtEntry` + `benchmarkPriceAtWindowEnd` alongside `benchmark`; the frontend renders a **unit-less % return**, so benchmark-currency vs position-currency mismatch is benign. Window-end is the **live** benchmark price for open positions / the historical close at `lastTransactionDate` for closed; `atEntry` is **split-adjusted at compute time** (stocks only, raw close never mutated); resolution goes through the shared `HistoricalPriceCache`. The whitelist is always live-refreshed + history-backfilled regardless of holdings (4×/day backfill cron: 00:02 / 06:02 / 12:02 / 18:02 UTC). Full mechanics (live refresh union, BTC/ETH symbol-canonical resolution, the split-adjust interval, the raw-close cache invariant + key format) are in `DECISIONS.md` ADR-22 (currency invariance) + ADR-23 (symbol-canonical `CryptoAsset`) + ADR-25 (resolution overhaul)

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
| User | Auth identity (email + optional hashed password). `password` is nullable so accounts created via a federated provider can exist without a local password until the user sets one |
| UserIdentity | Link between a User and an external identity provider (currently `google`). Unique on `(provider, providerUserId)`. Provider-agnostic — adding GitHub/Apple later requires no schema change |
| UserSettings | FX-in-performance flag, subscription tier (FREE/PREMIUM), preferred language |
| Portfolio | Per-user portfolio (name, base currency, R percentage). Schema supports many-per-user; UI exposes one (the user's default) for now |
| Balance | Per-portfolio cash balance per currency (UNIQUE on `(portfolioId, currency)`); maintained by write hooks |
| Position | An investment position (ticker, asset type, dates, stop losses, tags, optional `benchmark`) — denormalized columns `currentQuantity`, `averageEntryPrice` (running cost of the CURRENT open lot, resets to 0 when flat), `realisedPnl`, `lastTransactionDate` kept up-to-date by write hooks. Plus three **lifetime** trade aggregates for the closed-position view — `lifetimeAvgEntryPrice` / `lifetimeAvgExitPrice` (split-adjusted, fees-excluded VWAPs of the opening / closing legs) and `openedQuantity` (signed total opened) — maintained by the same write-hook replay, nullable (null until the legs occur, never 0). Split-invariance + the VWAP basis: `DECISIONS.md` ADR-26 |
| StockAsset | Per-symbol stock instrument master (the "asset" a STOCK position points to via `canonicalSymbol`, ticker fallback) — mirrors `CryptoAsset`. Holds the human-readable `name` shown under the symbol (`null` = not-yet-fetched / backfill pending marker, never an empty string) + a reference copy of the listing's `exchangeId` (FK→`Exchange`) + `currency`. Distinct from `Exchange` (the venue: one Exchange → many StockAssets). `Position` keeps its OWN `currency` authoritative for the money pipeline. Name source (Yahoo), the create-time + background population split, and the reference-copy rationale: `DECISIONS.md` ADR-27 |
| Transaction | BUY / SELL / DIVIDEND / OTHERS linked to a position |
| Cashflow | DEPOSIT / WITHDRAWAL / COST / PROFIT with currency |
| RecurringCashflow | Template that auto-generates cashflows on schedule. An hourly cron materializes due occurrences (catch-up self-heals missed ticks); max 100 active templates per portfolio. See `DECISIONS.md` ADR-28 |
| FXConversion | Currency conversion record with transaction cost |
| RecurringFXConversion | Template that auto-generates FX conversions on schedule. Same hourly-cron materialization + 100-per-portfolio cap as RecurringCashflow. **No stored `toAmount`** — a future occurrence's FX rate is unknowable, so the template carries only the source amount + the two currencies, and each generated `FXConversion`'s `toAmount` is computed from the **latest rate at generation time** (`PortfolioService.convertAmount`; unavailable rate ⇒ the generator DEFERS that tick rather than fabricating a 0). See `DECISIONS.md` ADR-28 |
| CryptoAsset | Provider-agnostic crypto asset master row used by CRYPTO positions. **Identity = `symbol` (UNIQUE): exactly one row per symbol, the highest market-cap-rank coin for it** (see `DECISIONS.md` ADR-23). `id` is a neutral DB UUID — never a provider-derived value (ADR-24). `contractAddresses` is optional `network→address` metadata (population deferred), not identity |
| CryptoProviderMapping | Translation from internal `CryptoAsset.id` to provider-specific IDs (CoinGecko coin id, CryptoCompare symbol, Binance pair). **The ONLY place a third-party id is stored** — `providerAssetId`, unique on `(provider, providerAssetId)`. `id` is a neutral DB UUID (ADR-24) |
| Tag | User-scoped label with a colour |
| FxRate | Latest FX rates keyed by `(base, currency)`. Written by `MarketDataService.syncFxRatesToDb` (fire-and-forget after every Redis cache miss in `getFXRates`). Used by `getClosedPositions` to `ORDER BY realisedPnl * COALESCE(fx.rate, 1)` so closed-position P&L sorting is in base currency |

---

## Backend — `r_trading_journal_backend/`

### Tech Stack

- **Runtime**: Node.js + TypeScript (ES2023, strict mode)
- **Framework**: NestJS 11
- **HTTP server**: Fastify (`@nestjs/platform-fastify`)
- **Database**: PostgreSQL via Prisma 5.22
- **Cache**: Redis via ioredis for current market data and FX rates
- **Market data**: independent refresh services write to Redis; `MarketDataService.getBatchPrices()` reads exclusively from Redis. CRYPTO positions store internal `cryptoAssetId` values; provider-specific crypto IDs live in `CryptoProviderMapping`. Read `MARKET_DATA.md` before changing provider routing, refresh jobs, symbol lookup, price TTLs, or FX-rate proxy behavior
- **Historical data**: time-series price / FX / split history backed by TimescaleDB hypertables, served by the `historical-data/` module and the `nav-sweep` calculator in `portfolio/`. Drives the equity-curve endpoint, true calendar-YTD return, opening-NAV anchoring, and date-FX flow conversion. Read `HISTORICAL_DATA_DESIGN.md` (approved design) before touching any of those
- **Scheduler**: `@nestjs/schedule` — `ScheduleModule.forRoot()` in AppModule. Background crons: market-data refresh, historical backfill, crypto/stock asset sync, and the **hourly recurring-entry generators** (`RecurringCashflowsService` / `RecurringFxConversionsService` — `@Cron('0 * * * *', UTC)`; watermark-based catch-up so a missed tick self-heals on the next run; see `DECISIONS.md` ADR-28)
- **Events**: `@nestjs/event-emitter` — `EventEmitterModule.forRoot()` in AppModule. Used for cross-module decoupling where a lower layer must not depend on a higher one (e.g. `historical-data` emits `historical.split.ingested`; `portfolio` consumes via `@OnEvent`). Event contracts live with the emitter; consumers import the contract, never the reverse
- **FX rates**: proxied through `GET /market/fx-rates?base={currency}`; provider details live in `MARKET_DATA.md`
- **Auth**: JWT (passport-jwt) + bcrypt password hashing. Google sign-in (`POST /auth/google`) verifies a Google Identity Services ID token via `google-auth-library` and runs find-or-create-or-auto-link against the `UserIdentity` table. Auto-link only when Google reports `email_verified=true`. `POST /auth/google/link` + `DELETE /auth/google/link` manage the binding from settings (the DELETE refuses to leave the user with no way to sign in). `POST /auth/login` returns 401 with body `code: 'USE_GOOGLE_LOGIN'` when the matched account has `password IS NULL` so the web client can prompt the user. `POST /auth/change-password` skips the current-password check when `password IS NULL` (Google-only user setting an initial password) but in that branch REQUIRES a fresh Google ID token in the body (`{ idToken }`) which the backend re-verifies against the user's linked Google identity — sensitive-action step-up in lieu of the missing currentPassword. Initial-set does NOT bump `passwordChangedAt` (the caller's Google-issued JWT must stay alive). `GET /auth/profile` returns `hasPassword` + `linkedProviders[]`
- **Validation**: class-validator + class-transformer with a global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`)
- **Docs**: Swagger/OpenAPI at `/api`
- **Config**: `@nestjs/config` (global ConfigModule)

### Architecture & Patterns

- **Modular**: one NestJS module per domain feature (`positions/`, `transactions/`, `cashflows/`, etc.). Cross-entity aggregation (NAV, total P&L, %NAV, sizeR, etc.) lives in `portfolio/` — its `calculators/` subfolder holds framework-free pure functions, `adapters/prisma-to-calc.ts` shapes Prisma rows into calculator types, `portfolio.service.ts` exposes `getOpenPositions`, `getClosedPositions`, `getPortfolioMetrics` (single-pass NAV: open positions enriched in one pass, then cash + market exposure → NAV → percentOfNav/sizeR). Future cross-entity reads (dashboard, historical P&L) will live in this module
- **Write hooks** (`src/portfolio/write-hooks/`): every mutation that affects cash or position state goes through a hook pair (apply / reverse) operating on a `Prisma.TransactionClient` so the caller composes them into one outer `$transaction`. Pattern is **reverse-then-apply** on update so any combination of currency / amount / type changes collapses into one consistent path. `Balance` updates use atomic Postgres `{ amount: { increment: delta } }` (no read-modify-write at the app layer, no `FOR UPDATE` lock needed). `Position` denormalized columns are recomputed by **replaying** the position's full transaction history via `pnl-calculator` (replay over delta — the calculator is path-dependent; ≤ a few hundred txns per position so the cost is negligible). Read queries always filter `deletedAt: null` explicitly. See `src/portfolio/write-hooks/{cash-effect.ts, balance-hooks.ts, position-hooks.ts, transaction-archive.ts}`
- **Read-path split**: the list + dashboard read endpoints are documented in full in **`API_CONTRACTS.md`** (query params, response DTOs, web-page composition) — read it before changing any list endpoint's filter/sort/pagination, its DTO, or the web page that consumes it. Load-bearing essentials only here:
  - `GET /positions/open` returns currently-open positions enriched with live data (price, `change` + `changePercent`, P&L, %NAV, R units, `lastTransactionDate`, `assetName`, `benchmark` + benchmark prices), **server-sorted by `lastTransactionDate` desc, nulls last**. `change`/`changePercent` are decimal-string **fractions** (e.g. `"0.0095"` = 0.95%), null-not-0, and crypto has no absolute `change`.
  - `GET /positions/closed`, `/transactions`, `/cashflows`, `/fx-conversions` share one contract: **filter / sort / paginate entirely server-side** via `sortBy=&sortDir=&page=&pageSize=&search=&...&dateFrom=&dateTo=`, where `dateFrom`/`dateTo` are the **half-open journal-tz instant range** `[dateFrom, dateTo)` (ADR-30). Closed positions also return the lifetime aggregates `avgEntryPrice`/`avgExitPrice`/`openedQuantity` (ADR-26); the client DERIVES Return % and Return (R) per row. `/fx-conversions` filters by `currency` (not type).
  - `GET /portfolio/nav` returns NAV / cashBalance / marketExposure / exposurePercent / totalPnl / XIRR / projectedAnnualReturn / ytdReturn / ytdPnl / pnlSinceInceptionReturn — all server-computed in base currency; the dashboard KPI cards are pure presentation (no client-side aggregation).
  - `GET /portfolio/nav/history?from=&to=` returns the daily equity curve `{ data: [{date,nav,pnl}], pending }` — single-pass `nav-sweep` (ADR-13a), Redis-cached on a base-currency + mutation + fact-version key (ADR-13b, ADR-32), gap-never-fabricate-0 (ADR-06), informational `pending` for in-flight backfills (ADR-11).
  - The legacy `GET /positions` aggregator is gone.
- **Decimal serialization**: `serializeDecimal(d, maxDp=20)` at `src/common/decimal.ts` converts a `Prisma.Decimal` to a JSON-safe string with at most 20 decimal places (HALF_UP rounding). Use this on the egress boundary for any computed Decimal field; raw model fields can use `.toString()` directly
- **Controller → Service → Prisma**: controllers delegate to services; services call PrismaService directly (no repository layer)
- **Multi-tenancy**: every service method takes `userId` as its first argument; data is isolated per user
- **DTOs**: separate Create, Update, and Response DTOs per entity. Decorated with `class-validator` and `@ApiProperty()` for Swagger
- **Auth guard**: `JwtAuthGuard` applied at controller level; user extracted from `req.user`. `JwtStrategy.validate` enforces session-invalidation via two per-user watermarks: `passwordChangedAt` (bumped by signup, `/auth/change-password`, `/auth/reset-password` — invalidates every session including the one that triggered the change) and `sessionsRevokedAt` (bumped by `/auth/sign-out-other-sessions` — the endpoint also returns a fresh JWT so the calling session stays alive). Tokens whose `iat` precedes the max of those two are rejected with 401 (1-second skew tolerance because JWT `iat` truncates to seconds)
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

`DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRATION`, `COOKIE_SECRET` (used by `@fastify/cookie` to sign cookies; unset → dev placeholder, MUST be set in prod), `PORT` (default 3001), `FINNHUB_API_KEY`, `COINGECKO_API_KEY` (optional), `ALPHA_VANTAGE_API_KEY` (optional; historical-FX fallback for non-ECB currencies — backfill degrades gracefully if unset; currently dormant because every `SUPPORTED_CURRENCIES` entry is ECB-published / Frankfurter-covered, reserved for future non-ECB additions), `CRYPTOCOMPARE_API_KEY` (optional; raises CryptoCompare crypto-history rate limits — Binance is the keyless fallback), `REDIS_URL`, `CORS_ORIGINS` (comma-separated allowed web origins; unset → local dev defaults `localhost:5173,localhost:3000`), `WEB_BASE_URL` (optional; used to build the password-reset link inside the email — unset means the email contains only the raw token), `RESEND_API_KEY` / `MAIL_FROM` / `MAIL_FROM_NAME` (transactional email via Resend SDK for password reset; unset `RESEND_API_KEY` → `MailService` logs messages instead of sending — flow still works end-to-end in dev. `MAIL_FROM` must be on a Resend-verified domain; unset falls back to the Resend sandbox sender which only delivers to your Resend account email. `MAIL_FROM_NAME` is the optional inbox display name, e.g. `R Trading Journal`. Reset emails are rendered in the recipient's `UserSettings.preferredLanguage` — `en` or `zh-TW`, default `en` — via `src/mail/templates/password-reset.template.ts`), `GOOGLE_CLIENT_ID` (Web-application OAuth Client ID from Google Cloud Console; required for `POST /auth/google*` endpoints — unset → those endpoints return 503. No client secret is needed because we verify ID tokens server-side instead of running the OAuth redirect flow), `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` (Cloudflare Turnstile keys for the onboarding CAPTCHA — site key also exposed to the web bundle as `VITE_TURNSTILE_SITE_KEY`; unset `TURNSTILE_SECRET` → backend accepts every token (dev parity), required in prod)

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

- **Router**: React Router (`react-router-dom`) in library mode. Routes: `/` (Dashboard), `/positions`, `/transactions`, `/cashflows`, `/fx-conversions`, `/settings`, `/login`. `AuthenticatedLayout` guards protected routes; each page wrapper in `App.tsx` is self-sufficient — fetches its own data via dedicated TanStack Query hooks (no shared portfolio context). Quick-add triggers use `?action=add` search params. Mobile uses a Sheet drawer with `NavLink` items
- **Component organisation**: feature components organised by domain in `src/components/` — complex features use subdirectories (e.g. `positions/PositionList.tsx` orchestrator + `AddPositionDialog.tsx`, `EditPositionDialog.tsx`, `PositionTable.tsx`, `PositionBulkActions.tsx`; `transactions/TransactionManager.tsx` orchestrator + `TransactionFormDialog.tsx`, `TransactionTable.tsx`, `TransactionBulkActions.tsx`); simpler features remain flat (e.g. `CashflowManager.tsx`); reusable primitives in `src/components/ui/`
- **Data fetching**: TanStack Query (`@tanstack/react-query`) with custom hooks in `src/hooks/`. Query key factory in `queryKeys.ts`. Mutations auto-invalidate related caches. DevTools enabled in development
- **State management**: server state via TanStack Query hooks (`useOpenPositions`, `useClosedPositions`, `usePortfolioMetrics`, `useTags`, `useUserSettings`, etc.); auth state in `useAuth`; navigation via React Router URL state; remaining UI state (mobile menu, import dialog, dashboard date/tag filter) lives in the route component or `AuthenticatedLayout`. Portfolio metrics, NAV, %NAV, sizeR, riskInR are all server-computed — no client-side aggregation pipeline exists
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

`VITE_API_BASE` (default `http://localhost:3001`), `VITE_GOOGLE_CLIENT_ID` (Google OAuth Web client ID; must match the backend's `GOOGLE_CLIENT_ID`. When unset the Google sign-in button on `LoginPage` and the "set initial password" branch of Settings → Password are hidden — email/password flows still work)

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
10. **Currency display rule**: entity-level amounts (position price, cost, P&L, transaction amounts, cashflow amounts) are always in **their own currency** — no conversion. Portfolio-level aggregations (NAV, total P&L, market exposure, % NAV, R units, exposure by tag, XIRR) convert all amounts to the **user's base currency** via FX rates before aggregation. The base currency and R percentage live on the user's `Portfolio` row (not `UserSettings`); `PortfolioService.getDefaultPortfolioId(userId)` resolves the active portfolio at the controller boundary (cached). FX is server-side: when FX rates are needed but unavailable the metrics endpoint returns 503 / `FX_RATES_UNAVAILABLE`, the layout shows a banner, and the dashboard renders `--` for affected metrics
11. **Scalability target**: design and review every architectural decision for **~100k total users / ~100 concurrent users**. The current testing user is the developer alone, but premature optimisation should still be avoided — favour designs that scale linearly to that target without rewrites, and explicitly defer designs needed only beyond it. Document the reasoning when a "good enough at 100 concurrent" choice is made over a more elaborate one.
12. **User timezone**: `UserSettings.timezone` (IANA, default `'UTC'`, canonicalised on write via `Intl.DateTimeFormat`) affects **only** (a) the recurring-cashflow / recurring-FX-conversion schedulers — `getNextOccurrence` uses `advanceInZone(..., userTz)` so monthly/weekly schedules preserve wall-clock across DST; (b) the `currentYear` value returned by `GET /portfolio/nav`; (c) frontend display / form-input rendering. **All historical NAV math (`nav-sweep`, `getNavOnDate`, YTD opening anchor, equity-curve buckets, date-FX flow classification) is universally UTC** — no per-user TZ awareness in those code paths. See `DECISIONS.md` ADR-20 (universal UTC math invariant + future-cutoff invariant) and ADR-21 (date-FX = UTC calendar date of the flow). TZ helpers live in `src/common/utils/timezone.ts` (`normalizeIanaTimezone`, `advanceInZone`, `rebaseInstantBetweenZones`, `frequencyToCalendarUnit`) and `src/common/utils/user-timezone.ts` (`getUserTimezone(tx, userId)` — call inside `$transaction` so the TZ read joins the same snapshot as template reads). `PATCH /user/settings` accepts optional `shiftRecurringSchedules: boolean` (default `false`); when true alongside a TZ change, every active recurring template's `startDate` / `endDate` / `lastGeneratedDate` is rebased so each fires at the same wall-clock in the new TZ.
13. **Soft-delete policy**: **user-initiated deletes are soft-delete only** — every API path that removes a user-owned entity (Position, Transaction, Cashflow, FXConversion, RecurringCashflow, RecurringFXConversion, Tag) sets `deletedAt = NOW()` instead of issuing `DELETE`. Cascading deletes triggered by user intent (e.g. deleting a Position archives its Transactions) follow the same rule and must be implemented in app code — Prisma's `onDelete: Cascade` does **not** fire on soft-delete. Every read query against a soft-deletable entity must filter `deletedAt: null`; this is explicit (no Prisma middleware magic) so the filter is greppable and AI-edits stay correct. Hard `DELETE` is reserved for: schema migrations, test fixtures, internal cleanup/admin scripts — i.e. anything not initiated by an authenticated user. Write hooks (Balance / denormalized columns) **must still run** on soft-delete: archiving a cashflow reverses its Balance impact, archiving a position reverses its cash impact and recomputes nothing.
14. **Never use `0` (or any sentinel) as a fallback for an unknown meaningful number** — `0` is a real, meaningful value (a flat price change, a zero balance), so it can never stand in for "unavailable". When a numeric value is genuinely missing (provider omitted it, no data yet), surface an explicit `null` / gap, or raise a loud error — never `?? 0`, never a fabricated `"0%"`. This is the egress-boundary corollary of the gap-never-fabricate policy (`DECISIONS.md` ADR-06); applies to every API field, calculator output, and DTO. Distinguish the two cases in tests: a genuine `0` must serialize as `"0"`, while unavailable must serialize as `null`.
15. **Do not model API responses on how the UI will display them.** Return raw domain values, not display-formatted strings — e.g. a change ratio crosses the wire as the decimal-string fraction `"0.0095"` (per the convention-9 decimal contract), NOT `9.5`, NOT `"9.5%"`. Percent signs, rounding, locale, and unit suffixes are presentation concerns the client owns. The API's job is to transmit the accurate value; the value's *type* on the wire still follows the decimal-string contract for any monetary/quantity/ratio field.

---

## On-Demand Project Notes

- `API_CONTRACTS.md` holds the full read-path contracts (query params, response DTOs, web-page composition) for `/positions/open`, `/positions/closed`, `/portfolio/nav`, `/portfolio/nav/history`, `/transactions`, `/cashflows`, `/fx-conversions`. Read it before changing any list endpoint's filter/sort/pagination, its DTO shape, or the web page that consumes it (`CLAUDE.md` Backend → Read-path split keeps only the load-bearing summary).
- `TODO.md` contains the future-work roadmap. Read it when the user asks about TODOs, roadmap items, or when planning work that may complete or change a listed item.
- `MARKET_DATA.md` contains provider routing, refresh intervals, cache TTLs, and FX-rate provider details. Read it before touching market data or FX-rate integration code.
- `HISTORICAL_DATA_DESIGN.md` + `HISTORICAL_DATA_PROGRESS.md` — approved technical design and multi-session commit-by-commit progress tracker for time-series price/FX history, splits, and the true calendar-YTD return. Read both before working on historical price data, the backfill worker, market-hours scheduling, splits, or `ytdReturn`. Keep the design doc and tracker updated in the same commit as the code. The Prisma↔TimescaleDB hypertable-index caveat lives in `DECISIONS.md` (ADR-16) — read it before editing any `*_history` Prisma model or changing the local-dev DB image.
- `DEPLOY.md` is the deployment guide: the app ships as a Docker Compose stack (`caddy` reverse proxy → `web` nginx + `api`, with containerized `postgres` + `redis`) onto a single DigitalOcean Droplet. Each submodule has its own `Dockerfile`; the parent holds `docker-compose.yml`, `Caddyfile`, and `.env.example` (real `.env` is git-ignored, lives only on the Droplet). The `api` image runs `prisma migrate deploy` on start. Read it before touching containerization, the compose stack, or deploy flow — it also covers the production-mode Swagger / liveness caveat and the `POSTGRES_PASSWORD` URL-safety rule. The build-determinism design (no `tsbuildinfo`, fixed `dist/main.js` path) lives in `DECISIONS.md` (ADR-17).
- `ONBOARDING_REVAMP_PROGRESS.md` — multi-session tracker for the unified onboarding flow (Turnstile + trusted-device + email OTP + per-account lockout, replacing the tab-based LoginPage). Read it before working on auth endpoints, the login/signup UI, the `TrustedDevice` / `EmailVerificationCode` models, or anything CAPTCHA-related. Phase table inside is the source of truth for what's shipped vs. pending.
- `DECISIONS.md` is the architecture-decision-record (ADR) index — short, indexed entries for every non-obvious, hard-to-reverse technical decision (windowed-return baseline, Method A XIRR, NAV-identity totalPnl, date-FX flows, preemptive FX backfill, gap-never-fabricate-0, decimal contract, soft-delete policy, single-instance backfill claim, sync warm-up, TimescaleDB choice, Yahoo chart API, event-emitter decoupling, decimal-string provider carry, hypertable index drift, build determinism, `UserIdentity` hard-delete exception, `USE_GOOGLE_LOGIN` enumeration trade-off, universal-UTC math invariant, date-FX UTC clarification, closed-position lifetime aggregates + server-side closed-tab filtering, asset display name resolved from `StockAsset`/`CryptoAsset` masters, recurring-entry hourly scheduler + watermark catch-up + future-only rollout, backfill forward daily-append re-claim of settled keys, closed-position date filter uses journal-tz instant bounds, browser-tz captured only as the sign-up journal-tz default). Read the relevant ADR before reversing or extending any of those decisions; add a new ADR (or supersede an existing one) when a decision is taken.

---

## Reminders

- **Update this `CLAUDE.md` or its referenced on-demand notes whenever project guidance changes — typically before committing.** `CLAUDE.md` should stay focused on context needed in most AI sessions. Examples of updates that must land in the same commit as the code change: new module / removed module, changed tech-stack item, new convention, new env var, finished TODO (remove the entry from `TODO.md`), new TODO (add it under the appropriate priority in `TODO.md`).
- Communicate in a non-native-English-speaker-friendly style: prefer clear, accurate wording over compact phrasing; avoid rare vocabulary, idioms, and overly dense sentences.
- All frontend changes should be applied to responsive mobile design as well.
- All copy/wording updates should be applied to all available languages (`en`, `zh-TW`).
- **Local DB is not auto-migrated.** Production runs `prisma migrate deploy` on api-container start (see `DEPLOY.md`), but local dev does not. After pulling backend changes that include a new migration — or whenever the user reports the web UI is stuck loading data right after a `git pull` — run `cd r_trading_journal_backend && npx prisma migrate deploy` before debugging further. Prisma `P2021` (table missing) and `P2022` (column missing) errors in the backend logs are the smoking gun.
