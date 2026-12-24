# API Read-Path Contracts

Detailed query-param / response / web-composition contracts for the list and
dashboard read endpoints. This is **on-demand reference** — `AGENTS.md` keeps only
a short summary + a pointer here. Read this file before changing any list endpoint's
filtering / sorting / pagination, its DTO shape, or the web page that consumes it.

Cross-cutting context lives in the root `AGENTS.md` (conventions 9 decimal contract,
10 currency display, 14 no-fabricated-0, 15 don't-model-API-on-display) and in
`DECISIONS.md` (ADRs referenced inline below).

## Personal API Tokens (`src/api-tokens/`)

Programmatic callers (such as `packages/mcp` or scripts) authenticate with `Authorization: Bearer rtj_<64 hex>` on explicitly opted-in routes (`JwtOrApiTokenGuard` + handler-level `@AllowApiToken(scope)`).

- **Scopes** (`src/api-tokens/api-token-scopes.ts`):
  - `portfolio:read` — `GET /portfolio/nav`, `GET /portfolio/nav/history`, `GET /user/settings`, and list/read routes on positions, transactions, cashflows, FX conversions, tags, and recurring templates.
  - `export:read` — `GET /export/transactions`, `GET /export/performance`.
  - `market:read` — `GET /market/stock-search`, `GET /market/coins`, `GET /market/ticker/stock/:ticker`, `GET /market/ticker/crypto/:ticker`, `GET /market/fx-rates`, `GET /market/benchmark-history`.
  - `journal:write` — create, update, and single soft-delete on positions (incl. `PATCH /positions/:id/manual-price`), transactions, cashflows, FX conversions, tags, recurring cashflows (+ `regenerate`), and recurring FX conversions (+ `regenerate`).
  - `broker:sync` — `POST /broker-sync/ibkr/sync`, `POST /broker-sync/futu/sync`, `GET /broker-sync/runs`, `GET /broker-sync/pending`, `PATCH /broker-sync/pending/:id`, `POST /broker-sync/pending/approve`, `POST /broker-sync/pending/dismiss`, and `POST /broker-sync/pending/:id/restore`.
- **Blocked (JWT-only, fail closed)**: `auth/*`, `admin/*`, `PUT /user/settings`, `llm/*`, `import/*`, `support/*`, `roadmap/*`, `notifications/*`, `broker-sync/connections/*`, `GET /market/exchange/:ticker`, all `POST /*/bulk-delete`, and `POST /positions/debug/nuke-all`. Guarded by an exhaustive AppModule reflection test (`api-token-security-boundary.spec.ts`).
- **Rate limits**: per-IP pre-DB ceiling (240/min), per-IP invalid-token cap (30/min, blocks further DB lookups during the window), and per-token cap (120/min) applied before 403 scope checks, with `Retry-After` on 429. Route-level `UserThrottlerGuard` budgets (export 20/min, on-demand quotes 15/min) still apply on top.
- **CLI** (compiled into `dist/api-tokens/cli.js` for the production container): `create`, `list`, `revoke` (by `--id` or `--prefix` only).

## Shared list-endpoint contract

The redesigned list endpoints (`/positions/closed`, `/transactions`, `/cashflows`,
`/fx-conversions`) share one shape: **filter / sort / paginate entirely server-side**,
query params `sortBy=&sortDir=&page=&pageSize=&search=&...&dateFrom=&dateTo=`.

- **Date range** — `dateFrom` / `dateTo` are UTC **instants** the web client computes
  from the user's **journal timezone**, applied as a **half-open** range
  `[dateFrom, dateTo)`: `dateTo` is the start of the day AFTER the chosen end day, in
  the journal tz, so the filter matches the journal-tz dates the list displays. The
  server compares instants directly — no UTC-calendar-day re-derivation. This is the
  ADR-30 invariant and **all four endpoints apply it**. The implementation differs:
  `/transactions`, `/cashflows`, `/fx-conversions` adopt the shared `buildDateRangeFilter`
  helper (`src/common/date-range-filter.ts`; field-agnostic — the caller attaches it to
  whatever date column), while **`/positions/closed` builds its filter inline** and
  deliberately opts out (it filters a nullable column and its `realisedPnl` sort needs the
  raw `Date` bounds for hand-written SQL — see the worked example in
  `.agent/rules/technical-best-practises.md`). See `DECISIONS.md` ADR-30.
- **Pagination** — `{ data: T[], pagination: { page, pageSize, totalItems, totalPages } }`,
  `page` default 1, `pageSize` default 50.
- **Wire types** — all monetary/quantity/ratio fields are decimal **strings**, null-not-0
  (conventions 9 + 14).

## `GET /positions/open`

Returns currently-open positions enriched with live data (price, `change` +
`changePercent`, P&L, %NAV, R units, `lastTransactionDate`, `assetName`, `benchmark` +
benchmark prices), **server-sorted by `lastTransactionDate` desc, nulls last**
(deterministic id tiebreak). `change` / `changePercent` are decimal-string (the percent
is a **fraction**, e.g. `"0.0095"` = 0.95%), null-not-0, and crypto has no absolute
`change`. The open tab matches the asset name **client-side** (contrast the closed tab,
which resolves it server-side).

**Missing live price = structural nulls, never a fabricated 0 (ADR-61).** When a
position has no current price (live Redis miss that outlived the server's short poll
window, or a CUSTOM row with no observation), that row's `marketValue` /
`marketValueInBase` / `totalPnl` / `unrealisedPnl` are **`null`** (`string | null` on
the wire — mark-to-market is unknowable; `realisedPnl` stays a real value), and the
NAV-derived fields `percentOfNav` / `riskInR` / `positionSizeInR` are **`null` on
EVERY row** (the NAV denominator is unknowable, so a partial-NAV figure is never
served on any row). This endpoint deliberately does NOT 503 in that state — it is the
remedy surface where the user closes the dead ticker or sets a CUSTOM manual price —
while `GET /portfolio/nav` fails loud (see below). The web renders each null as an
unmasked `--` (a gap is never disguised), sorts nulls last, and gaps out any client
aggregate that would include a null addend (snapshot P&L sums, tag exposure,
combined target tracker).

**CUSTOM positions (ADR-51).** Every position-response shape (base DTO) carries
`customName` (free-text display name, null for STOCK/CRYPTO — `assetName` resolves from
it, never from an asset master), `manualPrice` (decimal-string, null when never set) and
`manualPriceUpdatedAt` (ISO, server-set). For CUSTOM rows `currentPrice` is the
**latest-day real observation**: the manual price, unless a BUY/SELL trade is dated on a
later UTC day (manual wins a same-day tie); the last trade price when no manual price was
ever set; null only when the position has neither. Note `manualPrice` is ALSO
**auto-written by trade writes** (ADR-51 amendment): creating/editing a BUY/SELL that is
the position's latest observation syncs it (backdated inserts skipped; deletes never
un-sync), so in practice `currentPrice === manualPrice`. `change`/`changePercent` are
**always null** (no daily-close concept), and no market-data lookup happens. All three
new fields are null for STOCK/CRYPTO.

## `PATCH /positions/:id/manual-price`

Body `{ price: string }` (plain decimal string, ≥ 0 — a genuine `"0"` is a real value for
a worthless asset). CUSTOM positions only. In ONE transaction: sets `manualPrice`, stamps
`manualPriceUpdatedAt = now()` (server-set — no user "as of" date by design, ADR-51), and
runs the NAV-snapshot eviction for the reshaped historical segment (from the last BUY/SELL
strictly before the previous manual anchor's UTC day — ADR-51 has the reasoning). Returns
the updated `PositionResponseDto`.
Errors: 404 (missing / not owned / soft-deleted), 400 `MANUAL_PRICE_NOT_ALLOWED`
(owned but not CUSTOM), 400 `INVALID_MANUAL_PRICE` (negative).

`targetNavPercent` is the user's optional **target allocation** as a percent of NAV
(decimal-string `"12.34"` = 12.34%, `0.01`–`100`, ≤2 dp; `null` when unset) — a raw
stored reference value, NOT computed and NOT the live `percentOfNav`. It is present on
every position-response shape (base DTO), but the web renders + sorts it only on the
open tab (below the live `% NAV`; the `% NAV` header cycles `%NAV ↔ targetNavPercent`,
nulls last). No backend calc reads it.

**Total-return benchmark comparison (ADR-47).** The open-tab "Performance" column shows
the position's own return, the Δ vs benchmark, and the benchmark's own return — all
**total returns** (price + dividends) so the Δ is apples-to-apples. The wire fields are
raw values; the client composes the percentages (convention 15):
- `benchmarkPriceAtEntry` is the entry close adjusted onto the window-end **total-return**
  basis (split-adjusted AND lowered by the window's dividend-reinvestment factor) so
  `(benchmarkPriceAtWindowEnd − benchmarkPriceAtEntry)/benchmarkPriceAtEntry` is a total
  return. A synthetic adjusted basis, not a raw quoted price; null-not-0.
- `lifetimeCostBasis` (decimal-string, **null** until opening-leg aggregates exist) =
  `lifetimeAvgEntryPrice × |openedQuantity|`. The client's position return is the
  **lifetime** `totalPnl ÷ lifetimeCostBasis` (`--` when either is null or the basis
  is ≤ 0). `totalPnl` already contains journaled income (DIVIDEND + OTHERS inside
  `realisedPnl`), so there is no separate income field.
- The open tab shows **two costs**, both client-side: the **average cost**
  (raw `avgEntry`, primary) and the **diluted cost** `(quantity × avgEntry − realisedPnl) ÷
  quantity` (secondary, the break-even price). The diluted cost shows **only when it prints
  differently** from the average cost (`showsDilutedCost`, web
  `components/positions/positionCostDisplay.ts`); otherwise only the average cost shows, with
  no hint. When both show — table: one "Cost" cell, stacked, hover hint; card: two meta items;
  detail dialog: two cards with info hints. The dialog's "Total invested" card shows
  `lifetimeCostBasis`.

## `GET /positions/closed?sortBy=&sortDir=&page=&pageSize=&search=&filter=&dateFrom=&dateTo=&tagIds=`

A lean indexed-Postgres query (no calc layer, no Redis) that filters/sorts/paginates
**server-side**:

- `sortBy` ∈ `entryDate | lastTransactionDate | realisedPnl` — the `realisedPnl` sort
  joins `FxRate` for base-currency ranking.
- `filter` ∈ `all | wins | losses` (`realisedPnl` >0 / <0).
- `dateFrom` / `dateTo` — the shared half-open journal-tz range on `lastTransactionDate`
  (ADR-30).
- `tagIds` — comma-separated tag ids, or the param repeated (UUIDs, max 50, duplicates removed). **AND**: a
  position is kept only when it carries EVERY listed tag — the same rule as the open tab's
  client-side tag chips (`Position.tags @> ids`).
- `search` covers ticker / assetType / remarks **and the asset name** (resolves
  `StockAsset` / `CryptoAsset` name ILIKE matches → folds the matching symbols/ids into
  the query, plus a direct `customName` ILIKE for CUSTOM positions; follow-up)
  **and the tag name** (the portfolio owner's live tags whose name ILIKE-matches → any
  position carrying one of them, like the open tab's search).

Returns the per-position **lifetime aggregates** `avgEntryPrice` / `avgExitPrice` /
`openedQuantity` (decimal-string, null-not-0) plus `assetName` (resolved server-side from
the asset master — `StockAsset` / `CryptoAsset`, never stored on `Position`; for CUSTOM
it is the row's own `customName`; null when unknown). The closed query does **NOT** compute benchmark prices (the redesigned view
dropped that column). Why the closed tab is server-side and what the Return % does not do: see the header of `applySplitToPnl` in `pnl-calculator.ts`.

**Web closed tab** sends all of these as query params (search debounced; the date-range
PICKER preset is resolved client-side to journal-tz `dateFrom`/`dateTo` instants; the tag
chips (`PositionsTagFilter`, shared with the open tab) offer ALL the user's tags — the tab
holds only one server page, so it cannot know which tags appear on closed positions; **Days +
Return % are NOT sortable** — client-derived) and renders one server page. The client only
DERIVES, per row (gap-safe, sign-correct for long & short):

- **Return %** = `realisedPnl ÷ (avgEntryPrice × |openedQuantity|)`
- **Return (R)** = `realisedPnl(→base) ÷ (NAV × R%/100)`

## `GET /portfolio/nav`

Returns NAV / `cashBalance` / `marketExposure` / `exposurePercent` / `totalPnl` / `XIRR` /
`projectedAnnualReturn` / `ytdReturn` / `ytdReturnTwr` / `ytdPnl` /
`pnlSinceInceptionReturn` / `pnlSinceInceptionReturnTwr` / `dayPnl` /
`dayPnlReturn` / `inceptionDate` — all
server-computed in **base currency**. The dashboard KPI cards are pure presentation of
these (no client-side aggregation). Metric definitions live in the field descriptions of
`portfolio-nav.dto.ts`; methodology in `HISTORICAL_DATA_DESIGN.md` §6.4 (baseline rule, Method A) and the
headers of `nav-sweep.ts` and `twrr-calculator.ts` (TWRR, null-on-gap return-rate contract).

`inceptionDate` is the portfolio's first-activity day (earliest transaction / cashflow /
FX-conversion event) as an ISO calendar date string `YYYY-MM-DD` (UTC) — `string | null`,
`null` when the portfolio has no activity yet (never a fabricated date). The dashboard's
"since {date}" caption next to the since-inception return is its only consumer.
Intentionally the *first-activity* day, not the return's own anchor: the money-weighted
XIRR measures from the earliest external DEPOSIT/WITHDRAWAL and TWRR from the first
NAV>0 day, so no single date can match both — the method-neutral "portfolio began here"
date is used (not a bug).

**Nullable fields.** Six figures cross the wire as `string | null` and MUST be
null-guarded by clients (render `--`); every other numeric field is a non-null decimal
string. The four return **rates** — `ytdReturn`, `pnlSinceInceptionReturn`
(money-weighted) and `ytdReturnTwr`, `pnlSinceInceptionReturnTwr` (time-weighted) — are
**`null`** (never a fabricated "0") on a §6.3 data gap / no measurable basis; a genuine
flat result is still `"0"`. The `*Twr` pair is the time-weighted twin of the unsuffixed
money-weighted pair (same windows, base currency). The **day P&L pair** `dayPnl` /
`dayPnlReturn` is nullable for the same reason — and note it deliberately does
NOT copy the legacy "0"-on-a-gap behaviour that the older P&L **value** fields `ytdPnl` /
`totalPnl` still have.

`dayPnl` is the P&L since the **previous UTC day's close**: live NAV − that day's closing
NAV − the net DEPOSIT/WITHDRAWAL dated that day or later (subtracting the flows is what
keeps a deposit from reading as profit; PROFIT/COST and FX conversions are already absorbed
through NAV). Two deliberate rules: the flow cut is `>= today 00:00 UTC`, not `== today`,
because the cash write hooks credit `Balance` at write time — so a future-dated deposit is
already inside the live NAV while the prior-day snapshot excludes it; and those flows are
valued at the **live** FX rate (the rates the live NAV itself was marked with), NOT at
own-date historical FX like every other flow term on this endpoint — anything else leaves
`amount × rate-difference` behind as fabricated one-day P&L. `dayPnlReturn` is that value
as a **percent** of the prior close — deliberately a percent like its siblings on this
response, not a fraction. Both are `null` when the portfolio has no activity or when the
prior-day NAV row is missing **inside** the portfolio's lifetime; a prior day **before**
inception is not a gap (that NAV is provably 0), so day 1 reports a real value with a `null`
return. Sourced from the same inception-spanning daily sweep that already feeds the TWRR
metrics — no extra query. **A missing price does not produce `null` here**: the daily sweep
carries the last known close forward, so the window is "since the previous VALUED close",
which for stock holdings spans the weekend on a Monday (Saturday/Sunday therefore read ≈ `"0"`;
crypto has genuine 7-day closes and does move) and briefly stretches while a close is still
backfilling.

Why the day P&L is computed on the server from the sweep above: a local database read
beats a second network round trip (`/portfolio/nav/history`) from the user's device.
Rejected: sharing one function with the chart's `dayPnl` (the chart measures against the
previous *plotted* point, so it depends on the window; the card uses the previous calendar
day), and a separate `/portfolio/day-pnl` endpoint (one more round trip for one number).
Accepted residuals: (1) the NAV terms mix FX vintages: the live NAV uses live provider FX,
the prior close uses the ECB daily fix, a basis that is often 0.1-0.5% of NAV, about the
size of a real day's move. Pricing the live NAV at the fix would make the headline NAV
disagree with every other live figure. Under a sustained FX outage the live mark uses
last-known-good rates (up to 24h old); `fxRatesStale` already banners that. (2) The window
rolls over at UTC midnight, so for a UTC+8 user it is about two local days until 08:00
(a journal-timezone window would need a per-user sweep and break the shared snapshot store).
(3) On 1 January `dayPnl` and `ytdPnl` cover the same window, but `ytdPnl` values flows at
own-date FX and `dayPnl` at live FX, so the two can differ for a foreign flow dated that day;
`dayPnl` is the correct one. The "P&L · vs previous close" card label is worded for the
"previous VALUED close" behaviour above.

**Fail-loud on a missing live price (ADR-61, FX parity).** When any open position has
no current price after the server's poll window (which lets the read-side self-heal
primes land — cold caches typically resolve in-request with no error), the endpoint
returns **503 `{ errorCode: 'PRICE_DATA_UNAVAILABLE', tickers: [...] }`** instead of
serving a NAV computed with a fabricated 0 — exactly like the existing
`FX_RATES_UNAVAILABLE` policy. `tickers` names the affected symbols (de-duped) so the
banner can tell the user what to fix. The web treats it as the FX twin: a second warning
`AnnouncementBanner` in the layout stack (listing the tickers) + every dashboard figure
`--`. Both layout banners render through the shared `AnnouncementBanner(s)` DS primitive,
which is theme-aware — the inline markup they replaced used raw Tailwind amber classes
and stayed light-amber in dark mode.

`hasTransactions` is a plain **boolean** — `true` when the portfolio has at least one
non-soft-deleted `Transaction`, computed server-side via a single indexed
`transaction.findFirst` on the direct `portfolioId` column. A raw domain fact, NOT the UI
`isFirstRun` concept (convention #15): the web derives `isFirstRun = (metrics query
succeeded) && !hasTransactions` to swap the dashboard for the first-run / onboarding
takeover (see web composition below). A cash-only portfolio (deposits but no trades) is
still `false`.

`fxRatesAsOf` / `fxRatesStale` describe the **provenance of the FX rates** behind every
base-currency figure in the response (see `MARKET_DATA.md` § FX Rates). `fxRatesAsOf` is an ISO 8601 instant —
when the FX **provider published** the quote (its own `time_last_update_unix`, not our
fetch time; those differ by up to ~24h because the open endpoint republishes daily) — or
`null` when no FX was needed (single-currency portfolio) or the vintage is unknown; it is
never a fabricated timestamp. `fxRatesStale`
is `true` when the rates came from the server's last-known-good store because the live
provider was unavailable; this is only reachable after a sustained outage, since the rate
cache lives 15 minutes and is pre-warmed every 5. Both are raw server facts, not display
strings (convention #15) — the client decides whether and how to surface them. The web
renders a warning `AnnouncementBanner` in `AuthenticatedLayout`'s single announcement
stack (so every route spending the degraded rates says so, not just the dashboard), using
the time-bearing copy when `fxRatesAsOf` is present and time-less copy when it is `null`.

**Web page composition (Dashboard, redesigned):** the page head — **NAV** (the page's headline
number; same `money()` gap path and currency-suffix chip the tile had, auto-shrunk by `FitText`
on its own full-width row) beside a client-side "last fetched {relative}" chip from the metrics
query's `dataUpdatedAt`. NAV sits here rather than in a KPI tile because as a tile its only
sub-line WAS that same fetch chip. There is deliberately no **visible** page title — the nav names the page
on desktop and `AuthenticatedLayout` renders the heading on mobile, so a visible one was
duplication. An `sr-only` `<h1>` remains: removing the element outright left the page with
no top-level heading at any breakpoint) +
four `StatCard` KPI tiles (desktop 4-across, mobile 2×2; on mobile the sub-line
captions wrap whole onto the next line instead of truncating, and a long tile LABEL may
itself wrap onto a second line rather than lose its distinguishing words):
P&L · vs previous close (signed `dayPnl`; sub: a `DeltaPill` of `dayPnlReturn` alone — the
window is named in the label, so no caption repeats it; no method
toggle — there is one way to measure a single day. Both fields are nullable on the wire, so
the money value itself renders `--` on a server gap), P&L · Since
inception (signed `totalPnl`; corner micro XIRR/TWRR toggle picking
`pnlSinceInceptionReturn` vs `pnlSinceInceptionReturnTwr` for the delta pill; "since
{inceptionDate}" caption), P&L · YTD (signed `ytdPnl`; its own independent XIRR/TWRR
toggle picking `ytdReturn` vs `ytdReturnTwr`; method caption), Exposure
(`marketExposure` headline; sub: `exposurePercent` (1dp, unsigned) of NAV ·
`cashBalance`). Method picks persist in localStorage (`rp-dash-ytd-method` /
`rp-dash-incep-method`). FX-unavailable or price-data-unavailable (503) → every
figure `--`.

**First-run takeover:** when `hasTransactions` is `false` (brand-new user), `DashboardPage`
replaces the entire KPI row + performance chart + tag card with the onboarding takeover
(`src/components/dashboard/firstrun/`): a centered welcome hero (brand eyebrow, headline,
sub, reassurance) + three equal-weight "get started" CTA cards — Add position
(→ `/positions?action=add`), Import via CSV (→ `/import`), Import with AI (no-op until the
AI import route ships) — floating over an `aria-hidden` blurred ghost of the populated
dashboard. Gated on a *successful* metrics fetch so onboarding never flashes over a
loading / error state.

Between the KPI row and the tag card sits the **performance chart**
(`PerformanceChartCard`, `src/components/dashboard/performance/`), consuming
`GET /portfolio/nav/history` + `GET /market/benchmark-history`:

- Recharts line chart, every series re-based to 0% at the window start. The
  portfolio line is **daily-linked TWRR computed client-side** from the nav-history
  points (`1 + Δpnl/prevNav` chained; reset on a ≤0 base; leading pre-inception
  zero rows trimmed); benchmark lines (max 3, slot-stable colors by
  selection order) are price returns aligned onto the portfolio's date axis by
  nearest-prior carry-forward, fetched with a 7-day pre-window buffer so the
  re-base anchors on the close before day one. A benchmark with no close yet is
  `null` (line starts later), never a flat 0% — and rows past a benchmark's LAST
  close are `null` too (no trailing carry-forward: an unclosed session is not a
  fact, so the benchmark line ends up to a day before the portfolio's live
  today-point; the legend shows each line's endpoint %).
- **Today's point is the LIVE NAV**, not the stored snapshot row: the client
  substitutes `metrics.nav` (with `pnl_live = pnl_stored + Δnav`, exact algebra)
  via `withLiveTerminal` — the same terminal substitution the server's TWRR
  metrics perform. Without it the stored today row is a settled-facts
  carry-forward of yesterday's closes (a duplicate point until today's closes
  land). Metrics/FX unavailable → the settled view renders untouched
  (replace-only; a gap day stays a gap).
- Toolbar: legend chips (My portfolio + each benchmark with its period-% and a
  remove ×) + a **Range** dropdown (7D/1M/3M/6M/YTD (default)/1Y + custom from–to;
  `from` is the re-base ANCHOR day — the window measured is `(from, to]` — and
  YTD anchors at the **prior-year 31 Dec** close of the server `currentYear`
  (the prior-day-close baseline, so the chart's terminal window P&L ≡ `ytdPnl`); custom
  min = `inceptionDate`) + a
  **Compare** picker (curated whitelist catalog with hardcoded translatable
  name/kind). Both picks persist in localStorage (`rp-dash-perf-range` /
  `rp-dash-perf-benchmarks`).
- Tooltip: long date, NAV, window P&L (= `Δpnl`, flow-correct), window return, one
  row per benchmark (% + spread vs portfolio). Axis: 0%-anchored nice-step Y ticks;
  X shows only the first/last date, edge-anchored.
- States: loading shimmer; query error / `<2` chartable days → honest empty state
  (+ "building price history" note when nav-history `pending` is non-empty). The
  chart stays visible under live-FX-unavailable — its series are historical,
  date-FX-converted server-side.

Below the KPI row sits the **Exposure by tag** card (`TagExposureCard`): the dashboard
additionally consumes `GET /positions/open` + `GET /tags` and groups each open
position's server-computed `marketValueInBase` / `percentOfNav` by tag id **client-side**
(pure summing — FX conversion and the NAV divisor stay server-side, both columns come
from the same response so they are internally consistent). One row per tag — `TagChip` ·
position count · `MeterBar` (width vs the largest tag) · base-currency value (0dp) · %
of NAV (1dp); rows sort by exposure descending and **overlap** (a multi-tag position
counts once per tag — deliberately not summing to NAV). Untagged positions and
references to deleted tags are omitted. Mobile stacks each row into two lines
(chip/count/value/% above a full-width bar). The card hides entirely while the
positions query loads or errors (FX-unavailable 503s `/positions/open`) and when no
open position carries a tag. On a **live-price gap** (`/positions/open` succeeds but
serves null `marketValueInBase` / `percentOfNav` — ADR-61) the client computation
returns null and the card keeps its shell with an "exposure unavailable" note (only
when tagged positions exist) — a tag sum over a null row would silently understate
that tag, so no rows are shown.

## `GET /portfolio/nav/history?from=&to=[&tag=]`

Returns the daily equity curve `{ data: [{date,nav,pnl}], pending: [{key,since}] }` —
single-pass `nav-sweep` (HISTORICAL_DATA_DESIGN.md §6.3) served through the persistent
date-scoped **`nav_snapshot` store** (ADR-38: present rows are lookups, only the
missing suffix is recomputed; rows are keyed per `(portfolioId, baseCurrency)` so a
currency switch lazily recomputes the new base and can never serve another base's
values; invalidation is date-scoped eviction on mutations +
backfill facts, never a version bump), gap-never-fabricate-0 policy (convention 14), and an
informational `pending` field for in-flight backfills (HISTORICAL_DATA_DESIGN.md §6.6).

**Optional `tag=<tagId>`** switches the series from the whole portfolio to that
**tag's basket** — the same `{date,nav,pnl}` fields plus one
basket-only field, `openedExposureToDate` (below). For a basket `nav` is the basket's
**gross exposure** (Σ |positions carrying the tag|, in base currency, **no cash
term**, always ≥ 0) and `pnl` is `(signed Σ value) + cumulative journaled income −
net contribution` (a BUY funds the basket `+cost`, a SELL/short-open drains it
`−proceeds`, each at its own-date FX; a journaled DIVIDEND/OTHERS adds `+amount` to
income). Gross exposure is the chart's return denominator on purpose: a net-SHORT or
mixed long/short basket has a negative net value that would invert the chained
return, so the absolute sum keeps it sign-correct (a short is a negative `pnl`-value
that gains as price falls). Long-only baskets have gross == net. The return is
**total return: price + FX + journaled income, net of trading fees** — a journaled DIVIDEND/OTHERS lifts `pnl` (never `nav`), so the basket is
apples-to-apples with the now-total-return `benchmark-history` lines (ADR-47).
**`openedExposureToDate`** (tag requests only; absent for the whole portfolio) is a
running total, in base currency, of the gross exposure OPENED by the basket's trades
through that day: for each BUY/SELL, the part of the quantity change that grows a
position away from zero (the whole new side on a long↔short flip; 0 for a trade that
only reduces) × the trade price, converted at the trade's own date; no fees;
non-decreasing. A basket holds no cash, so the previous day's `nav` does not contain
money bought today — a client measuring the day's return uses
`base = prevNav + (openedExposureToDate − prev openedExposureToDate)`. It is a running total rather than a per-day amount so the difference
between two points also covers gap days the server omitted. A trade whose own-date
FX is missing gaps that day onward (same sticky rule as its contribution).
Income realised on a day the whole basket holds nothing and opens nothing has no
return base — the client keeps the line flat there; the money still shows in `pnl`.
Includes positions **closed within/before the window**
(no survivorship bias). A tag that is **not the caller's → 404** (security through
obscurity); a valid tag with no positions → an empty (honest) series. The basket
is **recomputed on every request** (the `nav_snapshot` store is per-`(portfolio,
base)`, not per-tag — accepted MVP trade-off). The basket's "today" `nav` should equal
the independent Exposure-by-tag card value (two code paths agreeing is the
valuation check); `pending` stays
portfolio-wide (informational, at worst over-inclusive for a basket). A basket can
legitimately reach `nav=0` (all positions closed / fully sold) — the backend emits
honest real-0 days.

**Web composition (compare-by-tag):** picking a tag ADDS a second request
(`useBasketHistory`) and a second line in the tag's colour; the portfolio request and
line are unchanged. `buildBasketLine` chains the basket on its own series
(`base = prevNav + Δ openedExposureToDate`; `base ≤ 0` → flat; no leading trim, so the
line starts at 0% on the window's first day; no zero-crossing reset; −100% floor),
then places it on the portfolio's date axis (`row.basket`, `null` on a basket gap day,
bridged by `connectNulls`). The basket's TODAY row is dropped (it values held
positions at the last settled close, so a buy made today would show a made-up day
P&L) and the portfolio's live NAV is never spliced into a basket. The hook keeps the
previous series on screen only while the tag stays the same (a range switch), never
across a tag switch. Legend: portfolio chip (fixed) + tag chip (× clears the tag; a
failed basket request shows "Unavailable" there and the portfolio chart stays).
Tooltip: portfolio block, then "{tag} · exposure" (exposure · window P&L · return;
money masked, % visible), then benchmarks — whose "vs you" spread stays against the
portfolio.

> The legacy `GET /positions` aggregator is **gone**.

## `GET /market/benchmark-history?symbols=&from=&to=`

Daily benchmark close series backing the dashboard performance chart, served
from the backfilled `stock_price_history` / `crypto_price_history` fact tables
(never a live *provider* call; module placement +
split-adjustment rules in `MARKET_DATA.md` → "Benchmark history read endpoint").
When `to == today`, each series with settled history also carries a **live
intraday terminal point** read from the live Redis price cache — see the `points` note below.

- `symbols` — comma-separated, case-insensitive, validated against
  `SUPPORTED_BENCHMARKS` (`src/common/benchmarks.ts`); duplicates collapse,
  unknown symbols 400.
- `from` / `to` — required inclusive UTC calendar days `YYYY-MM-DD`; strict
  calendar validation, `from <= to`, future `to` rejected, ~100y span guard
  (mirrors `GET /portfolio/nav/history` semantics — the chart consumes the two
  together).
- Response `{ series: [{ symbol, points: [{ date, close }] }] }` in request
  order. `close` is a decimal **string** in the benchmark's own quote currency
  (the chart renders unit-less % returns, so currency is irrelevant — see benchmark-price.service.ts);
  stock closes are **total-return** (split-adjusted onto the `to`-day basis +
  dividends reinvested at read time, ADR-47), so the lines are apples-to-apples
  with the dividend-inclusive portfolio / tag-basket lines; crypto closes are raw
  consolidated USD (no splits, no dividends). Days with no stored close (weekend / holiday / backfill gap)
  are **absent** — never fabricated (convention 14); a still-backfilling symbol simply
  yields fewer or zero points. When `to == today`, a series whose last settled
  close is **recent** (≤ 7 days, the normal-market-gap tolerance) gets a final
  **live** point dated today (Redis price; market open → moves intraday, market
  closed → equals the reconciled last close so the line is flat to today); an
  already-landed settled today close is *replaced*, not duplicated; a missing
  live price, a still-cold series, or a stale last close (backfill behind) simply
  gets no live point (line ends at its last settled close — never a jump across a
  data gap).

> The legacy `GET /market/benchmark/:symbol` (live-Finnhub float OHLCV) endpoint
> is **gone**.

## `GET /transactions?sortBy=&sortDir=&page=&pageSize=&search=&filter=&dateFrom=&dateTo=`

Mirrors the shared list contract for the redesigned transactions page:

- `filter` ∈ `all | buy | sell | dividend | others` (maps to `TransactionType`).
- `sortBy` ∈ `date` **only** — market-value / quantity / price are per-row +
  currency-naive, so deliberately NOT server-sortable; only the Date/time header toggles
  `sortDir`.
- `dateFrom` / `dateTo` — the shared half-open journal-tz range on the transaction `date`
  (ADR-30).
- `search` covers ticker / type-exact / remarks **and the asset name** (resolves name
  ILIKE → matching `positionId IN (…)`).
- Response adds `currency` (the owning position's — entity-level amounts are shown in
  their own currency, NOT base-converted in this view, per convention 10) and `assetName`
  (resolved via the shared `PortfolioService.resolveAssetNamesByPosition`, null when
  unknown).

**Web transactions tab** composes `TransactionsToolbar` + `TransactionTable`
(+ `TransactionTypeChip`) and shares the new-design `DataPagination` (numbered pages +
first/prev/next/last + a rows-per-page selector) with the closed-positions tab.

## `GET /cashflows?sortBy=&sortDir=&page=&pageSize=&search=&filter=&dateFrom=&dateTo=`

Mirrors the shared list contract for the redesigned cashflows page:

- `filter` ∈ `all | deposit | withdrawal | cost | profit` (maps to `CashflowType`).
- `sortBy` ∈ `date` **only** — amount is multi-currency → currency-naive, deliberately
  NOT server-sortable; the Date/time header toggles `sortDir`.
- `dateFrom` / `dateTo` — the shared half-open journal-tz range on the cashflow `date`
  (ADR-30).
- `search` covers type-exact / currency / remarks (**no asset name** — cashflows have no
  asset).

**Web cashflows page** is a `Segmented` **Cashflows | Recurring** sub-tab (mirroring
Open|Closed positions):

- **Cashflows tab** composes `CashflowsToolbar` + `CashflowTable` (+ `CashflowTypeChip`,
  colour by money direction) + mobile `CashflowCard` + the shared `DataPagination`.
- **Recurring tab** is a bounded list (≤100 templates/portfolio, no server filter/paging)
  rendered as a `RecurringCashflowTable` ledger table on desktop / `RecurringCashflowCard`s
  on mobile (Status · Type · Remark+tags · Schedule · Starts · Ends · Amount · Actions;
  frequency + end-condition labels resolve through the shared `recurringDisplay` SSOT so
  the table and card never drift), with its own "Add recurring" button; its add/edit dialog
  (`RecurringCashflowFormDialog`) reuses the shared `SlideTabSelector` for the 4-type choice
  and the reusable `AmountCurrencyField` primitive (a `DecimalInput` fused with a
  Radix-popup currency picker — never a native dropdown).
- Adding a **one-off** cashflow has no on-page button — it goes through the global header
  "+ New → Add Cashflow" (`?action=add`) + the empty-state CTA.

## `GET /fx-conversions?sortBy=&sortDir=&page=&pageSize=&search=&currency=&dateFrom=&dateTo=`

Mirrors the shared list contract for the redesigned FX-conversions page:

- `sortBy` ∈ `date` **only** — from/to/cost are each their own currency → currency-naive,
  deliberately NOT server-sortable; the Date/time header toggles `sortDir`.
- The filter dimension is **`currency`** (∈ `SUPPORTED_CURRENCIES`): cashflows filter by
  TYPE but FX has none, so a row matches when the chosen code is its `fromCurrency` OR its
  `toCurrency` — search and the currency filter each carry an `OR`, so they compose under a
  top-level `AND`.
- `dateFrom` / `dateTo` — the shared half-open journal-tz range on the conversion `date`
  (ADR-30).
- `search` covers from/to currency / remarks (no asset name).

**Web FX-conversions page** is a `Segmented` **Conversions | Recurring** sub-tab mirroring
cashflows:

- **Conversions tab** composes `FXConversionsToolbar` (search · **currency dropdown** — not
  type chips · date range) + `FXConversionTable` (ds-table, from→to legs + cost, sortable
  date header) + mobile `FXConversionCard` + the shared `DataPagination`.
- **Recurring tab** is the bounded `RecurringFXConversionTable` (desktop ledger) /
  `RecurringFXConversionCard` (mobile) — Status · Schedule · Starts · Ends · Conversion+cost
  · Remark+tags · Actions, **no Type column and no inline active/pause toggle** (read-only
  Status pill, matching the cashflows recurring design) — driven by a tab-row "Add recurring"
  button, with the same `remainingCount` "remaining / total" ends pill (recurring-FX
  `findAll` returns `remainingCount`, null for NEVER / ON_DATE). The recurring **Conversion**
  column shows the source amount → the **target currency only** (no to-amount) with an "at
  market rate" hint, because a template stores no `toAmount` — its
  `RecurringFXConversionFormDialog` collects only the From amount (via the shared
  `AmountCurrencyField`) + a to-currency picker + cost, and the backend derives each
  occurrence's `toAmount` from the latest rate at generation time.
- Adding a **one-off** FX conversion has no on-page button — global header
  "+ New → Add FX Conversion" (`?action=add`) + the empty-state CTA.

## Export — `GET /export/transactions?types=&from=&to=&format=&merge=`

Read-only data export (`src/export/`). The service takes only `(userId, filters)`, so the
web export page, personal API tokens (`export:read` scope) and MCP all use the same code.
Per-account rate limit (`UserThrottlerGuard` after `JwtOrApiTokenGuard`; both registered
throttlers are overridden — a left-out one keeps its 5-per-15-min global default).

- `types` (required) — comma list (or repeated) of `transactions`, `cashflows`,
  `fxConversions`.
- `from` / `to` — optional `YYYY-MM-DD` days (1900-01-01 … 9999-12-30), **inclusive**, in the user **journal
  timezone**. The server turns them into a half-open instant range (ADR-30) — callers send
  days, not instants. A day starts at its real local midnight, also on a DST change day.
- `format` — `json` (default) or `csv`. `merge=true` is CSV-only.
- Rows: oldest first (`date`, `createdAt`, `id`), no deleted rows, tag **names** (a
  deleted tag is left out). Raw amounts via `.toFixed()`.
- **Each transaction type exports only the fields it uses**: BUY/SELL → `quantity` +
  `price`, `amount` null; DIVIDEND/OTHERS → `amount`, `quantity`/`price` null. The unused
  field holds a stored filler (0, or an old value), never a fact (convention 14).
- JSON: `{ timezone, from, to, transactions?, cashflows?, fxConversions? }` — only the
  asked-for kinds; dates are UTC instants; `tags` is an array. Every response (JSON and CSV)
  is `Cache-Control: private, no-store`.
- CSV: one response = one file (`Content-Disposition: attachment`). One kind → that
  kind's columns; several kinds need `merge=true` → one file with a `recordType` column
  (several kinds without it → 400; the web zips several single-kind files instead).
  UTF-8 BOM, CRLF, RFC 4180 quoting; text cells starting with `= + - @` tab/CR get a `'`
  prefix (CSV injection); dates are UTC, `YYYY-MM-DD HH:mm:ss`, under the header
  `date (UTC)` (no timezone column); tags joined with `"; "`; a missing value is an empty
  cell. No record `id` column (it means nothing outside the app); the JSON keeps `id`.
  `from` / `to` are still days in the journal timezone, so a row near the edge of the
  range can show a UTC date outside it (a 1 Jan 03:00 Hong Kong trade is
  `2025-12-31 19:00:00`).
- `symbol` (JSON and CSV) is the position's exchange-qualified `canonicalSymbol`
  (`2828.HK`, `1329.T`, `AAPL`), so two listings with the same ticker stay apart; crypto,
  CUSTOM and old stock rows without one use the ticker.
- The transactions file starts with the CSV import's own columns (`date (UTC), symbol,
  quantity, price, currency, transactionType, assetType, fees, remarks`, IMPORT_DESIGN.md
  §3), then `amount, tags, positionId` (the import ignores those; `positionId` tells apart
  two positions in the same symbol), so its BUY/SELL rows can be imported again. The
  import reads `transactionType` as the direction and a `date (UTC)` file in UTC,
  whatever timezone the wizard picked. The time is written to the second, so milliseconds
  are dropped. A DIVIDEND/OTHERS row is rejected by the import (`INVALID_DIRECTION`)
  rather than read as a BUY; a CUSTOM-asset row is rejected too (`CUSTOM_ASSET_IMPORT_UNSUPPORTED`).
  The merged and the cashflow/FX files are not meant for import (the merged file even has
  both `fees` and `fee`, which the import reads as one column twice). Re-importing creates duplicates (the import does not
  de-duplicate). The import takes at most 20,000 rows per file (`MAX_IMPORT_ROWS`), while the
  export has no row limit: a larger file must be split, or exported in date ranges. A round-trip spec (`transactions-csv.spec.ts`) runs the file through the
  import parser.

## Export — `GET /export/performance?from=&to=&format=`

Daily NAV, P&L and **time-weighted return (TWRR)** in the portfolio base currency, one row
per **UTC day** (the NAV history is UTC, conventions #12). No benchmarks. Same per-account
rate limit and `Cache-Control: private, no-store` as the transactions export.

- **Same numbers as the dashboard chart, by construction.** The service reads
  `getNavHistory` (the `GET /portfolio/nav/history` wire values, 20 dp) and today's NAV from
  `getPortfolioMetrics` (the `GET /portfolio/nav` call), turns them back into Decimals the
  way the web does, and runs the SHARED `withLiveTerminal` + `buildPerformanceSeries`
  (`@rtj/shared`, no benchmarks) — the code the chart runs. Checked against the dev data:
  every row equal, and the YTD row equals the KPI `ytdReturnTwr` / `ytdPnl`.
- `from` — the window start (`YYYY-MM-DD`, UTC): P&L and return are measured from its
  close (or from the next day with a value, if it has none — `anchorDate` says which). The web sends the prior-year **31 Dec** for YTD (like the chart). Omitted →
  the day before the first event (its close is NAV 0, so the first day's P&L counts); a
  `from` earlier than that is moved up to it. `to` — last day, default today; a future day
  → 400 (the `resolveRange` rules of `/portfolio/nav/history`).
- Today's row (only when the window ends today and today has a stored row): the live NAV
  replaces the stored row, exactly like the chart; if `/portfolio/nav` would 503 (price or
  FX unavailable) the stored row stays. Any other error fails the export.
- JSON: `{ currency, timezone: "UTC", method: "TWRR", from, to, anchorDate, generatedAt,
  today, data: [{ date, nav, pnl, twrrReturn, dayComplete }] }`.
  - `anchorDate` = the day whose close is 0%: the first row, or the day before it when the
    leading no-value days were dropped (before the first deposit).
  - `pnl` = P&L since the starting point; `twrrReturn` = a fraction (`"0.0523"` = 5.23%),
    restarting at 0 if NAV falls to zero or below (see `twrr-calculator.ts`).
  - A day with no data (missing price/FX) is a row with `null` values, never 0 or a missing
    date — anywhere in the window, also at its start or end, and also when no day has data.
    Leading days with NAV 0 or below (before the first deposit, or after everything was
    withdrawn) get no row: they are not gaps, and the chart drops them too. `anchorDate` and the live/last-close
    label come from the shared rules `performanceAnchorDate` / `replacesTerminal`, so they
    always describe what the maths did.
  - `dayComplete: false` only on today's row. `today` = `{ valuation: "live" | "lastClose",
    fxRatesStale, fxRatesAsOf }` (the FX fields only for `live`), or `null` when there is no
    row for today.
- CSV columns: `date (UTC), nav, pnl, twrrReturn, currency, remarks`. The `remarks`
  cell, in the user's `preferredLanguage` (en / zh-TW, like emails), states the starting
  point on the first row, "no data" on a gap row, and on today's row that the day is not
  complete and how it was valued (live, last close, or stale FX).

### Export — the web page (`/export`, `src/components/export/`)

- The user picks two parts: **Transactions** (date range, the kinds, "one CSV per kind" or
  "merge into one CSV") and **Historical performance** (date range). Presets All time / YTD
  / Last 12M / Custom.
- **Windows** (`exportWindows.ts`, unit tested):
  - Transactions: days in the **journal timezone**. YTD = 1 Jan; Last 12M = the same day one
    year ago; presets send only `from`, so future-dated records are included (as on the list
    pages).
  - Performance: **UTC** days from the chart's own `resolveChartWindow`. YTD = the prior-year
    31 Dec close; All time sends no `from`; a `to` of today or later is left out (the
    server's default, so a fast browser clock cannot ask for a future day). A custom start
    after today (UTC) is refused on the page.
  - The windows are worked out again when Export is pressed, so a page left open past
    midnight sends today's windows.
- **One request per file** (`format=csv`), one after another. `merge=true` only with two or
  more kinds. One file is saved as it came; several are zipped **in the browser** with
  `fflate`'s `zipSync` (never the async `zip`: its blob-URL workers are blocked by the
  production CSP). Any failed request fails the whole export: 429 → "wait a minute",
  400 → "change the dates" (no retry button), anything else → "try again".
- **File names** come from `@rtj/shared` (`exportFiles.ts`): the server's
  `Content-Disposition` and the web's names (the "You'll receive" chip, the ZIP and its
  entries) use the same rule — `r_trading_journal_<name>_<YYYYMMDD>.csv`,
  `r_trading_journal_export_<YYYYMMDD>.zip`, the date in the journal timezone.
- Until the user's settings (timezone) load, the page names no dates and cannot export;
  if they fail to load, it says so.

## `GET /notifications` · `POST /notifications/mark-all-read`

In-app notification center backing the header bell.
Deliberately minimal — no pagination, no filters, no per-item endpoints. Rejected: a
localStorage read state (does not survive a second device), i18n key+params content
(not worth it while producers are few), and polling / SSE / WebSocket (no producer
justifies it). The header comment of `notifications.service.ts` has the dot invariant.

- `GET /notifications` — the **latest 50** notifications for the authenticated
  user, newest first, as a plain array (no pagination envelope; older rows
  simply age out of view). Item shape:
  `{ id, title, body, url, isRead, createdAt }` — `title` (optional headline)
  and `url` are `string | null`, never an empty string; `url` is an
  app-internal route path (e.g. `/transactions`, never protocol-relative
  `//`) or an absolute http(s) URL — **enforced** by the dev create endpoint's
  DTO (`NOTIFICATION_URL_PATTERN`) and mirrored client-side: a stored `url`
  outside that contract renders as a read-only item (no link affordance);
  `createdAt` is an ISO 8601 timestamp. `title`/`body` are **raw strings**
  rendered in the recipient's `preferredLanguage` at creation time.
- `POST /notifications/mark-all-read` — flips every unread, non-deleted
  notification of the user to read; returns 204. Called when the popup opens.
- There is **no production self-create endpoint** — rows are inserted by
  internal producers via `NotificationsService.createForUser` /
  `createForUsers` (batch). Producers so far: **data-import completion**
  (see Import below) and **admin announcements**
  (`POST /admin/announcements`, admin-only — see Admin below). `POST
  /notifications` (create a notification addressed to yourself) exists **in
  development only** — it backs the Developer Tools "fire a notification"
  widget and returns 404 when `NODE_ENV=production`.

**Web header bell** (`NotificationBell.tsx`, desktop between the "+ New" CTA
and the avatar; mobile between the brand and the hamburger): red dot while any
fetched notification is unread; opening the popup snapshots the unread ids
(per-item "fresh" markers + the "N new" pill survive while reading) and fires
mark-all-read **optimistically / fire-and-forget** — a failure just means the
dot reappears on the next page load (owner-accepted). Freshness is
**page-load only** (no polling, no focus refetch). The popup is
340px wide (clamped to the viewport on mobile), list scrolls past 340px
height; items with a `url` get a hover state + chevron and navigate in-app
(internal path) or open a new tab (external URL); items without are read-only.
Timestamps render as "Today · 14:30" / "Yesterday · 14:30" / "2026-05-27 ·
14:30" in the journal timezone.

## LLM (AI chat) — `GET /llm/models` · `POST /llm/chat`

First AI infrastructure (rejected options: see `IMPORT_DESIGN.md` §10 and the header of `openrouter.provider.ts`).
Provider-neutral facade over OpenRouter (OpenAI-compatible). Both endpoints are
JWT-guarded and return **503** (`AI features are not configured on this server`)
when `OPENROUTER_API_KEY` is unset — the frontend hides the AI feature on 503.
Plain chat (no import context yet).

- `GET /llm/models` — the **configured allow-list** of selectable models (app policy,
  `src/llm/llm.config.ts`; **DeepSeek V4 Flash** only today). No network call. Returns
  a plain array of `{ id, label, contextLength }` (`contextLength` is `number | null`,
  never a fabricated 0). Adding/swapping models is a one-line config edit; the UI shows
  a static label when there is exactly one.
- `POST /llm/chat` — one **non-streaming** reply. Body
  `{ model: string, messages: { role: 'system'|'user'|'assistant', content: string }[] }`
  (≤50 messages, ≤16k chars each). The **`model` must be in the allow-list** — any other
  id is rejected with **400** (a cost guard so an arbitrary, possibly-expensive model can
  never be invoked now that the account is funded). Response
  `{ model, content, finishReason, usage }` where `model` is the id actually served,
  `finishReason` is `string | null`, and `usage` is
  `{ promptTokens, completionTokens, totalTokens } | null` (null when the provider omits
  it — never a fake 0). Errors: **400** model-not-allowed or bad params, **429** provider
  rate limited, **502** any other upstream provider failure, **503** when unconfigured.
  Streaming + per-user cost/rate caps are deferred.

### AI structured extraction — `POST /import/ai/sessions` · `POST /import/ai/sessions/:id/messages` · `GET /import/ai/sessions/:id`

Messy uploaded `.csv`/`.xlsx` → AI → ONE canonical CSV → the **existing CSV validate pipeline** →
a **preview** the user confirms (`IMPORT_DESIGN.md` §10, **A1**). REUSES
`ImportSession(source=AI)` (single-WIP **shared with CSV**) + child tables storing the conversation
and the files' converted text. JWT-guarded; **503** when AI is unconfigured.

The session DTO is a **SUPERSET of the CSV `ImportSessionResponseDto`** (so the right preview pane
reuses the same `ImportReview`): all of `{ id, source:'AI', status, timezone, positionMatching,
totalRows, errorCount, committedCount, failureReason, rows, symbols, ignoredColumns, createdAt,
expiresAt }` **plus** `files: { filename, bytes }[]` + `messages: { role:'user'|'assistant',
content }[]`. The file TEXT and the server-owned system prompt are never sent. The assistant
`messages` are SHORT localized status lines — the raw CSV is **never** echoed into the chat; the
data appears only in `rows`/`symbols` (the right pane).

**Each turn is ASYNC** (mirrors CSV validate): the request persists the user's instruction, claims
the session into **`AI_EXTRACTING`**, and returns immediately; a fire-and-forget worker calls the
model, runs the shared validate pipeline, and stages the preview. The client **polls** the GET
while `status ∈ {AI_EXTRACTING, COMMITTING}`. Lifecycle:
`AI_CHATTING → AI_EXTRACTING → AWAITING_CONFIRMATION → (commit) COMMITTING → COMMITTED`, with
refusal/truncation/parse-failure → back to `AWAITING_CONFIRMATION` (keep the prior preview) or
`AI_CHATTING`. **Every user message re-extracts and REPLACES the preview** (no Q&A mode).

- **`POST /import/ai/sessions`** — the FIRST message. `multipart/form-data`: one or more **`files`**
  parts (`.csv`/`.xlsx`, **combined ≤ 2 MB**, ≤ 10 files) + a **`payload`** text field carrying
  JSON `{ message: string, timezone: string (IANA), positionMatching: 'MERGE'|'CREATE_NEW' }`
  (timezone + matching drive the eventual commit, mirroring the CSV upload step). Converts + STORES
  the files' text, claims `AI_EXTRACTING`, fires the worker, → **201** session DTO (status
  `AI_EXTRACTING`, no preview yet). **409** `IMPORT_SESSION_EXISTS` (single-WIP — resync via
  `GET /import/sessions/latest`). The model is the configured one (DeepSeek V4 Flash).
- **`POST /import/ai/sessions/:id/messages`** — a refine turn. JSON `{ message }` (the server holds
  the files + the cumulative instructions — no re-upload). Re-claims `AI_EXTRACTING`, fires the
  worker, → **201**. **404** if not owned / terminal; **409** `EXTRACTION_IN_PROGRESS` (a turn is
  already running) / `CONVERSATION_TOO_LONG`.
- **`GET /import/ai/sessions/:id`** — the superset session for resume + polling. **404** if not
  owned / not an AI session. Resume entry point: `GET /import/sessions/latest` (source-agnostic;
  the page branches on `source==='AI'`).
- **Confirm** = the shared, **source-blind** **`POST /import/sessions/:id/commit`** (claims
  `AWAITING_CONFIRMATION → COMMITTING`, runs the same commit worker as CSV). **"Start over"** = the
  shared **`POST /import/sessions/:id/discard`** (`AI_CHATTING` / `AI_EXTRACTING` discardable; frees
  the stored file text immediately).
- Errors carry a machine **`errorCode`** (convention #15): **400** `EXPECTED_MULTIPART` /
  `MISSING_FILES` / `UNSUPPORTED_FILE_TYPE` / `TOO_MANY_FILES` / `INVALID_PAYLOAD` (incl. a missing
  timezone / invalid positionMatching) / `MISSING_INSTRUCTION` / `INVALID_TIMEZONE` / a
  file-conversion code (`EMPTY_FILE` / `MALFORMED_XLSX`); **413** `UPLOAD_TOO_LARGE` /
  `CONVERTED_TOO_LARGE`; **429** rate limited; **502** upstream; **503** unconfigured. A turn's
  preview + assistant bubble are persisted ATOMICALLY (and only if still `AI_EXTRACTING`, so a
  discard mid-run no-ops the result); a truncated model reply (`finishReason=length`) is **never**
  parsed — it surfaces a loud "too large" bubble.

## Import (CSV route) — `POST /import/csv` · `GET /import/sessions/latest` · `GET /import/sessions/:id` · `POST /import/sessions/:id/commit` · `POST /import/sessions/:id/discard`

Data-import feature (full design and rejected options:
`IMPORT_DESIGN.md`). Both routes (CSV now, AI later) stage canonical rows into a
server-side `ImportSession` and share one **asynchronous validation → preview →
asynchronous exactly-once commit** flow. Lifecycle: `VALIDATING →
(VALIDATION_FAILED | AWAITING_CONFIRMATION) → COMMITTING → (COMMITTED | FAILED)`;
`DISCARDED` = manual escape. **Single-WIP**: a user has at most one non-terminal
session (terminal = `COMMITTED`/`DISCARDED`), DB-guarded by a partial unique
index. All endpoints are under `JwtAuthGuard` and scoped to the caller; a
cross-tenant session id is a 404.

- `POST /import/csv` — **`multipart/form-data`**: a `file` part (the CSV, UTF-8)
  plus `timezone` + `positionMatching` text fields (`positionMatching ∈ { MERGE,
  CREATE_NEW }`; `timezone` is IANA — dates are interpreted in it, date-only rows
  anchored at **noon** in that zone). **Persists the CSV, creates the session in
  `VALIDATING`, and returns 202 with the (empty) session immediately** —
  parse + row-validation + symbol resolution run in a background worker; the
  client polls `sessions/:id` until it flips to `AWAITING_CONFIRMATION` (preview
  ready) or `VALIDATION_FAILED`. **Request-malformed** failures create **no
  session** and return 4xx with `{ errorCode, detail }` — `EXPECTED_MULTIPART` /
  `MISSING_FILE` / `MISSING_TIMEZONE` / `INVALID_POSITION_MATCHING` /
  `INVALID_TIMEZONE` → 400; `UPLOAD_TOO_LARGE` (file > **10 MiB**) → 413. **409**
  `IMPORT_SESSION_EXISTS` if the user already has an unfinished import (single-WIP;
  the client resyncs to it via `sessions/latest`). **CONTENT** failures instead
  become a `VALIDATION_FAILED` **session** (not a 4xx): `MISSING_REQUIRED_COLUMN`
  / `UNKNOWN_COLUMN` / `DUPLICATE_COLUMN` / `MALFORMED_CSV` / `EMPTY_FILE` /
  `TOO_MANY_ROWS` (> **20,000** rows) land in `failureReason`. A Finnhub rate
  limit during resolution does **not** fail — the worker WAITS (up to 24h); only
  budget-exhaustion yields a retryable `VALIDATION_TIMED_OUT` session.
  **Row-level** problems DO leave the session `AWAITING_CONFIRMATION`: each bad
  row carries machine error codes; failed rows are **skipped** at commit.
- **Session shape** (returned by `csv`, `sessions/latest.session`, `sessions/:id`,
  `commit`): `{ id, source, status, timezone, positionMatching, totalRows,
  errorCount, committedCount, failureReason, rows[], symbols[], createdAt,
  expiresAt }`. `status ∈ { VALIDATING, VALIDATION_FAILED, AWAITING_CONFIRMATION,
  COMMITTING, COMMITTED, FAILED, DISCARDED }`. `totalRows`/`errorCount` are
  **`null` while `VALIDATING`/`VALIDATION_FAILED`** (counts not yet known — never
  a fabricated 0) and non-null from `AWAITING_CONFIRMATION` onward (`totalRows` =
  full parsed count, `errorCount` = failed-row count, skipped at commit);
  `committedCount` is `null` until COMMITTED (once set equals
  `totalRows − errorCount`); `failureReason` is a machine code (file/content code,
  `VALIDATION_TIMED_OUT`, `VALIDATION_INTERRUPTED`, `VALIDATION_FAILED`,
  `MERGE_TARGET_GONE`, `COMMIT_INTERRUPTED`, `COMMIT_FAILED`), `null` otherwise.
  `rows[]`/`symbols[]` are **empty while `VALIDATING`/`VALIDATION_FAILED`**.
  **`rows[]` is a capped preview** — at most **500** rows, every failed row first
  (so the user sees what to fix) then valid rows filling the remainder; the full
  row set lives on the session for the commit, never on the wire. Each **row**:
  `{ rowNumber, date (ISO UTC | null), symbol, assetType, type (BUY|SELL),
  quantity, price, fees, currency, remarks, errors[] }` — money fields are
  decimal strings, a field that failed to parse is `null` with a matching
  `errors[]` entry `{ code, field?, value? }` (codes are machine strings — the
  frontend owns the copy). Each **symbol** (one per distinct
  symbol+assetType+currency group): `{ symbol, assetType, currency, rowCount,
  action (MERGE|CREATE|null), error?, canonicalSymbol?, exchangeId?,
  exchangeName?, cryptoAssetId?, positionId? }` — `action: 'MERGE'` carries the
  target `positionId`; `null` + `error` means unresolved.
- `GET /import/sessions/latest` — `{ session | null }`, newest session in **any
  non-terminal state** (`VALIDATING` / `VALIDATION_FAILED` / `AWAITING_CONFIRMATION`
  / `COMMITTING` / `FAILED`) so the single-state import page renders the matching
  screen on entry; `COMMITTED` / `DISCARDED` return `null` (→ the method chooser).
- `GET /import/sessions/:id` — the full session; also the **validation- AND
  commit-progress poll target** (the client polls while `VALIDATING` or
  `COMMITTING`). 404 if not owned.
- `POST /import/sessions/:id/commit` — `AWAITING_CONFIRMATION → COMMITTING` via
  a conditional update (the exactly-once claim). **Failed rows are skipped** —
  the commit imports only the clean rows (the "skip failed, continue" flow).
  Returns **202** with the COMMITTING preview; the import is applied in the
  background through the normal write hooks (positions found-or-created,
  transactions batch-inserted, balances netted per currency, denormalized
  columns replayed once per position, NAV snapshots evicted once) and the user
  is notified on completion via the header bell (`url: '/import'`, body reports
  the imported + skipped counts). **409** `IMPORT_SESSION_NOT_COMMITTABLE` if not
  a fresh session, **422** `IMPORT_NO_VALID_ROWS` if every row failed (nothing to
  import), 404 if not owned.
- `POST /import/sessions/:id/discard` — abandons any work-in-progress session
  (`VALIDATING` / `AWAITING_CONFIRMATION` / `VALIDATION_FAILED` / `FAILED`) →
  `DISCARDED` and deletes its stored CSV — the only reset back to a fresh chooser.
  `COMMITTING` is not discardable (the near-instant commit is left to finish).
  204; **409** `IMPORT_SESSION_NOT_DISCARDABLE` if not in a discardable state, 404
  if not owned.

**v1 scope**: BUY/SELL only; imported BUYs reduce cash like any transaction
(negative balances allowed — the frontend warns the user to add their past
deposits). The AI route is built — see the `/import/ai/*` endpoints above.

**Web composition (W2 — `src/components/import/`)**: the `/import` route
(`ImportPage`) is a **single state machine driven purely by the server session**
— no client method toggle, no "back" button; the ONLY reset from any
work-in-progress state is **Discard**. On entry it restores the latest
non-terminal session (`useLatestImportSession`) into a local `activeSessionId`,
then renders by `useImportSession(activeSessionId)` status: `VALIDATING` /
`COMMITTING` / `COMMITTED` / `FAILED` / `VALIDATION_FAILED` → `ImportStatusScreen`
(polled while VALIDATING/COMMITTING; the failed branch maps `failureReason` to
copy via `importFailureMessage` and offers Discard) · `AWAITING_CONFIRMATION` →
`ImportReview` (stats, per-row errors via `importRowErrorMessage`, per-symbol
MERGE/CREATE/Unresolved cards, skip-failed gate, negative-cash callout). With no
active session it shows the CSV/AI chooser (AI inert until A2); picking CSV
reveals the pre-session `ImportUploadStep` (format guide + crypto-assetType
warning + sample CSV + timezone/MERGE-CREATE options + dropzone), the only place
with a "back to methods" link (no session exists yet, so it can't diverge). A
fresh upload returns **202 VALIDATING**; an `IMPORT_SESSION_EXISTS` (409) on
upload resyncs to the existing session via `latest`. Money fields parse to
Decimal on ingress; error/failure `code`s map to localized copy frontend-side
(machine codes never displayed raw). `useLatestImportSession`/`useImportSession`
use `staleTime: 0`; the create/commit mutations seed only the per-id session
cache, never `import.latest` (kept as pure server truth). Desktop-only (mobile
guard).

## Support (Help & Feedback) — `POST /support/requests`

The in-app Help & Feedback intake. **One write
endpoint and no user read path at all**: the submitter gets a confirmation and
nothing else — no history list, no status, no ticket id to quote. Submissions
are triaged by the owner through the admin console.

- `POST /support/requests` — `multipart/form-data`, JWT-guarded, **rate-limited
  to 5 submissions per user per hour**. The limit is keyed on the user id via
  `UserThrottlerGuard`, NOT on `req.ip`: behind a reverse proxy with
  `TRUST_PROXY` unset every request carries the proxy's address, which would
  turn a per-user budget into one shared 5/hour for the whole user base. Note
  the globally-registered `short` window (10 per 60s) also applies — the guard
  evaluates every registered throttler and a route can only override the ones
  it names — but `sustained` is what binds in practice.
- **Fields** (all text parts; multipart has no types):
  - `type` — `HELP` | `FEEDBACK`
    (the `support.type.*` / `support.category.*` display labels live in the
    SHARED web locale bundle, because both the user form and the admin triage
    view render them — retuning one changes the other)
  - `category` — `BUG` | `DATA` | `ACCOUNT` | `FEATURE_REQUEST` | `OTHER`
    (the same list is offered for both types — it is a triage hint, not a
    routing rule)
  - `title` — required, ≤ **120**
  - `content` — required, ≤ **4000**
  - `appVersion` — optional, ≤ 64. Client build identity, stored as opaque
    text for diagnostics and **never parsed**.
  - `screenshot` — optional file part, ≤ **5 MiB**, PNG / JPEG / WebP. The
    type is decided by **magic bytes**; the file name and declared
    Content-Type are attacker-controlled and are never consulted (SVG is
    rejected outright — it can carry script). A file that sniffs as
    unsupported fails the request with `UNSUPPORTED_IMAGE_TYPE`; a file that
    cannot be STORED does not (see `attachment` below). Stored at
    `support/<YYYYMM>/<uuid>.<ext>` in a private bucket — the uploader's file
    name appears nowhere. Whether uploads are possible at all is reported by
    `attachmentsEnabled` on `GET /user/settings`; when false the form hides
    its attachment control rather than offering one that always fails.
- **Length caps are counted in Unicode CODE POINTS**, and every layer must
  agree: `class-validator`'s `@MaxLength` delegates to validator.js `isLength`,
  which discounts surrogate pairs, and Postgres `varchar(n)` counts code
  points too. A browser character counter must therefore use
  `[...value].length` — the naive `value.length` counts UTF-16 code units and
  would report 240 for 120 emoji the server accepts. Grapheme counting
  (`Intl.Segmenter`) is wrong in the other, unsafe direction: a ZWJ family
  emoji is 1 grapheme but 5 code points.
- **Validation is applied programmatically.** `@fastify/multipart` is
  registered without `attachFieldsToBody`, so `req.body` is `undefined` on a
  multipart request and the global `ValidationPipe` sees nothing. The
  controller runs an identically-configured pipe over the parsed fields with
  `CreateSupportRequestDto` as the metatype, so the DTO decorators remain the
  single source of truth (and `forbidNonWhitelisted` still rejects a
  client-supplied `userId` rather than ignoring it).
- **Response** `201 { id, attachment }`, where `attachment` is
  `NONE` | `STORED` | `FAILED` — **three states, not a boolean**. `FAILED`
  means a screenshot was attached and could not be stored; the request itself
  is still saved (the text is the valuable part, and making someone retype
  4000 characters because a bucket blipped is the worse failure), so the client
  shows a partial-success notice rather than an error. Collapsing `FAILED` into
  `NONE` would make that case unreportable — "emptiness is not absence"
  (`.agent/rules/frontend_conventions.md`) applied to an enum.
- **Error codes** (in the response body as `errorCode`, switched on by the web
  client to pick its message): `INVALID_FIELDS` (with a `fields` array naming
  the offending properties — the commonest failure, and the reason the
  endpoint's `ValidationPipe` carries a custom `exceptionFactory`: Nest's stock
  validation shape has no `errorCode`, which would leave a client falling
  through to a generic message for every ordinary mistake), `EXPECTED_MULTIPART`,
  `UPLOAD_TOO_LARGE` (413), `TOO_MANY_PARTS` (413, matching the status the
  library declares), `MALFORMED_MULTIPART`, `UNSUPPORTED_IMAGE_TYPE` (the
  attached file's magic bytes are not a PNG, JPEG or WebP — note this DOES
  fail the request, unlike a storage failure: it is a client bug or an attack
  rather than bad luck). Every `@fastify/multipart` error is
  mapped — they are `@fastify/error` objects, not `HttpException`s, so an
  unmapped one reaches the client as a 500. Client-triggerable examples that
  would otherwise do so: `FST_PROTO_VIOLATION` (a field named `__proto__`) and
  `FST_INVALID_JSON_FIELD_ERROR`. Unrecognised errors are classified by the
  status the library itself declares, **not** by the `FST_` prefix: that prefix
  only means "created by `@fastify/error`", and two of multipart's own codes
  (`FST_FILE_BUFFER_NOT_FOUND`, `FST_NO_FORM_DATA`) are declared 500 — those
  are rethrown so a genuine internal defect stays a 5xx instead of being
  reported as the caller's fault.
- There is deliberately **no field-too-large error**: `@fastify/multipart` has
  none. `fieldSize` is a busboy TRUNCATION limit — an over-long field arrives
  silently clipped and is then rejected by `@MaxLength` as an ordinary 400.
  That is safe only because the 64 KiB clip point sits far above the 4000
  code-point cap (which cannot exceed 16 KiB of UTF-8), so a legitimate value
  is never truncated and a truncated one always fails validation anyway.
- Per-request multipart limits (`fileSize` 5 MiB, `files` 1, `fields` 6,
  `fieldSize` 64 KiB) are passed to `req.parts()` rather than inherited from
  the global registration, whose 10 MiB `fileSize` is the CSV import's budget.
  **`fileSize` does not abort the request**: the plugin records the violation
  and raises it only once busboy reaches the end of the stream, so the body is
  still read off the socket in full. A `Content-Length` pre-check rejects an
  honest oversized client before parsing starts; a client that lies about or
  omits the header is bounded only by the per-part limits and the rate limit
  (Fastify's `bodyLimit` does not apply to multipart). Accepted residual.
- **Design choices.** Rows live in Postgres, not email (a failed send loses the report
  and nothing can be listed). Rejected: email-only intake; a user-visible ticket list
  with statuses (a promise to maintain it, with one owner); a separate
  `GET /support/config` for the attachments flag (`attachmentsEnabled` already rides on
  `GET /user/settings`); screenshots in a Postgres `bytea` column (the owner chose
  object storage). Nothing notifies the owner of a new request (owner's choice; see
  `TODO.md`). Any change to what a request stores or how long it is kept is also a
  privacy-policy change (`privacy.*` keys in `legal.*.json`), in the same commit.

## Roadmap — `GET /roadmap`

The user-facing product roadmap. Admin-authored rows,
identical for every user — there is no per-user filtering and no query
parameter of any kind.

- `GET /roadmap` — JWT-guarded (**not** public in the `/legal` sense).
  Returns a **plain array**, no pagination envelope: the roadmap is a handful
  of rows and the client renders all of them. A `take` ceiling of 200 bounds
  the response so a runaway table cannot produce an unbounded one; it is a
  safety bound, not a page size. The query fetches `MAX + 1` and logs a WARN
  when the extra row comes back, then serves the first 200: a bare `take`
  could not tell a complete roadmap from a truncated one, and this endpoint has
  no next page to reveal the loss.
- Serves **published, non-deleted** items only (`isPublished: true`,
  `deletedAt: null`). Unpublished rows are the owner's staging area and exist
  only on `GET /admin/roadmap`.
- **Array order IS the timeline order** — first element = top = nearest.
  Ordering is `sortOrder ASC`, tie-broken on `createdAt ASC` — `roadmapOrderBy()`
  in `src/roadmap/roadmap.constants.ts`, which the admin read will share so the
  two cannot disagree.
  `sortOrder` itself is **not** in the response: the order is the contract, and
  the owner's ordering integer is not the client's business.
- **Response** — `RoadmapItemDto[]`:

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `timeLabelEn` | string \| null | Free-text time label (`Q4 2026`, `Later`). **`null` = this entry has no date** — render no label, never a placeholder (convention #14) |
| `timeLabelZhTw` | string \| null | |
| `titleEn` | string | **The only field guaranteed present** |
| `titleZhTw` | string \| null | |
| `descriptionEn` | string \| null | Plain multi-line text. **`null` = a title-only entry** — render no paragraph, never a placeholder (convention #14) |
| `descriptionZhTw` | string \| null | |

- **Both language variants cross the wire raw** (convention #15). The server
  never resolves a language: the client picks by its active `i18n.language`
  and falls back to the `en` variant when the zh-TW one is absent, so flipping
  the language switch is instant with no refetch.
- **"Absent" is `null`, and only `null`.** The admin write path normalises
  blank and whitespace-only input to `null`, so a zh-TW field never arrives as
  `""`. Without that rule "translated to nothing" and "not translated" would be
  two spellings of one state, and the client's fallback, the admin's
  missing-translation marker and this contract could each resolve it
  differently (`frontend_conventions.md` — emptiness is not absence). The
  client trims before testing as cheap defence, not as a second definition.
- **Rendering invariant (load-bearing, not style) — binds the client.** Every one of these strings
  is rendered as **plain text**: `whitespace-pre-wrap` for line breaks plus
  `break-words` so one long token cannot push a phone into horizontal scroll.
  Never `dangerouslySetInnerHTML`, never `<Trans components={...}>` (that path
  DOES interpret markup and is used elsewhere in this repo), never
  auto-linkified. The rows are admin-authored but are served to every user;
  this rule is what carries the safety, not the author's trustworthiness.
- **Web page composition**: `src/components/roadmap/RoadmapPage.tsx` via
  `useRoadmap()` (`queryKeys.roadmap`, `staleTime` 5min — the content is
  identical for every user and changes rarely), on route `/roadmap` inside
  `AuthenticatedLayout`, reached from the desktop member menu and the mobile
  drawer's Account section — deliberately not a top-level tab, and registered
  in `mobilePageHeading.tsx` as heading its own page. Static: an ordered list
  (`role="list"` explicitly, because Preflight's `list-style: none` costs the
  role in Safari/VoiceOver), no filters, no interaction beyond scrolling — the
  error state's retry button is the one exception. Two breakpoints share one
  DOM: the time label sits in its own right-aligned column on desktop and
  becomes a caption above the title on mobile. Language selection is
  `src/components/roadmap/roadmapText.ts`; the rendering invariant above is
  enforced by `roadmapPlainText.test.ts`, which scans the folder for the
  forbidden APIs rather than trusting a comment.

## Admin — `GET /admin/users` · `GET /admin/users/:id` · `GET /admin/roles` · `GET /admin/entitlement-catalog`

Admin-only surface backing the **separate admin web app**
(`r_trading_journal_web/admin/`, its own Vite build served on its own origin
— `DECISIONS.md` ADR-44 + its admin-panel amendment, repackaged out of the
user SPA, see `vite.admin.config.ts`). Every `/admin/*` endpoint is guarded by `JwtAuthGuard`
+ `AdminGuard` (the composed `access.admin` entitlement) and returns **404**
for non-admins (existence-hiding, same policy as unauthorised resource access).
`isAdmin` on `GET /user/settings` is consumed only by the admin app's shell —
a cosmetic flag; the server guard is the real gate.

- `GET /admin/users?page=&pageSize=&search=` — paginated user list (standard
  `{ data, pagination }` envelope, `pageSize` capped at 200), sorted
  `createdAt` **desc** (newest signup first). `search` = case-insensitive
  substring match on **email OR name**. Row shape:
  `{ id, email, name, createdAt, roles: [{ roleId, name, label, grantedAt, expiresAt }] }`
  (`expiresAt` null = never expires; expired grants are still listed so the
  admin can see + re-grant). This **replaced** the earlier exact-email lookup
  (`?email=`) — search covers it.
- `GET /admin/users/:id` — per-user detail, "account + usage" scope:
  the list-row fields plus `hasPassword` (false = federated-only account),
  `identityProviders` (e.g. `["google"]`), `lockedUntil` (raw instant, locked
  iff in the future; null = never locked/cleared), `trialEndsAt` (server-computed
  trial grant + 14d, null when no trial role; may briefly be in the past before
  the daily sweep), and `aiUsage: { periodMonth, spentUsd, capUsd }` — decimal
  strings; `spentUsd` `"0"` is genuine (no ledger row = no spend). Exposing
  cap+spend here is the deliberate admin-boundary exception to ADR-44's
  non-transparency. Note: `capUsd` composes **unexpired** roles only (the
  resolver's rule), while the `roles` list deliberately includes expired grants
  (for see-and-re-grant) — an expired role shown in the list does NOT
  contribute to `capUsd`. **Never** exposes password hashes / token material /
  any portfolio content.
- `GET /admin/roles` — all roles `{ id, name, label, entitlements }` (the raw
  stored ability map). CRUD via `POST /admin/roles`, `PUT /admin/roles/:id`
  (name immutable), `DELETE /admin/roles/:id` (admin role undeletable);
  assignment via `POST /admin/users/:userId/roles` (`{ roleId, expiresAt? }`,
  past expiry rejected) and `DELETE /admin/users/:userId/roles/:roleId`.
- `GET /admin/entitlement-catalog` — the code-side catalog
  `[{ key, type, compose, default }]`; the role editor is **generated from
  this** so the web UI never hardcodes entitlement keys.
- `GET /admin/ai-usage?month=&page=&pageSize=` — AI spend report for a UTC
  calendar month (`YYYY-MM`, default current). Standard pagination envelope
  plus `month` and `totalSpentUsd` (whole-month total across ALL users — the
  owner's OpenRouter-bill proxy; `"0"` genuine for an empty month). Rows =
  users **with a ledger row** that month (no row = no spend = not listed),
  sorted spend desc: `{ userId, email, name, spentUsd, capUsd }`. `capUsd` is
  the composed effective cap for the **current month only** — for a past
  month it is `null` (historical caps are not stored; reporting today's cap
  against last month's spend would fabricate a comparison). Caps for a page
  resolve in ONE batched query (`resolveEffectiveBatch`).
- **Remediation actions** (all POST, 204, 404 on unknown user):
  `POST /admin/users/:id/unlock` (clear `lockedUntil` + failed-attempt
  counter) · `POST /admin/users/:id/sign-out-sessions` (bump
  `sessionsRevokedAt` + soft-revoke ALL active trusted devices in one
  transaction — the same pair as the user-facing flow, ADR-34; NO fresh-JWT
  reissue, so an admin targeting themselves signs themselves out — the UI
  warns) · `POST /admin/users/:id/reset-ai-usage` (delete the current-month
  ledger row — the same reset the trial-expiry sweep performs).
- `POST /admin/announcements` — body
  `{ audience: 'all' | 'user', userId?, en: { title?, body }, zhTW?: { title?, body }, url? }`
  (`userId` required iff `audience='user'`; content limits mirror the
  notification contract — title ≤200 never empty, body ≤1000; `url` shares
  `NOTIFICATION_URL_PATTERN`). Delivers through the notification bell,
  rendered per recipient's `preferredLanguage` at creation time: zh-TW users get `zhTW` when provided, everyone else (and the
  zh-TW users when it's omitted) gets `en`. Returns `{ recipientCount }`;
  404 on an unknown single target.

**Web app** — the separate admin console (`r_trading_journal_web/admin/`;
desktop + mobile, en+zh-TW). Own Vite root/entry (`npm run
dev:admin` on port 3002, `npm run build:admin` → `build-admin/`), shared
design system + api client + auth imported from `src/` via the `@` alias;
the user bundle contains zero admin bytes (CI-enforced by `npm run
verify:bundle-isolation`). Same JWT auth (shared `OnboardingCard` flow, the
token lives in the admin origin's own localStorage); a signed-in non-admin
gets a dead-end screen. One panel, tabs **Users** (debounced search +
paginated list → detail dialog with role assign/unassign — expiry stored as
END of the chosen day, admin-local — and the remediation actions) · **Roles**
(catalog-generated editor: empty decimal = key omitted → server floor; label
cleared via explicit `null`; admin role undeletable) · **AI usage** (month
picker over the last 12 UTC months, masked spend/cap, past-month cap renders
`--` never a number, per-row reset on the current month only) · **Announce**
(en required + optional zh-TW variant, client-mirrored limits + URL pattern,
confirm-before-send). AI money renders through `mask()`. The user app has NO
admin nav entry or route.

**Web page composition** (`/support`, `src/components/support/`): a single
form inside `AuthenticatedLayout` — type radio (Help / Feedback), category
select, title, a textarea with a live counter, and an optional screenshot
picker. That picker is **hidden only when `attachmentsEnabled` is known
false** — while the settings query is still in flight it renders disabled, so
the layout does not shift and a slow fetch never silently denies the feature;
a failed settings fetch offers it enabled (the report saves either way, and
the server reports `FAILED` if storage really is unconfigured). Reachable from the
desktop member menu, the mobile drawer's Account section, and the footer;
deliberately NOT a top-level nav tab (the main tabs are portfolio data).
The submit button is deliberately **not disabled** on an incomplete form: a
disabled button leaves the tab order, so a keyboard or screen-reader user
cannot reach it to discover why nothing happens. Submitting instead raises an
alert and moves focus to the field at fault. **The counter counts CODE
POINTS** (`[...value].length`) to agree exactly with
the server — see the caps note above. On success the form is replaced by a
confirmation panel, which adds a warning line when `attachment` is `FAILED`
(the report was saved, the screenshot was not). **On every failure the form
keeps everything typed** — a rate limit or a network blip must never cost
someone 4000 characters — and picks its message by switching on `errorCode`
(429 has none: it is the throttler, raised before the body is parsed).

## Admin — Help & Feedback triage — `GET /admin/support-requests` · `/:id` · `/:id/attachment`

Read-only triage for the submissions described above,
guarded by `JwtAuthGuard` + `AdminGuard` (non-admins get 404 like every other
`/admin` route). **Read-only on purpose**: there is no status to set and no
reply to send, because the submitter has no view in which either would appear
— replies go out of band by email.

- `GET /admin/support-requests?page=&pageSize=&type=&category=` — newest
  first, standard `{ data, pagination }` envelope, `pageSize` capped at 200.
  `type` / `category` are optional exact-match filters. Rows exclude
  soft-deleted requests (convention 13).
  Row shape: `{ id, type, category, title, userEmail, attachment, createdAt }`
  — **no `content`**: the list is a scanning view and a 4000-character body per
  row would dominate the payload for no benefit.
- `GET /admin/support-requests/:id` — the same fields plus `content`,
  `appVersion`, `userAgent`, `attachmentMimeType`, `attachmentBytes`. The last
  four are `null` when absent, never `""` or `0`. `appVersion` / `userAgent`
  are **client-supplied**: rendered as opaque text, never parsed.
- `GET /admin/support-requests/:id/attachment` → the **image bytes**, proxied
  by the API out of object storage. **404** when there is nothing readable — no
  screenshot, an upload that failed, or object storage unconfigured — rather
  than surfacing a storage error as a 500; the row's `attachment` field already
  tells the client whether to ask. Response headers are set from the STORED,
  sniffed type: `Content-Type`, `Content-Disposition: attachment`,
  `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`.
  **Not a presigned URL**: the console's CSP is
  `img-src 'self' data: blob:` and cannot name the bucket's origin, because
  that origin is runtime configuration while the policy is baked into the
  nginx image at build time. Proxying also means no bearer-capability URL
  exists to leak and no CORS has to be opened on the bucket.

**Admin console composition** (`admin/src/components/SupportTab.tsx` +
`SupportRequestDialog.tsx`, a 5th tab beside Users/Roles/AI usage/Announce):
desktop table / mobile cards like `UsersTab`, with type + category filter
selects. A paperclip marks a request carrying a screenshot, in a WARNING tone
when `attachment === "FAILED"` — the submitter was told the upload failed, so
their message may still refer to an image that is not there, and the detail
dialog repeats that as a banner. The screenshot is fetched as a Blob through the
authenticated API client and rendered from an object URL (revoked on unmount),
which is why `img-src` carries `blob:`. `content` is rendered as plain text:
never `dangerouslySetInnerHTML`, never auto-linkified.

## Admin — Roadmap — `GET /admin/roadmap` · `POST` · `PATCH /:id` · `DELETE /:id` · `POST /admin/roadmap/reorder`

Management half of the roadmap (design notes: header of `admin-roadmap.service.ts`). All five sit on
`AdminController`, so they inherit its class-level `JwtAuthGuard` +
`AdminGuard` — a non-admin gets **404**, matching the existence-hiding rule.
The user-facing `GET /roadmap` is a separate, JwtAuthGuard-only controller
that a spec pins to that single read, so no write can reach a non-admin.

- `GET /admin/roadmap` → `AdminRoadmapItemDto[]`, plain array. Every
  **non-deleted** item, published or not, in the same order the user-facing
  read uses (`roadmapOrderBy()` — `sortOrder ASC`, tie-broken on
  `createdAt ASC`). The DTO is the user-facing `RoadmapItemDto` plus
  `sortOrder`, `isPublished`, `createdAt`, `updatedAt`.
- `POST /admin/roadmap` → the created item. Body is **nested per language**:
  `{ en: { title, description?, timeLabel? }, zhTW?: {...}, isPublished? }`.
  `en` required, `zhTW` optional, `isPublished` defaults to **false** so a new
  item is a draft until it is explicitly published. Inside a variant **only
  `title` is required** — `description` and `timeLabel` are independently
  optional and blank collapses to `null`, so a bare headline is a valid entry
  and a zh-TW variant may translate the title while the body stays English. New items are appended
  (`sortOrder = max + 1`). Creating past the **200-item ceiling** is a `400`
  with `errorCode: "ROADMAP_FULL"`: the ceiling binds here rather than only on
  the read, because past it the timeline would silently drop entries and
  reorder would become permanently impossible (the full id set would trip
  `@ArrayMaxSize`). Soft-deleted rows do not consume a slot, so deleting
  always frees space. Note the gate prevents *reaching* capacity through the
  API; it does not repair a table already over it (a lowered constant, a
  direct SQL insert), where reorder stays unusable until rows are deleted.
- `PATCH /admin/roadmap/:id` → the updated item. Partial, and the three states
  of `zhTW` are **distinct on purpose**:

| `zhTW` | Meaning |
|---|---|
| omitted | leave the stored translation alone |
| an object | replace it wholesale |
| `null` | **clear it** |

  Clearing needs its own spelling because a variant still requires its own
  `title` — a blank title is a 400, not a "remove this" instruction. `isPublished: false` is a real value, never read as
  absent (that is the unpublish path), and an explicit `null` on `en` or
  `isPublished` is a **400**, never silently treated as absent.
  **`en` replaces wholesale too**, which has one destructive consequence worth
  knowing: a PATCH sending `en` WITHOUT `timeLabel` clears the English time
  label. Send the whole variant as it should end up.
- `DELETE /admin/roadmap/:id` → **204**, no body. Soft-delete
  (convention #13). An already-deleted item is a 404, same as one that never
  existed.
- `POST /admin/roadmap/reorder` — body `{ ids: string[] }`, the **whole**
  ordering rather than a delta. **201** (Nest's POST default) with the fresh
  `AdminRoadmapItemDto[]`, so the client resyncs in one round trip.
  - The id set must match the live non-deleted set **exactly**. A missing id
    would silently drop an item out of the order; an extra or duplicated one
    means the caller is working from a list that no longer exists. Both are
    the same mistake — a stale tab — and both are
    **`400` with `errorCode: "ROADMAP_REORDER_STALE"`**, writing nothing.
  - **Client recovery**: on that code, invalidate + refetch the roadmap query
    and tell the admin the list changed elsewhere. Never fail silently, and
    never retry the same body.
  - A soft-deleted row keeps its old `sortOrder`, so renumbering the live rows
    can collide with a tombstone's value. Harmless — `sortOrder` is not unique
    and every read filters `deletedAt: null` — and covered by an integration
    spec so nobody "fixes" it into a unique index.

**Text handling.** Every field is trimmed before validation (`@IsNotEmpty`
alone accepts `"   "`), capped by `@MaxLength` from
`src/roadmap/roadmap.constants.ts`, and checked by `@IsStorableText` — a NUL
byte or an unpaired surrogate is length-valid but aborts the Postgres INSERT,
so without it an odd paste is a 500 instead of a 400. Blank optional input is
normalised to `null`, and a **DB CHECK constraint**
(`roadmap_items_blank_is_null_check`, registered in
`prisma/partial-index-guard.sql`) makes that stick even if a future writer
skips the service.

**Admin console composition**: a sixth tab, `admin/src/components/RoadmapTab.tsx`
— every item in timeline order with its time label, title, a
**Published/Draft badge**, a **missing-中文 marker**, edit/delete and up/down
reorder buttons. The publish switch lives in the form dialog rather than the
row, so publishing is a deliberate save and not a stray click.
`RoadmapFormDialog.tsx` puts an `en` / `中文` `Segmented` over the three text
fields; a Chinese variant needs only a **title**, and clearing all its fields
is what sends `zhTW: null`. The **missing-中文 marker keys off `titleZhTw`
alone** for the same reason: a Chinese title over an English body is a
deliberate half-translated entry, not an untranslated one.

Two client rules that are load-bearing rather than polish:

- **Switch on `errorCode`, never on `error.message`** — via the shared
  `apiErrorCode()` helper (`roadmapErrors.ts`). The server's text is
  English-only and not written for display. A hand-written property access
  here (`error.data.errorCode`, a property `ApiError` does not have)
  type-checks, returns `undefined` forever, and silently disables the whole
  recovery path.
- **Reorder is blocked while the list is refetching.** A second click in that
  window computes a swap from stale indices and produces an id set that still
  MATCHES the live set — so the server accepts it, the stale order wins, and
  `ROADMAP_REORDER_STALE` never fires (the guard checks set membership, not
  order).

## Admin — Data health — `GET /admin/data-health/unreconciled-closes`

Read-only list of **provisional stock closes the provider never replaced** with
its settled bar (`DECISIONS.md` ADR-76), guarded by `JwtAuthGuard` +
`AdminGuard` like every `/admin` route. A provisional close is our own
post-session live price; the backfill overwrites it (and clears
`isProvisional`) when the real close lands. A row still provisional after the
threshold means the provider is not going to publish that bar, so the symbol
probably has a problem worth checking.

- `GET /admin/data-health/unreconciled-closes?page=&pageSize=` →
  `{ thresholdDays, data, pagination }`, `pageSize` capped at 200. **Newest
  trading day first**: a permanently-missing day stays on the list forever, so
  oldest-first would bury a newly broken symbol behind that backlog.
  - `thresholdDays` — a row is listed once its `date` is MORE than this many
    days before today (UTC). Currently 7. One rule shared with the sweep's log
    alarm (`provisional-close.rules.ts`), so the log and the screen always agree.
  - Row shape: `{ ticker, date, close, currency, positionCount, isBenchmark }`.
    `ticker` is the history key (the canonical symbol, e.g. `"2828.HK"`);
    `date` is the UTC trading day `"YYYY-MM-DD"`; `close` is a decimal string
    in `currency`; `positionCount` counts non-deleted STOCK positions (any user,
    open or closed) whose history key is this one — `0` is a genuine zero, e.g.
    a benchmark nobody holds; `isBenchmark` marks the whitelist every chart's
    comparison line reads.
- **No table of its own**: rows are read straight from `stock_price_history`
  (partial index `idx_stock_price_provisional`), so a row leaves the list by
  itself the moment the settled close arrives. Nothing to acknowledge or
  dismiss, hence no write routes.

**Admin console composition** (`admin/src/components/DataHealthTab.tsx`, the
7th tab): a one-paragraph explanation carrying `thresholdDays`, then the
desktop table / mobile cards pattern. "Waiting" is whole days from the trading
day's UTC midnight to the query's fetch time (`dataUpdatedAt`, not re-read on
each render). The price is public market data, so it is `keepVisible` under the
amount-masking toggle.

## Broker Sync (`/broker-sync/*`)

Two controllers split the trust boundary (`DECISIONS.md` ADR-85, ADR-86). When `BROKER_CREDENTIAL_ENCRYPTION_KEY` is missing or malformed, connection and sync routes return `503 BROKER_SYNC_NOT_CONFIGURED`.

- **Connection management (`BrokerConnectionController`, JWT-only — never accepts API tokens)**:
  - `GET /broker-sync/connections` — list masked connection statuses for all supported brokers (`IBKR`, `FUTU`). Each entry includes `provider`, `tokenLast4`, `flexQueryId` (nullable), and `providerConfig` (non-secret metadata for Futu: `publicKeyPem`, `authorizedAccounts`, `selectedAccountIds`, `defaultCashLogCurrency`).
  - `GET /broker-sync/connections/ibkr` — masked status (`tokenLast4`, never the raw token).
  - `PUT /broker-sync/connections/ibkr` — create or update the encrypted token, Flex Query ID, `reportTimezone` (default `America/New_York`), `autoSyncEnabled`, and `autoApproveEnabled` (default `false`; auto-imports valid synced entries without review, leaving items with validation errors or `CURRENCY_UNCONFIRMED` in `PENDING`).
  - `POST /broker-sync/connections/ibkr/test` — validate supplied or saved credentials without saving (`UserThrottlerGuard`: 3/60s, 15/15m). Returns `422` for `TOKEN_EXPIRED` / `INVALID_QUERY_ID` / `STATEMENT_NOT_AVAILABLE` (never `401`, which the web app treats as an expired JWT), `429` for `RATE_LIMITED`, `503` for upstream failures. Tests a 7-day window ending on the latest completed weekday in `America/New_York`.
  - `DELETE /broker-sync/connections/ibkr` — `204 No Content`.
  - `GET /broker-sync/connections/futu` — masked status (`tokenLast4` from `appKey`, never the AppKey or private key).
  - `POST /broker-sync/connections/futu/generate-keypair` — generate an Ed25519 keypair (`{ publicKeyPem, privateKeyPem }`) for Futu Console setup without storing it (`UserThrottlerGuard`: 5/60s, 30/15m).
  - `PUT /broker-sync/connections/futu` — create or update the encrypted `{ appKey, privateKeyPem }`, `selectedAccountIds` (optional `account_id_str` subset; empty syncs all), `defaultCashLogCurrency` (default `HKD`), `reportTimezone` (default `Asia/Hong_Kong`), `autoSyncEnabled`, and `autoApproveEnabled` (default `false`). Returns `422 INVALID_PRIVATE_KEY` for malformed keys.
  - `POST /broker-sync/connections/futu/test` — validate supplied or saved credentials without saving (`UserThrottlerGuard`: 3/60s, 15/15m). Returns `{ ok: true, accounts }` (never exposes card numbers). Returns `422` for `TOKEN_EXPIRED` / `INSUFFICIENT_PERMISSION` / `INVALID_PRIVATE_KEY` / `NO_AUTHORIZED_ACCOUNTS` (never `401`), `429` for `RATE_LIMITED`, `503` for upstream failures.
  - `DELETE /broker-sync/connections/futu` — `204 No Content`.
- **Sync and inbox (`BrokerSyncController`, `JwtOrApiTokenGuard` + handler-level `@AllowApiToken('broker:sync')`)**:
  - `POST /broker-sync/ibkr/sync` — `202 Accepted`, starts an async `RUNNING` run (`UserThrottlerGuard`: 3/60s, 15/15m). Pass both `fromDate` and `toDate` (`YYYY-MM-DD`, UTC, up to 5 years back) for a bulk period sync (auto-chunked at 365 days). Omitting dates requires a prior successful sync (`400 INITIAL_SYNC_RANGE_REQUIRED` when `lastSyncCursorDate` is `null`) and runs `[lastSyncCursorDate, latestSettledIbkrDay]` (latest completed weekday in `America/New_York`). Returns `409 SYNC_ALREADY_RUNNING` if a run is active.
  - `POST /broker-sync/futu/sync` — same contract as IBKR sync (accepts only `{ fromDate?, toDate? }` — `forbidNonWhitelisted`), auto-chunked at 90 days; incremental sync runs `[lastSyncCursorDate, todayUtc]`.
  - `GET /broker-sync/runs?provider=&page=&pageSize=` — newest first; optional `provider` (`IBKR` | `FUTU`); each row includes `provider`, `autoApprovedCount`, `errorCode`, and sanitized `errorDetail` (`null` while `RUNNING` or `COMPLETED`). `pageSize` default 20, max 100. Run counts stay `null` while `RUNNING` (convention 14).
  - `GET /broker-sync/pending?provider=&status=&recordKind=&syncRunId=&hasErrors=&page=&pageSize=` — newest first; optional `provider` (`IBKR` | `FUTU`); each row includes `provider`. `pageSize` default 50, max 100. `rawPayload` is allowlist-sanitized (never contains Futu card numbers, keys, or tokens); `draftPayload` holds decimal strings (with optional `assetType: 'STOCK' | 'CRYPTO'` on `TRADE` drafts). `hasErrors` parses raw `"true"` / `"false"` strings before implicit conversion.
  - `PATCH /broker-sync/pending/:id` — updates editable `draft` fields and/or `targetMode` / `targetPositionId` on a `PENDING` item and re-validates live. Passing `draft.currency` (even unchanged) on a `CASHFLOW` or `DIVIDEND` row confirms and clears `CURRENCY_UNCONFIRMED`; otherwise it is preserved. Pass `null` to clear `draft.remarks` or `targetPositionId`. Returns `409 ITEM_NOT_PENDING` if no longer pending.
  - `POST /broker-sync/pending/approve` — `{ ids }` (1–200 UUIDs; `UserThrottlerGuard`: 10/60s, 60/15m). All-or-nothing live re-validation (`400 ITEM_VALIDATION_FAILED`), atomic claim (`409 ITEM_NOT_PENDING` / `TARGET_POSITION_GONE`), single `$transaction` via write hooks. Returns `{ approvedCount, createdPositionCount }`. Supports `TRADE` drafts with `assetType: 'CRYPTO'` (validated via `INVALID_CRYPTO_SYMBOL`).
  - `POST /broker-sync/pending/dismiss` — `{ ids }` (1–200 UUIDs). Returns `{ dismissedCount }`. Dismissed rows keep their `(connectionId, externalId)` dedup key.
  - `POST /broker-sync/pending/:id/restore` — moves a `DISMISSED` item back to `PENDING` and re-validates live.
- **Additional Futu error and validation codes**:
  - Connection/sync errors: `INSUFFICIENT_PERMISSION`, `INVALID_PRIVATE_KEY`, `NO_AUTHORIZED_ACCOUNTS` (HTTP `422` on `/test`).
  - Pending item validation errors: `INVALID_CRYPTO_SYMBOL` (unknown/unmapped crypto symbol), `CURRENCY_UNCONFIRMED` (Futu cash log/dividend whose currency is inferred and must be explicitly confirmed via `PATCH` before approval).

## Shared web building blocks

- **`DataPagination`** — numbered pages + first/prev/next/last + rows-per-page selector;
  shared by the closed-positions, transactions, cashflows, and FX-conversions tabs.
- **`AmountCurrencyField`** — `DecimalInput` fused with a Radix-popup currency picker (never
  a native dropdown); used by both recurring form dialogs.
- **`src/utils/recurringDisplay.ts`** — the SSOT for frequency + end-condition +
  schedule-interval labels on BOTH recurring pages (structural `RecurringScheduleLike` +
  `scheduleSubLabel`), so the desktop tables and mobile cards never drift.
