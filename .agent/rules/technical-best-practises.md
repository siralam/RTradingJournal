---
trigger: always_on
---

# Technical Best Practices (AI agent rules)

Guiding principles, not a bug log. Complements the root `AGENTS.md` conventions
and `frontend_conventions.md`.

## Principle: abstract around an invariant, not around look-alike code — and never force a caller that doesn't fit

There are **two** equal-and-opposite failures here, and most people only guard
against one:

1. **The wrong abstraction** — merging code that merely *looks* similar, so the
   shared piece grows flags/variants/overloads to keep fitting every caller, and
   a change for one caller forces you to crack open and re-shape the shared code.
2. **Stubborn duplication** — copy-pasting a genuine, shared *rule* so it can
   drift out of sync (one copy gets fixed, the others silently don't).

The goal is neither "always DRY" nor "always inline" — it is to extract the
*right* slice: the one underlying decision/invariant, and nothing more.

### What earns an abstraction

Extract when there is a **single underlying rule, decision, or invariant** that
should live in exactly one place — so a change to that rule is a one-place edit.
Abstract around the *decision*, not around incidental line-similarity. Code that
happens to look alike is not a reason to merge it; a shared invariant is.

A good extracted piece is:

- **Small and single-responsibility** — it does one thing.
- **Value-returning and caller-agnostic** — it hands back a value the caller
  composes (e.g. a filter object the caller attaches to whatever column), rather
  than owning the whole operation. The caller keeps control of *where/how* it
  applies.
- **Parameter-light** — if you find yourself adding `variant` / boolean flags so
  it fits more callers, that is the classic smell of a **wrong boundary**, not a
  more powerful abstraction.

### The litmus test (reversibility under change)

Before extracting, ask the question that actually predicts regret:

> **If requirement X changes for ONE caller, do I edit that one call site — or
> must I decompose / re-shape the shared abstraction (or bolt a flag onto it)?**

A correct abstraction keeps per-caller changes **local and structured**: adding a
new sortable column, changing pagination on a single endpoint, or tweaking one
caller's semantics should touch only that caller. If a *likely* per-caller change
forces you to open up the shared piece, the boundary is wrong — leave it
duplicated.

### Don't force a misfit caller

If a third caller's shape genuinely differs — it needs raw values the abstraction
hides, a different type, or an extra code path — **let it keep its own
implementation.** Partial adoption (2 of 3) is the correct outcome when the third
does not fit: there is then no shared piece to awkwardly decompose later. Forcing
it in with options/overloads re-introduces exactly the coupling you were trying
to avoid.

### Weigh stability and "must-change-together", not just count

The "rule of three" is a heuristic, not a mandate. **Duplication is cheaper than
the wrong abstraction.** Two copies of a tiny, stable, self-evident snippet can
be fine; three copies of a volatile block that *must change together* is a
problem. Judge by *stability* and *whether the copies are forced to change as
one* — not by counting occurrences. And when you do extract, take only the
genuinely-identical-and-stable slice; resist pulling in adjacent code that
differs per caller "while you're in there."

### Worked example — `buildDateRangeFilter`

Three list endpoints (transactions, cashflows, closed-positions) all paginate,
sort, and filter by a date range, and *looked* similar. What we did:

- **Extracted only the half-open `[dateFrom, dateTo)` builder.** It encodes a
  single invariant (the ADR-30 journal-tz windowing rule) that must stay
  consistent everywhere; it is tiny, stable, and **field-agnostic** — it returns
  a Prisma filter the caller attaches to whatever column it likes. Two callers
  (transactions, cashflows) adopt it.
- **Did NOT extract pagination meta or `orderBy`.** They legitimately differ:
  closed-positions floors `totalPages` at 1 and has a dual Prisma + raw-SQL path,
  and the set of sortable columns differs per endpoint. A shared helper there
  would fail the litmus test — changing the sort on one endpoint would mean
  re-shaping the shared piece.
- **Did NOT force closed-positions onto the date helper.** It filters a
  *nullable* column (`{ not: null }`) and its `realisedPnl` sort needs the raw
  `Date` bounds for hand-written SQL — values the helper deliberately hides. So
  it keeps its own build. Two of three callers adopt the helper; the third
  correctly opts out, and there is nothing to decompose.

### The habit

Extract the **decision/invariant**, keep the extracted piece **small and
value-returning**, and pressure-test the boundary with *"what changes for one
caller?"* before you commit to it. If the honest answer is "I'd have to re-open
the shared code," prefer duplication — or extract a smaller slice.
