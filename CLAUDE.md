# R Trading Journal — Project Overview

## Business Context

R Trading Journal is a personal portfolio and trading journal application. It helps users track investment positions, transactions, cashflows, and FX conversions with portfolio analytics. Key domain concepts:

- **R units** — risk management metric based on a configurable percentage of NAV
- **NAV** — Net Asset Value of the portfolio
- **XIRR** — money-weighted, **annualised** rate of return from external cashflows + terminal NAV. Same definition as Excel / Google Sheets XIRR. Surfaced on `GET /portfolio/nav` as a percent
- **projectedAnnualReturn** — same XIRR but the terminal NAV is dated at the current year's 31 Dec instead of "now", so the metric reads as a realistic "on-track annual return" rather than an inflated short-horizon annualisation. Anchor resets each 1 Jan. Surfaced on `GET /portfolio/nav` as a percent
- **ytdReturn** — *true* calendar-YTD money-weighted return, **NON-annualised**. Method A (de-annualised XIRR), opening NAV anchored at the prior-year 31 Dec close; methodology in `DECISIONS.md` ADR-01 + ADR-02. **Gap → `null`** (a return rate is never a fabricated "0" — ADR-37), total loss → "−100". On `GET /portfolio/nav` as a percent
- **ytdReturnTwr / pnlSinceInceptionReturnTwr** — **time-weighted** (TWRR) twins of `ytdReturn` / `pnlSinceInceptionReturn`: non-annualised, geometrically-linked daily sub-period returns that neutralise external-flow size/timing. Always-on `GET /portfolio/nav` fields. **Lenient** on NAV price/FX gaps (chained across), **strict** on flow-FX (gap → `null`); zero-crossing → **reset anchor** (restarts the story at recovery, hides the prior wipe — owner's explicit choice); terminal total loss → "−100". Mechanics in `DECISIONS.md` ADR-37
- **Supplementary dashboard return metrics** (all on `GET /portfolio/nav`, base currency): **totalPnl** (P&L since inception, NAV-identity — ADR-03/04, gap → "0"), **ytdPnl** (gap → "0"), **pnlSinceInceptionReturn** (lifetime Method A money-weighted, **gap → `null`** — ADR-37), **exposurePercent** (`marketExposure ÷ NAV`). The four return **rates** (`ytdReturn`/`pnlSinceInceptionReturn` + the two TWRR twins) are `null` on a data gap; the P&L **value** fields (`ytdPnl`/`totalPnl`) still use "0" on a gap (out of ADR-37's scope). Dashboard KPI cards (redesigned): NAV ("last fetched {relative}" caption) · P&L since inception (own XIRR/TWRR micro-toggle + "since `inceptionDate`" caption) · P&L YTD (own independent XIRR/TWRR micro-toggle) · Exposure (money headline; % of NAV + cash in the sub-line) — composed from the `StatCard`/`DeltaPill`/`FitText` DS primitives (`src/components/ds/`); money values auto-shrink from 23px so JPY-scale balances never clip; method picks persist per card in localStorage; no tag filter. Between the KPI row and the tag card sits the **performance chart** (`src/components/dashboard/performance/`): a Recharts line chart of the portfolio's % return vs up to 3 whitelisted benchmarks, every series re-based to 0% at the window start (7D/1M/3M/6M/YTD/1Y/custom; `from` is the re-base anchor day, and YTD anchors at the prior-year 31 Dec close of the server's `currentYear` — the ADR-01 baseline, so the chart's YTD P&L reconciles with `ytdPnl`). The portfolio line is **daily-linked TWRR derived client-side** from `GET /portfolio/nav/history` (`1 + Δpnl/prevNav` chained — exact, flow-correct; tooltip P&L is `Δpnl`, never `ΔNAV`; today's point is the **live NAV** substituted client-side — the stored today row is settled-facts carry-forward, ADR-39); benchmark lines are price returns from `GET /market/benchmark-history` aligned by nearest-prior carry-forward (7-day pre-window baseline buffer). Range + benchmark picks persist in localStorage; benchmark display names/kinds are a hardcoded translatable frontend catalog. Methodology + endpoint decisions: `DECISIONS.md` ADR-39; composition details: `API_CONTRACTS.md`. Below the KPI row, the **Exposure by tag** card groups open positions' server-computed `marketValueInBase`/`percentOfNav` by tag **client-side** (pure summing — FX + NAV divisor stay server-side; overlapping rows: a multi-tag position counts once per tag; untagged omitted; full contract in `API_CONTRACTS.md`)
- **Cashflow P&L semantics** — `DEPOSIT` / `WITHDRAWAL` are external capital, **excluded from P&L**; `PROFIT` / `COST` are realised P&L, **included** (absorbed into NAV via the cash-effect write-hooks). See `DECISIONS.md` ADR-07. A per-day delta P&L (vs the cumulative `pnl` on `GET /portfolio/nav/history`) is deferred — see `TODO.md`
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
| UserSettings | Subscription tier (FREE/PREMIUM), preferred language, display name, journal timezone |
| Portfolio | Per-user portfolio (name, base currency, R percentage). Schema supports many-per-user; UI exposes one (the user's default) for now |
| Balance | Per-portfolio cash balance per currency (UNIQUE on `(portfolioId, currency)`); maintained by write hooks |
| Position | An investment position (ticker, asset type, dates, stop losses, tags, optional `benchmark`) — denormalized columns `currentQuantity`, `averageEntryPrice` (running cost of the CURRENT open lot, resets to 0 when flat), `realisedPnl`, `lastTransactionDate` kept up-to-date by write hooks. Plus three **lifetime** trade aggregates for the closed-position view — `lifetimeAvgEntryPrice` / `lifetimeAvgExitPrice` (split-adjusted, fees-excluded VWAPs of the opening / closing legs) and `openedQuantity` (signed total opened) — maintained by the same write-hook replay, nullable (null until the legs occur, never 0). Split-invariance + the VWAP basis: `DECISIONS.md` ADR-26 |
| StockAsset | Per-symbol stock instrument master (the "asset" a STOCK position points to via `canonicalSymbol`, ticker fallback) — mirrors `CryptoAsset`. Holds the human-readable `name` shown under the symbol (`null` = not-yet-fetched / backfill pending marker, never an empty string) + a reference copy of the listing's `exchangeId` (FK→`Exchange`) + `currency`. Distinct from `Exchange` (the venue: one Exchange → many StockAssets). `Position` keeps its OWN `currency` authoritative for the money pipeline. Name source (Yahoo), the create-time + background population split, and the reference-copy rationale: `DECISIONS.md` ADR-27 |
| Transaction | BUY / SELL / DIVIDEND / OTHERS linked to a position |
| Cashflow | DEPOSIT / WITHDRAWAL / COST / PROFIT with currency |
| RecurringCashflow | Template that auto-generates cashflows on schedule. An hourly cron materializes due occurrences (catch-up self-heals missed ticks); max 100 active templates per portfolio. See `DECISIONS.md` ADR-28 |
| FXConversion | Currency conversion record with transaction cost |
| RecurringFXConversion | Template that auto-generates FX conversions on schedule (same hourly-cron + 100-per-portfolio cap as RecurringCashflow). **No stored `toAmount`** — each occurrence's `toAmount` is computed from the latest rate at generation time (unavailable rate ⇒ defer the tick, never fabricate 0). See `DECISIONS.md` ADR-28 |
| CryptoAsset | Provider-agnostic crypto asset master row used by CRYPTO positions. **Identity = `symbol` (UNIQUE): exactly one row per symbol, the highest market-cap-rank coin for it** (see `DECISIONS.md` ADR-23). `id` is a neutral DB UUID — never a provider-derived value (ADR-24). `contractAddresses` is optional `network→address` metadata (population deferred), not identity |
| CryptoProviderMapping | Translation from internal `CryptoAsset.id` to provider-specific IDs (CoinGecko coin id, CryptoCompare symbol, Binance pair). **The ONLY place a third-party id is stored** — `providerAssetId`, unique on `(provider, providerAssetId)`. `id` is a neutral DB UUID (ADR-24) |
| Tag | User-scoped label with a colour |
| Notification | In-app notification behind the header bell (optional `title`, `body`, optional `url`, `isRead`, `createdAt`). Content is raw strings rendered in the user's `preferredLanguage` at creation time; no production create endpoint — internal producers call `NotificationsService.createForUser` (first real producer is import-completion, ADR-41); a dev-only `POST /notifications` self-create endpoint (404 in prod) backs the Developer Tools "fire a notification" widget. Read/mark contract in `API_CONTRACTS.md`; v1 semantics in `DECISIONS.md` ADR-40 |
| ImportSession | A data-import workflow (CSV now; AI later). Holds the staged canonical rows + per-symbol resolution outcomes the user previews, the chosen `timezone` + `positionMatching` (MERGE/CREATE_NEW), `status` (AWAITING_CONFIRMATION→COMMITTING→COMMITTED/FAILED, or DISCARDED), `errorCount`, `committedCount`. **Not user content**: no soft-delete — expired uncommitted sessions are hard-deleted by a daily cron (the documented internal-cleanup exception to convention 13); COMMITTED/FAILED kept for audit. Synchronous preview, **asynchronous exactly-once commit** through the normal write hooks. Mechanics in `DECISIONS.md` ADR-41 + `IMPORT_DESIGN.md`; contract in `API_CONTRACTS.md` |
| FxRate | Latest FX rates keyed by `(base, currency)`, written by `MarketDataService.syncFxRatesToDb` (fire-and-forget on Redis cache miss). Used by `getClosedPositions` to sort closed-position P&L in base currency |

---

## Backend — `r_trading_journal_backend/`

### Tech Stack

- **Runtime**: Node.js + TypeScript (ES2023, strict mode)
- **Framework**: NestJS 11
- **HTTP server**: Fastify (`@nestjs/platform-fastify`)
- **Database**: PostgreSQL via Prisma 5.22
- **Cache**: Redis via ioredis for current market data and FX rates
- **Market data**: independent refresh services write to Redis; `MarketDataService.getBatchPrices()` reads exclusively from Redis. CRYPTO positions store internal `cryptoAssetId` values; provider-specific crypto IDs live in `CryptoProviderMapping`. Read `MARKET_DATA.md` before changing provider routing, refresh jobs, symbol lookup, price TTLs, or FX-rate proxy behavior
- **Historical data**: time-series price / FX / split history backed by TimescaleDB hypertables, served by the `historical-data/` module and the `nav-sweep` calculator in `portfolio/`. Drives the equity-curve endpoint, true calendar-YTD return, opening-NAV anchoring, and date-FX flow conversion. Historical-NAV reads (`getNavHistory` / `getNavOnDate`, incl. the TWRR sweep) serve through the persistent date-scoped **`nav_snapshot` store** (hypertable + `computedThrough` watermark): present rows are lookups, only the missing suffix is recomputed under a per-portfolio advisory lock; invalidation is date-scoped eviction (`evictNavSnapshotsFrom`, wired into every NAV-affecting mutation `$transaction` + the backfill ingestion events via `NavFactEvictionListener`) — never a cache-version bump. Mechanics + accepted residuals: `DECISIONS.md` ADR-38. Read `HISTORICAL_DATA_DESIGN.md` (approved design) before touching any of those
- **Scheduler**: `@nestjs/schedule` — `ScheduleModule.forRoot()` in AppModule. Background crons: market-data refresh, historical backfill, crypto/stock asset sync, the **hourly recurring-entry generators** (`RecurringCashflowsService` / `RecurringFxConversionsService` — `@Cron('0 * * * *', UTC)`; watermark-based catch-up so a missed tick self-heals on the next run; see `DECISIONS.md` ADR-28), and the **daily import-session cleanup** (`ImportCleanupService` — hard-deletes expired uncommitted import sessions, ADR-41)
- **Events**: `@nestjs/event-emitter` — `EventEmitterModule.forRoot()` in AppModule. Used for cross-module decoupling where a lower layer must not depend on a higher one (e.g. `historical-data` emits `historical.split.ingested`; `portfolio` consumes via `@OnEvent`). Event contracts live with the emitter; consumers import the contract, never the reverse
- **FX rates**: proxied through `GET /market/fx-rates?base={currency}`; provider details live in `MARKET_DATA.md`
- **Auth**: JWT (passport-jwt) + bcrypt. Google sign-in (`POST /auth/google`) verifies a Google ID token via `google-auth-library` and runs find-or-create-or-link against `UserIdentity` (auto-link only when `email_verified=true`). Onboarding is an email-first, anti-enumeration flow (Turnstile CAPTCHA + trusted-device cookie + email OTP + per-account lockout). Security invariants live in `DECISIONS.md`: **ADR-33** (federated-auth — `email_verified` auto-link, change-password step-up, `passwordChangedAt` exception, unlink orphan-guard) + **ADR-34** (onboarding — constant-time anti-enumeration, trusted-device + validation rule, OTP token-class defence, lockout, logout-doesn't-untrust, Google-skips-device-gate trade-off); also ADR-18 (unlink hard-delete) + ADR-19 (`USE_GOOGLE_LOGIN` leak). Read those before touching any auth endpoint, the onboarding UI, or the `TrustedDevice` / `EmailVerificationCode` models
- **Validation**: class-validator + class-transformer with a global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`)
- **Docs**: Swagger/OpenAPI at `/api`
- **Config**: `@nestjs/config` (global ConfigModule)

### Architecture & Patterns

- **Modular**: one NestJS module per domain feature (`positions/`, `transactions/`, `cashflows/`, etc.). Cross-entity aggregation (NAV, total P&L, %NAV, sizeR, etc.) lives in `portfolio/` — its `calculators/` subfolder holds framework-free pure functions, `adapters/prisma-to-calc.ts` shapes Prisma rows into calculator types, `portfolio.service.ts` exposes `getOpenPositions`, `getClosedPositions`, `getPortfolioMetrics` (single-pass NAV: open positions enriched in one pass, then cash + market exposure → NAV → percentOfNav/sizeR). Future cross-entity reads (dashboard, historical P&L) will live in this module
- **Write hooks** (`src/portfolio/write-hooks/`): every mutation that affects cash or position state goes through a hook pair (apply / reverse) operating on a `Prisma.TransactionClient` so the caller composes them into one outer `$transaction`. Pattern is **reverse-then-apply** on update so any combination of currency / amount / type changes collapses into one consistent path. `Balance` updates use atomic Postgres `{ amount: { increment: delta } }` (no read-modify-write at the app layer, no `FOR UPDATE` lock needed). `Position` denormalized columns are recomputed by **replaying** the position's full transaction history via `pnl-calculator` (replay over delta — the calculator is path-dependent; ≤ a few hundred txns per position so the cost is negligible). Read queries always filter `deletedAt: null` explicitly. See `src/portfolio/write-hooks/{cash-effect.ts, balance-hooks.ts, position-hooks.ts, transaction-archive.ts}`
- **Read-path split**: the list + dashboard read endpoints (`/positions/open` · `/positions/closed` · `/portfolio/nav` · `/portfolio/nav/history` · `/transactions` · `/cashflows` · `/fx-conversions` · `/notifications` · `/import/*`) — query params, response DTOs, web-page composition all in **`API_CONTRACTS.md`** (read it before changing any list endpoint's filter/sort/pagination, its DTO, or the page that consumes it). Invariants worth knowing without opening it: the list endpoints filter/sort/paginate **server-side** (half-open journal-tz date range, ADR-30); `/positions/open` is live-enriched and server-sorted by `lastTransactionDate`; `change`/`changePercent` cross the wire as decimal-string **fractions** (null-not-0); `/portfolio/nav` fields are server-computed in base currency. The legacy `GET /positions` aggregator is gone.
- **Decimal serialization**: `serializeDecimal(d, maxDp=20)` at `src/common/decimal.ts` converts a `Prisma.Decimal` to a JSON-safe string with at most 20 decimal places (HALF_UP rounding). Use this on the egress boundary for any computed Decimal field; raw model fields can use `.toString()` directly
- **Controller → Service → Prisma**: controllers delegate to services; services call PrismaService directly (no repository layer)
- **Multi-tenancy**: every service method takes `userId` as its first argument; data is isolated per user
- **DTOs**: separate Create, Update, and Response DTOs per entity. Decorated with `class-validator` and `@ApiProperty()` for Swagger
- **Auth guard**: `JwtAuthGuard` at controller level; `req.user` from the JWT. Session invalidation via two per-user watermarks — `passwordChangedAt` (signup / change-password / reset; kills all sessions) and `sessionsRevokedAt` (`/auth/sign-out-other-sessions`, which returns a fresh JWT so the caller survives). Tokens with `iat` before max(those two) → 401 (1s skew tolerance)
- **Error handling**: NestJS built-in exceptions (`NotFoundException`, `UnauthorizedException`, `ConflictException`). Unauthorised access returns 404 (security through obscurity)
- **Pagination**: query params `page` (default 1) and `pageSize` (default 50). Response shape: `{ data: T[], pagination: { page, pageSize, totalItems, totalPages } }`
- **Bulk deletes**: `POST /{resource}/bulk-delete` with body `{ ids: string[] }`
- **Lint/format gates (CI)**: backend CI runs ESLint (`recommendedTypeChecked`, `--max-warnings 0`) + Prettier before typecheck/build/test; run `npm run lint` + `npm run format` locally first. Established conventions (no `any` / Prisma generated types, `import type` for `AuthenticatedRequest`, JSON-boundary casts, `??` not `||`, typed Jest mocks) → `.agent/rules/conventions.md`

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

- **Router**: React Router (`react-router-dom`) in library mode. Routes: `/` (Dashboard), `/positions`, `/transactions`, `/cashflows`, `/fx-conversions`, `/import` (CSV import wizard — `src/components/import/`, desktop-only), `/settings`, `/login`. `AuthenticatedLayout` guards protected routes; each page wrapper in `App.tsx` is self-sufficient — fetches its own data via dedicated TanStack Query hooks (no shared portfolio context). Quick-add triggers use `?action=add` search params (`?action=import` navigates to `/import`). Mobile uses a Sheet drawer with `NavLink` items
- **Component organisation**: feature components organised by domain in `src/components/` — complex features use subdirectories (e.g. `positions/PositionList.tsx` orchestrator + `AddPositionDialog.tsx`, `EditPositionDialog.tsx`, `PositionTable.tsx`, `PositionBulkActions.tsx`; `transactions/TransactionManager.tsx` orchestrator + `TransactionFormDialog.tsx`, `TransactionTable.tsx`, `TransactionBulkActions.tsx`); simpler features remain flat (e.g. `CashflowManager.tsx`); reusable primitives in `src/components/ui/`
- **Data fetching**: TanStack Query (`@tanstack/react-query`) with custom hooks in `src/hooks/`. Query key factory in `queryKeys.ts`. Mutations auto-invalidate related caches. DevTools enabled in development
- **State management**: server state via TanStack Query hooks (`useOpenPositions`, `useClosedPositions`, `usePortfolioMetrics`, `useTags`, `useUserSettings`, etc.); auth state in `useAuth`; navigation via React Router URL state; remaining UI state (mobile menu, import dialog, dashboard date/tag filter) lives in the route component or `AuthenticatedLayout`. Portfolio metrics, NAV, %NAV, sizeR, riskInR are all server-computed — no client-side aggregation pipeline exists
- **API layer**: `src/utils/api/` directory — `client.ts` has the centralised `apiClient` wrapper, `ApiError` class, auth interceptor, and `onUnauthorized` hook. Domain files (`transactions.ts`, `positions.ts`, `cashflows.ts`, etc.) each contain per-resource functions. `index.ts` barrel re-exports everything so consumers import from `utils/api`. JWT token stored in `localStorage` and a module-level variable
- **Types**: single `src/types/index.ts` file with all shared interfaces
- **Dialog system**: custom `DialogProvider` context with `useDialog()` hook providing `alert()`, `confirm()`, `success()`, `error()` — promise-based
- **Loading states**: skeleton shimmer components in `LoadingShimmers.tsx`
- **Responsive**: mobile-first Tailwind breakpoints; mobile navigation via Sheet component
- **Path alias**: `@/*` maps to `./src/*` (configured but currently unused)
- **Lint/format gates (CI)**: web CI runs ESLint (flat config: `typescript-eslint` recommended + `react-hooks` v7 + `react-refresh` + `eslint-config-prettier`) + Prettier before typecheck/build/test; run `npm run lint` + `npm run format` locally first. Established conventions (no `any` / `Record<string, unknown>`, `_`-prefix unused, 3 React-19 hook rules downgraded to warn, `recommendedTypeChecked` intentionally off) → `.agent/rules/conventions.md`

### Key Environment Variables

`VITE_API_BASE` (default `http://localhost:3001`), `VITE_GOOGLE_CLIENT_ID` (Google OAuth Web client ID; must match the backend's `GOOGLE_CLIENT_ID`. When unset the Google sign-in button on `LoginPage` and the "set initial password" branch of Settings → Password are hidden — email/password flows still work)

---

## Cross-Cutting Conventions

One-line index; full detail + rationale + examples for #9, #10, #12, #13, #14, #15 live in **`.agent/rules/conventions.md`** (read it before relying on any of those).

1. **Language**: TypeScript, strict mode, both projects
2. **Formatting**: ESLint + Prettier, both projects
3. **Naming**: camelCase vars/functions; PascalCase types/classes/components; kebab-case NestJS module folders
4. **API contract**: REST + JSON bodies; dates are ISO 8601 strings on the wire, `Date` in the backend DB layer
5. **Auth flow**: `POST /auth/login` → JWT in localStorage → `Authorization: Bearer <token>` on every request
6. **i18n**: every user-facing frontend string via `t('key')`; keys namespaced by feature (`dashboard.*`, `positions.*`)
7. **CORS**: backend allows `localhost:5173` + `localhost:3000`
8. **Port defaults**: backend 3001, frontend 3000
9. **Decimal contract**: arbitrary-precision decimals end-to-end (**no floats**); wire = JSON string; `<DecimalInput>` for money/quantities, never `<Input type="number">`. → rules
10. **Currency display**: entity amounts stay in their own currency; portfolio aggregations convert to base currency via server-side FX (503 `FX_RATES_UNAVAILABLE` when unavailable). → rules
11. **Scalability target**: design for **~100k total / ~100 concurrent users**; avoid premature optimisation, defer beyond-target designs and document the trade-off
12. **User timezone**: `UserSettings.timezone` affects ONLY schedulers + `currentYear` + frontend display; **all historical NAV math is universally UTC**. → rules + ADR-20/21
13. **Soft-delete policy**: user-initiated deletes set `deletedAt`, never hard `DELETE`; every read filters `deletedAt: null`; cascades + write hooks still run. → rules + ADR-09
14. **Never fabricate `0`** (or any sentinel) for an unknown number — surface `null` / a gap / a loud error, never `?? 0`. → rules + ADR-06
15. **Don't model API responses on display** — raw domain values, not display strings (a ratio is `"0.0095"`, not `9.5` / `"9.5%"`). → rules

---

## On-Demand Project Notes

- `API_CONTRACTS.md` holds the full read-path contracts (query params, response DTOs, web-page composition) for `/positions/open`, `/positions/closed`, `/portfolio/nav`, `/portfolio/nav/history`, `/market/benchmark-history`, `/transactions`, `/cashflows`, `/fx-conversions`, `/notifications`, `/import/*`. Read it before changing any list endpoint's filter/sort/pagination, its DTO shape, or the web page that consumes it (`CLAUDE.md` Backend → Read-path split keeps only the load-bearing summary).
- `IMPORT_DESIGN.md` is the end-to-end design for the data-import feature (CSV + AI routes, backend + frontend). Read it before touching anything under `src/import/` (backend) or `src/components/import/` (web wizard), the `ImportSession` model, or the import UI. Decisions in `DECISIONS.md` ADR-41; the backend CSV route + the **web CSV import UI (W1) are done** (`IMPORT_DESIGN.md` §11); remaining phases (AI route A1/A2, stale-`COMMITTING` boot sweep) in `TODO.md` P1.5.
- `TODO.md` contains the future-work roadmap. Read it when the user asks about TODOs, roadmap items, or when planning work that may complete or change a listed item.
- `MARKET_DATA.md` contains provider routing, refresh intervals, cache TTLs, and FX-rate provider details. Read it before touching market data or FX-rate integration code.
- `HISTORICAL_DATA_DESIGN.md` + `HISTORICAL_DATA_PROGRESS.md` — approved technical design and multi-session commit-by-commit progress tracker for time-series price/FX history, splits, and the true calendar-YTD return. Read both before working on historical price data, the backfill worker, market-hours scheduling, splits, or `ytdReturn`. Keep the design doc and tracker updated in the same commit as the code. The Prisma↔TimescaleDB hypertable-index caveat lives in `DECISIONS.md` (ADR-16) — read it before editing any `*_history` Prisma model or changing the local-dev DB image.
- `DEPLOY.md` is the deployment guide: the app ships as a Docker Compose stack (`caddy` reverse proxy → `web` nginx + `api`, with containerized `postgres` + `redis`) onto a single DigitalOcean Droplet. Each submodule has its own `Dockerfile`; the parent holds `docker-compose.yml`, `Caddyfile`, and `.env.example` (real `.env` is git-ignored, lives only on the Droplet). The `api` image runs `prisma migrate deploy` on start. Read it before touching containerization, the compose stack, or deploy flow — it also covers the production-mode Swagger / liveness caveat and the `POSTGRES_PASSWORD` URL-safety rule. The build-determinism design (no `tsbuildinfo`, fixed `dist/main.js` path) lives in `DECISIONS.md` (ADR-17).
- `DECISIONS.md` is the architecture-decision-record (ADR) index — short, indexed entries for every non-obvious, hard-to-reverse technical decision (windowed-return baseline, Method A XIRR, NAV-identity totalPnl, date-FX flows, preemptive FX backfill, gap-never-fabricate-0, decimal contract, soft-delete policy, single-instance backfill claim, sync warm-up, TimescaleDB choice, Yahoo chart API, event-emitter decoupling, decimal-string provider carry, hypertable index drift, build determinism, `UserIdentity` hard-delete exception, `USE_GOOGLE_LOGIN` enumeration trade-off, universal-UTC math invariant, date-FX UTC clarification, closed-position lifetime aggregates + server-side closed-tab filtering, asset display name resolved from `StockAsset`/`CryptoAsset` masters, recurring-entry hourly scheduler + watermark catch-up + future-only rollout, backfill forward daily-append re-claim of settled keys, closed-position date filter uses journal-tz instant bounds, browser-tz captured only as the sign-up journal-tz default, historical-NAV cache keys include the portfolio base currency, federated-auth (Google) security invariants, onboarding anti-enumeration + trusted-device + lockout security model, `includeFXInPerformance` toggle removal — FX always included by NAV-identity, off-hours live-price reconciliation to the settled close via the `historical.close.ingested` event, time-weighted return (TWRR) added alongside money-weighted — daily-linked, lenient-NAV-gap / strict-flow, reset-on-zero-crossing, all four return rates null-on-gap, persistent date-scoped `nav_snapshot` store replacing the Redis version-keyed nav cache — eviction-on-earliest-affected-day, per-portfolio advisory lock, supersedes ADR-13b, performance-chart methodology — daily-linked TWRR derived client-side from nav-history `Δpnl/prevNav`, plus the `/market/benchmark-history` read endpoint replacing the legacy live-Finnhub benchmark route, notification-center v1 — raw-string content rendered at creation time, mark-all-read-on-open, page-load-only freshness, no producers yet). Read the relevant ADR before reversing or extending any of those decisions; add a new ADR (or supersede an existing one) when a decision is taken.

---

## Reminders

- **Update this `CLAUDE.md` or its referenced on-demand notes whenever project guidance changes — typically before committing.** `CLAUDE.md` should stay focused on context needed in most AI sessions. Examples of updates that must land in the same commit as the code change: new module / removed module, changed tech-stack item, new convention, new env var, finished TODO (remove the entry from `TODO.md`), new TODO (add it under the appropriate priority in `TODO.md`).
- Communicate in a non-native-English-speaker-friendly style: prefer clear, accurate wording over compact phrasing; avoid rare vocabulary, idioms, and overly dense sentences.
- All frontend changes should be applied to responsive mobile design as well.
- All copy/wording updates should be applied to all available languages (`en`, `zh-TW`).
- **Local DB is not auto-migrated.** Production runs `prisma migrate deploy` on api-container start (see `DEPLOY.md`), but local dev does not. After pulling backend changes that include a new migration — or whenever the user reports the web UI is stuck loading data right after a `git pull` — run `cd r_trading_journal_backend && npx prisma migrate deploy` before debugging further. Prisma `P2021` (table missing) and `P2022` (column missing) errors in the backend logs are the smoking gun.
