# TODO

## Stock exchange selection redesign (deferred)

Replace free-text `exchange` field on positions with a structured, Finnhub-assisted flow — while keeping the app's data model decoupled from Finnhub.

**Context:** Finnhub has no separate "exchange" entity — each listing is a globally unique symbol with the exchange encoded as a suffix (`AAPL`, `AAPL.MX`, `2330.TW`). Same underlying instrument on different exchanges = different symbols (e.g. `TSM` on NYSE vs `2330.TW` on Taiwan). So we can't ask Finnhub "list all exchanges for symbol X"; we'd need `/search?q=...` which returns a flat list of matches across suffixes.

**Desired behavior in Add Position dialog (stock):**
- User types a symbol → we call Finnhub `/search` (or similar) and collect candidate listings.
- If exactly one candidate: show the exchange name, non-editable.
- If multiple candidates: show a dropdown.
- Currency auto-fills from the chosen listing; if derivation fails, fall back to last user choice (device-level preference), then to base currency.
- The resolved listing is what the price-refresh service uses when querying Finnhub.

**Data model decisions to make:**
- How do we persist the user's choice without hard-coupling to Finnhub? Options: keep `exchange` as an app-defined enum/string + store the resolved Finnhub ticker symbol separately; or keep just the resolved symbol and derive exchange for display.
- Migration strategy for existing positions with free-text `exchange` (nullable backfill? best-effort via Finnhub? drop the old column?).
- Currency derivation source (per-result `profile2` call, hardcoded exchange→currency map, or selected-only lookup).

**Out of scope for the current change** — only items 4 (crypto=USD) and 5 (edit-dialog exchange read-only) were done.
