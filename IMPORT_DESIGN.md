# Import Data — Technical Design (approved)

End-to-end design for importing existing transaction history into R Trading
Journal from spreadsheets. Two user-facing routes — **CSV import** and **AI
import** — converging on one server-side pipeline. Progress tracker: `.agents/temp/import-data-feature.md`. See
§2 ("Why the session lives on the server") for the rejected designs.

Build order: backend CSV route first (this is the part implemented first),
then frontend CSV UI, then the AI route. The session/preview/commit machinery
is shared by both routes by design, so the AI route adds an *input filler*,
not a second pipeline.

---

## 1. Architecture overview

> **W2 update (2026-06-14, limiter lanes: `MARKET_DATA.md`):** symbol
> resolution moved OFF the upload request into an **async validate worker**. The
> CSV upload now returns **202** with a `VALIDATING` session; parse + validate +
> resolve run in the background (rate-limit-aware, waiting on the Finnhub
> `priority` lane up to 24h), then the session flips to `AWAITING_CONFIRMATION`
> (preview ready) or `VALIDATION_FAILED`. The raw CSV is persisted in a side
> table for the worker; a partial unique index enforces single-WIP. Read §7 / §9
> and the ADR amendment for the current contract — the "(sync)" preview below is
> the superseded W1 shape.

```
CSV route:  csvText ──► CSV parser ──► canonical rows ─┐
                                                       ├─► validator ─► symbol
AI route:   file+prompt ─► AI agent (later) ───────────┘   resolution ─► staged
                                                            ImportSession
                                                                 │ validate (async, W2)
                                                          user confirms
                                                                 │ commit (async)
                                              write-hook pipeline in one $transaction
                                                                 │
                                                  notification (success / failure)
```

Two non-negotiable seams:

1. **Convergence happens on canonical rows, not on CSV text.** The AI route
   will *fill a session with canonical rows*; it never produces a CSV that is
   re-parsed. One validator, one preview shape, one commit path.
2. **Commit composes the existing write hooks** (`applyTransactionToBalance`,
   `recomputePositionDenormalized`, `evictNavSnapshotsFrom`) inside one
   `$transaction` — imported data is indistinguishable from manually entered
   data. No raw-row fast path, ever.

## 2. ImportSession (Prisma)

```prisma
enum ImportSource            { CSV AI }
enum ImportPositionMatching  { MERGE CREATE_NEW }
// W2: + VALIDATING + VALIDATION_FAILED (async-validation lifecycle).
enum ImportSessionStatus     { AWAITING_CONFIRMATION COMMITTING COMMITTED FAILED DISCARDED VALIDATING VALIDATION_FAILED }

model ImportSession {
  id               String                  @id @default(uuid())
  userId           String
  portfolioId      String
  source           ImportSource
  status           ImportSessionStatus     @default(AWAITING_CONFIRMATION)
  timezone         String                  // IANA, canonicalised on write
  positionMatching ImportPositionMatching
  rows             Json                    // canonical rows incl. per-row errors (§4)
  symbols          Json                    // per-symbol resolution outcomes (§6)
  totalRows        Int
  errorCount       Int                     // rows with ≥1 error; commit requires 0
  committedCount   Int?                    // transactions created (set on COMMITTED)
  failureReason    String?                 // set on FAILED — machine code, not prose
  expiresAt        DateTime                // uncommitted sessions are GC'd past this
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
  user             User @relation(...)
  @@index([userId, createdAt(sort: Desc)])
  @@map("import_sessions")
}
```

- **Status machine**: `AWAITING_CONFIRMATION → COMMITTING → COMMITTED | FAILED`;
  `AWAITING_CONFIRMATION → DISCARDED` (user discard). The
  `AWAITING_CONFIRMATION → COMMITTING` edge is a **conditional `updateMany`**
  (`where: { id, userId, status: AWAITING_CONFIRMATION }`) — this single atomic
  update is the exactly-once commit lock; a concurrent/repeat commit call
  matches 0 rows and gets 409.
- **Why the session lives on the server (rejected designs):** (a) a *stateless*
  preview/commit, where the client sends the rows again on confirm — the preview
  could differ from what is committed, there is no natural idempotency, it does
  not fit an async commit, and the AI route cannot be stateless at all; (b) a
  *synchronous* commit — a large import can hit proxy/HTTP timeouts, and the
  completion notification was wanted anyway. Single-WIP (one non-terminal
  session per user) is a partial unique index; it is registered in
  `partial-index-guard.sql` (see the AGENTS.md reminder on partial indexes). The
  first design had a synchronous preview; the W2 async-validation lifecycle
  replaced it.
- `rows`/`symbols` as JSONB: at the 5,000-row cap this is ≤ a few MB — a child
  table adds nothing (rows are never queried individually).
- No `deletedAt`: sessions are workflow state, not user content. Expired
  uncommitted sessions are hard-deleted by the cleanup cron (the documented
  internal-cleanup exception to the soft-delete policy). COMMITTED / FAILED
  sessions are kept (audit + "what did my last import do").
- AI route (source=AI) reuses this model with a new non-terminal status
  `AI_CHATTING` (covered by the single-WIP partial unique index — no index change)
  and two child tables FK'd to the session (cascade-deleted on discard / GC):
  `ImportChatMessage` (the conversation — `role` / `content` / `seq`) and
  `ImportChatFile` (each uploaded file's CONVERTED plain text — `text` is a cold
  column, never pulled on display reads, mirroring `ImportSessionUpload.csvText`).
  `rows`/`symbols` stay empty and `positionMatching` is an unused placeholder until
  structured extraction lands (A1). See §10.

## 3. CSV file contract (user-facing)

- UTF-8 (BOM tolerated), comma-separated, quoted fields per RFC 4180
  (parser: `csv-parse`). First row is the header.
- Headers (case-insensitive): required `date, symbol, quantity, price`;
  optional `currency, direction, assetType, fees, remarks`
  (`transaction_cost` / `transactionCost` accepted as aliases for `fees`;
  `side` for `direction`).
  **The app's own export** (`src/export/`) is known by its header
  **`date (UTC)`** (`common/utc-date-header.ts`). Only such a file also reads
  `transactionType` as `direction` (`EXPORT_HEADER_ALIASES`): in a broker file a
  "Transaction Type" column can say "Bought" or "Dividend Reinvest", so there it
  stays an ignored column.
  Unrecognised columns are **dropped** (ignored) and surfaced as a non-fatal
  "ignored columns" note in the preview — they never fail the upload (broker
  exports routinely carry extra columns). A misspelled REQUIRED column still
  surfaces (its required field is then absent → `MISSING_REQUIRED_COLUMN`); a
  duplicate canonical column is still a file-level error.
- `date`: `YYYY-MM-DD` or `YYYY-MM-DD HH:mm[:ss]` ONLY. Interpreted in the
  import timezone, or in UTC under a `date (UTC)` header (§5). Ambiguous
  formats (e.g. `03/04/2025`) are rejected.
- `quantity`: decimal, non-zero. Negative = SELL when no `direction` column.
- `direction`: `buy`/`long` | `sell`/`short` (case-insensitive). When present it
  decides the type. `sell`/`short` accept a negative quantity (the sign agrees);
  a `buy`/`long` with a negative quantity is a contradiction → row error
  (`DIRECTION_SIGN_CONFLICT`). In an exported file the column is
  `transactionType`: `BUY` / `SELL` import, `DIVIDEND` / `OTHERS` are rejected
  per row (`INVALID_DIRECTION`).
- `price` ≥ 0, `fees` ≥ 0 (default `0`), `currency` ∈ `SUPPORTED_CURRENCIES`
  (default `USD`), `assetType` `stock` | `crypto` (default `stock`).
  **Pence tokens**: `GBX` (any casing) or the exact-case `GBp` are accepted as
  an explicit London pence declaration — the row stages as `GBP` with `price` +
  `fees` divided by 100 exactly once at the parse boundary (exact Decimal
  division; `common/pence-quote.ts`), so the preview shows real pounds.
  All-caps `GBP` always means pounds (uppercased, `GBp` is indistinguishable
  from it — a pence file mislabelled `GBP` stages unscaled; the preview is the
  human catch). The AI-extraction prompt instructs the model to pass pence
  through verbatim and emit the casing-robust `GBX` marker, never `GBp`.
  `custom` (a real asset type, ADR-51) is **rejected with its own row error**
  `CUSTOM_ASSET_IMPORT_UNSUPPORTED` — never silently defaulted to `stock`
  (which would run symbol resolution against a free-text ticker) and never
  the generic invalid-type error (import support is deferred indefinitely —
  manual holdings are few by nature and are added via the add-position dialog).
- Upload: **`multipart/form-data`** — a `file` part plus `timezone` +
  `positionMatching` fields (`@fastify/multipart`, registered in `main.ts`).
  Limits: file ≤ **10 MiB** (rejected at the transport layer before buffering)
  and ≤ **20,000** data rows (rejected by the parser); either → 413. The sample
  CSV + guideline text are frontend-owned static assets — no backend endpoint.

## 4. Canonical row (the convergence shape)

```ts
interface ImportRowStaged {
  rowNumber: number;                  // 1-based data row (header excluded)
  date: string;                       // resolved ISO instant (UTC)
  symbol: string;                     // uppercased, as provided
  assetType: 'STOCK' | 'CRYPTO';
  type: 'BUY' | 'SELL';
  quantity: string;                   // positive decimal string
  price: string;                      // decimal string
  fees: string;                       // decimal string
  currency: string;
  remarks: string | null;
  errors: { code: string; field?: string }[];  // empty = clean row
}
```

Wire values follow the decimal-string contract (conv. #9); error `code`s are
machine codes (i18n happens in the frontend, conv. #15). v1 imports BUY/SELL
only — DIVIDEND/OTHERS stay manual entry.

## 5. Timezone semantics

The user picks an IANA timezone per import (frontend defaults it to the
journal timezone). Rows with a time component are combined date+time in that
zone. **Date-only rows are anchored at 12:00 in that zone**: noon keeps the
local calendar date and the UTC calendar date identical for every offset
within ±12 (only +13/+14 islands shift — accepted residual), so the
transaction lands on the user's intended NAV day and date-FX day (ADR-20/21).
Rows dated in the future (row instant > now) are rejected per-row — protects
the NAV future-cutoff invariant.

**Exception — a `date (UTC)` file** (the app's own export): its dates are read
in **UTC** whatever zone the user picked (`ParsedCsv.datesAreUtc`; a date-only
row anchors at 12:00 UTC). The file says its own zone, so a re-import cannot
pick the wrong one. The session keeps the picked zone, so the preview shows
the same moments in that zone. The AI route keeps the rule only if the model
writes the `date (UTC)` header back; its prompt tells it to, and never to
convert times itself.

## 6. Symbol resolution (at preview time)

Per distinct `(symbol, assetType, currency)` group:

- **STOCK** (currency-aware): the row's **currency is a matching criterion**, not
  just a label — a symbol resolves only to an asset whose **`Exchange.currency`**
  matches (Exchange.currency is authoritative; `StockAsset.currency` is a nullable
  reference copy). This blocks mis-tagged data such as a US/USD stock imported as
  HKD. Resolution: (1) the `StockAsset` master first — **exact OR suffix-less
  variants in one query**, so a suffix-less input resolves to the suffixed asset
  (`2800` + HKD → `2800.HK`, the only `2800` listed in HKD) and re-imports make
  zero provider calls; (2) on no local currency-match, fall back to
  `MarketDataService.searchStockSymbols(symbol)` (Redis 24h cache,
  Finnhub-rate-limited), filtered to the same currency (an exact
  `canonicalSymbol`/`displaySymbol` match, or a suffix-less base match). A
  currency-matching hit yields `canonicalSymbol` + `exchangeId` + exchange name.
  A symbol that exists **only in another currency** → `STOCK_CURRENCY_MISMATCH`
  (per-row; the staged symbol carries `actualCurrency` so the UI can name both);
  a symbol found **nowhere** → `INVALID_STOCK_SYMBOL`. A Finnhub 503 fails the
  whole upload as retryable `FINNHUB_RATE_LIMITED` (no session created).
  **Accepted residual:** a currency mismatch falls through to a (rate-limit-aware)
  provider search before concluding, since a local wrong-currency hit is "no
  match" and the right-currency listing might exist at the provider but not yet
  be cached — so each mismatched group costs one search. Mismatches are rare user
  errors, so this is acceptable. Stocks listed only on an exchange whose currency
  is **not** in `SUPPORTED_CURRENCIES` become unimportable (the user can't declare
  that currency) — strictly more correct than the old silent mis-tag.

  **Scaling note (accepted risk):** the row cap bounds rows, not distinct
  symbols. A migration with many new tickers on a cold cache makes that many
  sequential rate-limited Finnhub calls and can trip the limiter mid-preview.
  Distinct-group dedup + the StockAsset-first path blunt this; the master-table
  short-circuit means the *common* re-import / top-up case makes zero provider
  calls. To make that short-circuit hit broadly, **`searchStockSymbols` now
  writes every resolved listing through to `StockAsset`** (create-only, on a
  Redis cache miss — amendment), so a symbol resolved once by *any*
  search (the add-position picker included) is DB-resident thereafter; a planned
  bulk-population of all major symbols will make provider calls rare in steady
  state. A genuinely-fresh first import of many never-before-seen tickers
  remains the worst case and is allowed to fail-and-retry rather than partially
  succeed (preview is all-or-nothing so the staged session stays consistent).
- **CRYPTO**: `CryptoAsset` lookup by `symbol` (UNIQUE, ADR-23) + required
  coingecko `CryptoProviderMapping` — else `UNKNOWN_CRYPTO_SYMBOL` /
  `CRYPTO_ASSET_NOT_PRICEABLE`.
- **Merge target** (when `positionMatching: MERGE`): newest open position
  (`deletedAt: null`) of the same portfolio matching resolved identity
  (STOCK: `canonicalSymbol`, with ticker fallback for legacy rows; CRYPTO:
  `cryptoAssetId`) **and the same currency** (position currency is
  immutable). Multiple matches → newest `lastTransactionDate` (nulls last,
  `createdAt` tiebreak). No match (or `CREATE_NEW`) → the group creates a
  position.

Outcomes are staged on the session (`symbols` JSON) and shown in the preview
("AAPL — will be added to your existing open position"):

```ts
interface ImportSymbolStaged {
  symbol: string; assetType: 'STOCK'|'CRYPTO'; currency: string;
  action: 'MERGE' | 'CREATE';
  positionId?: string;                                  // MERGE
  canonicalSymbol?: string; exchangeId?: string;        // STOCK
  exchangeName?: string;
  actualCurrency?: string;                              // STOCK_CURRENCY_MISMATCH only
  cryptoAssetId?: string;                               // CRYPTO
  rowCount: number;
}
```

## 7. Endpoints

| Endpoint | Behaviour |
|---|---|
| `POST /import/csv` | **`multipart/form-data`**: a `file` part + `timezone` + `positionMatching` fields. Sync parse → validate → resolve → create session → return session preview (rows capped — §7 note). File-level failures (missing-required / duplicate column, malformed CSV, >20,000 rows, >10 MiB, Finnhub 503) → 4xx/413/503, **no session created** (an unrecognised column is NOT one of these — it is dropped and noted, §3). Row-level errors DO create a session; failed rows are shown in the preview and **skipped** at commit. |
| `GET /import/sessions/latest` | `{ session: SessionPreview \| null }` — newest session in an **actionable** state (`AWAITING_CONFIRMATION` or `COMMITTING`), so re-entry restores an in-flight import but does NOT resurface a finished (COMMITTED/FAILED) or DISCARDED one as a stale screen. A user with only terminal sessions gets `null` → fresh upload. (The result of a just-finished commit reaches the user through the bell notification, not this endpoint.) |
| `GET /import/sessions/:id` | Full session preview (also the commit-progress poll target). |
| `POST /import/sessions/:id/commit` | Conditional `AWAITING_CONFIRMATION → COMMITTING`. **Skips failed rows**, commits the clean ones. Returns **202** `{ status: 'COMMITTING' }`; work continues in background. Wrong state → 409; **no valid rows at all** → 422 `IMPORT_NO_VALID_ROWS`. |
| `POST /import/sessions/:id/discard` | `AWAITING_CONFIRMATION → DISCARDED`. |

**Preview is capped** (§7): the response `rows[]` carries at most 500 rows —
every failed row first (so the user focuses on what to fix), then valid rows
filling the remainder. The full row set stays on the session (`rows` JSONB) for
the commit and never crosses the wire. `totalRows` / `errorCount` give the true
totals for the summary line.

All under `JwtAuthGuard`; every query is `userId`-scoped; cross-tenant probes
get 404 (project convention).

## 8. Async commit worker

In-process fire-and-forget after the 202 (no queue infra at ~100-user scale;
the conditional status transition is the claim, same spirit as the
backfill claim in `BackfillService.processBatch`). Steps, inside **one `$transaction` with a raised timeout**
(Prisma's default 5s is too small for thousands of rows):

**Failed rows are skipped** — only rows with no errors are committed (the
"skip failed, continue" flow). The 202 is gated solely on there being ≥1 valid
row (else 422 `IMPORT_NO_VALID_ROWS`). Steps (a **batch path** whose write count
is independent of row count):

1. Group the **clean** rows by `(symbol, assetType, currency)`.
2. Per group: re-verify the staged merge target still exists & is live
   (vanished → throw, whole import FAILED with `MERGE_TARGET_GONE` — strict,
   never silently re-resolve what the user previewed); or create the position
   (`entryDate` = earliest row date, identity fields from staged resolution).
   `exitDate` is left **null** even when the imported rows net the position to
   flat — closed-ness derives from `currentQuantity == 0` via
   `recomputePositionDenormalized` (step 4), exactly as for manual entry; never
   fabricate an exit date from the last sell row.
3. `createMany` all transactions across groups (BUY/SELL: `quantity`/`price`
   set, `amount: 0`), then **one netted Balance update per currency** via
   `applyTransactionsToBalance` (sums `transactionCashEffect` in memory — not
   one write per row).
4. `recomputePositionDenormalized` **once per position** (the replay is
   full-history; per-row would be O(n²)).
5. `evictNavSnapshotsFrom(earliestAffectedDay(all row dates))` once.

After the transaction commits (all best-effort, non-fatal, mirroring
`PositionsService.create`): stock live-price prime + `registerFromPosition`,
crypto `primeCacheForAsset`, `backfillService.primeKey` per **newly-created**
symbol (merged positions were primed at their own creation).
Finally: set `COMMITTED` (+`committedCount` = clean rows imported) or `FAILED`
(+`failureReason`), and create the in-app notification via
`NotificationsService.createForUser` (success body reports imported + skipped
counts)
— title/body rendered in the user's `preferredLanguage` at creation (same
pattern as other notification producers, template like `mail/templates/`), `url: '/import'`. (The `/import`
route does not render until the W1 frontend phase ships; in the backend-only
phases the link is inert — acceptable pre-alpha, when the only tester is the
owner.)

Crash residual (**resolved in W2**): a process death mid-commit leaves the
session `COMMITTING` (the $transaction itself rolls back — no partial data). The
W2 **boot sweep** (`ImportCleanupService.onApplicationBootstrap`) now flips
orphaned `COMMITTING → FAILED` (`COMMIT_INTERRUPTED`) and `VALIDATING →
VALIDATION_FAILED` (`VALIDATION_INTERRUPTED`) — it runs before the HTTP server
listens, so nothing is in flight.

Negative cash is **allowed** (v1 stance): imported BUYs reduce Balance like
any transaction; the user adds historical deposits afterwards. Frontend copy
must warn about this.

## 9. Cleanup

- **Boot sweep** (`onApplicationBootstrap`): reconcile sessions orphaned by a
  restart — `VALIDATING → VALIDATION_FAILED`, `COMMITTING → FAILED` — and drop
  any stored CSV not tied to a still-`VALIDATING` session.
- **Daily cron**: hard-delete sessions past `expiresAt` (7 days) in any
  uncommitted non-audit state — `VALIDATING` / `AWAITING_CONFIRMATION` /
  `VALIDATION_FAILED` / `COMMITTING` / `DISCARDED` (the `VALIDATING`/`COMMITTING`
  inclusion is a backstop for a long-lived process whose worker was lost without
  a restart — their work is bounded ≪ 7d). `COMMITTED` is kept for audit;
  `FAILED` is kept too (sticky-until-discarded by design). The raw-CSV side rows
  cascade-delete with their session.

## 10. AI route (file-first; built incrementally)

The real flow (owner-clarified): **file-first**, reusing the CSV preview/commit.
1. User enters the AI import — nothing on the backend yet.
2. User attaches a **csv/xlsx** + an optional text instruction.
3. **Send** is the first backend hit → the `ImportSession(source: AI)` is persisted.
4. The file is converted to plain text server-side and sent to the LLM with the
   instruction. *(The extraction itself is a DEFERRED blackbox — better design later.)*
5. The LLM returns a **canonical CSV** (see A1 below; the first idea, structured rows
   that skip re-parsing, was dropped) which is re-parsed and re-validated by the
   SAME validate→preview→confirm pipeline as CSV. The user may further **chat to request modifications**, updating the preview.

- Same resume contract as CSV: an AI session is an `ImportSession(source: AI)` plus an
  `ImportChatMessage` table; re-entering resumes via `GET /import/sessions/latest`;
  explicit Discard starts over. Single-WIP is shared with CSV.
- Upload: multipart (`@fastify/multipart`), csv/xlsx. **xlsx→text conversion is BUILT**
  (`src/import/ai/file-to-text.ts` via `exceljs`; `npm run import:convert` dev CLI;
  see the header of `file-to-text.ts`) — standalone + tested; the model receives text, never binary. The
  converter is now also **wired to an authenticated upload path** (the M3 verification
  endpoint below) with the cheap untrusted-input guards in place (combined-2 MB cap,
  file-count cap, converted-output char cap as a decompression backstop); the deeper
  streaming/timeout hardening for fully-untrusted xlsx stays a tracked TODO.
- Agent: the OpenRouter LLM via the `llm/` module (now **DeepSeek V4 Flash** only) →
  a canonical CSV or an `ERROR:` refusal (A1 below); output always passes the same
  validator + resolution (prompt-injection containment).
- **Rejected for the LLM layer:** the `@openrouter/sdk` (its `chat.send` shape would tie
  the app to the vendor — the official `openai` SDK with a changed `baseURL` is the
  deliberate provider seam, and there is no multi-provider registry for one provider);
  a hardcoded list of *free* models (free ids drift — one stopped being free; the model
  set is a code allow-list in `llm.config.ts`); `response_format: json_schema` (see A1).
- **Status of pieces:** Milestone 1 (plain-chat pipe-proof, `GET /llm/models` +
  `POST /llm/chat`) shipped. Milestone 2: DeepSeek V4 Flash switch + the converter.
  **Milestone 3 (file-read verification — SHIPPED, now PERSISTED):** a **resumable, server-side**
  AI chat that proves the model can read & understand an uploaded file. It REUSES
  `ImportSession(source=AI, status=AI_CHATTING)` (single-WIP **shared with CSV**) + two child
  tables (`ImportChatMessage` = the conversation, `ImportChatFile` = each file's converted text).
  Endpoints: `POST /import/ai/sessions` (first message: multipart files[] + `payload` JSON
  `{ message }` → convert+store files, run the opening turn, persist), `POST /import/ai/sessions/
  :id/messages` (follow-up: JSON `{ message }` — the server already holds the files + history, no
  re-upload), `GET /import/ai/sessions/:id` (resume). The prompt is composed server-side by
  `buildFileChatMessages` (the embryo of the eventual `composeLlmMessages`): a SYSTEM message =
  framing + each file under a `### File: <name>` header, then the stored history, then the new
  question — so a caller cannot inject a `system` turn. **Resume** via the shared
  `GET /import/sessions/latest` (branch on `source==='AI'`); **"Start over"** via the shared
  `POST /import/sessions/:id/discard` (frees the stored file text).
  **A1 (SHIPPED, 2026-06-21) — structured extraction → preview → commit** (the model-output decision).
  The Q&A probe is now the real import: the model turns the messy file(s) into ONE **canonical CSV**
  (or an `ERROR:` refusal), which runs through the SHARED `validateCsvText` core (the exact CSV
  validate pipeline — re-parse, re-validate, re-resolve symbols) and stages a **preview** on the same
  session. Chosen over `response_format: json_schema` because a flash model's strict-JSON adherence
  over OpenRouter is unreliable, and the raw CSV plugs straight into `parseImportCsv`; the re-
  validation (not the output format) is the prompt-injection containment. The turn is **async**: the
  request persists the instruction, claims the new non-terminal status **`AI_EXTRACTING`**, returns,
  and a fire-and-forget worker (mirrors `ImportValidateService`) does model→validate→stage — so the
  user can LEAVE the page mid-turn. **Every user message re-extracts and REPLACES the preview** (no
  Q&A mode left); the raw CSV is never echoed to chat (the bubble is a short localized summary).
  A truncated reply (`finishReason=length`, output cap 300k) is NEVER parsed (loud "too large"
  bubble). The first-message `payload` carries `timezone` + `positionMatching` (drive the commit).
  **Preview/commit reuse:** the AI session DTO is a **superset** of `ImportSessionResponseDto`
  (+ files + messages) so the right pane reuses the same `ImportReview`; **Confirm** = the shared,
  source-blind `POST /import/sessions/:id/commit`. The W2 web split-view wiring is A2.
- The per-user monthly **cost** cap is enforced (ADR-44); a per-user **rate** cap was removed from
  the roadmap (2026-07-05) — this endpoint (full file text re-sent per turn + up to 300k output
  tokens) remains the heaviest AI surface.

## 11. Frontend (W1 — SHIPPED; CSV route)

Dedicated `/import` route (`src/components/import/`). The header "Import data"
action, `?action=import`, and the completion bell's `url:'/import'` all
navigate there. On entry it restores the latest actionable session
(`GET /import/sessions/latest`) so an in-flight import resumes; otherwise a
CSV/AI method **chooser** shows over a dimmed landing (the AI card is visible
but inert — A2). Picking CSV opens the wizard: **upload** (file-format guide +
a loud `assetType=crypto` warning + sample CSV download static asset +
timezone[default journal tz]/MERGE-CREATE options + dropzone with client-side
`.csv`/size checks) → synchronous **preview** (`ImportReview`: stats, per-row
errors with localized reason lines + row numbers, per-symbol MERGE/CREATE/
Unresolved cards, a skip-failed-rows gate, negative-cash callout, the 500-row
cap note) → confirm → **status** polling (`useImportSession` while COMMITTING)
→ committed/failed; completion also lands as a bell notification. A FAILED
commit offers a client-retained **"Try again"** (re-stage the kept file → fresh
preview); staged progress is only cleared on explicit replace / start-new.
**Desktop-only** with a mobile guard (owner decision — deliberately overrides
the responsive convention for this page, since reviewing tabular rows on a
phone is poor UX). The preview/confirm/status components are route-agnostic so
the AI route (A2) reuses them. Decimal-string contract end-to-end; all copy in
`en` + `zh-TW`. `import.latest` is pure server truth (staleTime 0, never
mutation-seeded) so a finished/discarded import never mis-restores.

## 12. Cross-session build phases

| Phase | Scope | Status |
|---|---|---|
| B1 | Spec (parent repo) | this commit |
| B2 | Backend: schema + migration + pure CSV parse/validate + tests | session 1 |
| B3 | Backend: ImportModule endpoints + symbol resolution + tests | session 1 |
| B4 | Backend: commit worker + notification + cleanup cron + contracts docs | session 1 |
| W1 | Web: CSV import UI (upload → preview → confirm → status) | **DONE** |
| A1 | Backend: AI route (multipart, xlsx, agent, chat persistence, caps) | **DONE** (M3 chat + A1 extraction → preview → commit) |
| A2 | Web: AI import chat page (split view + preview handoff + commit) | in progress |
