---
name: agents-md-clean-up
description: Review AGENTS.md and trim it, so that it keeps only what most sessions need and cannot find quickly elsewhere. Run only when the user asks for it.
disable-model-invocation: true
---

Review `AGENTS.md` and trim it. Every session loads the whole file, so every line costs tokens in every session.

## The rule: when a line stays

The rule is the "What belongs in this file" section at the top of `AGENTS.md`. Read it there; do not copy it into this skill.

A pointer ("read `MARKET_DATA.md` before changing providers") is cheap and usually stays. The details behind the pointer go.

Also, everything that stays must still be true. Outdated parts are fixed or deleted.

## Where details go

- A rule about one file or module → a comment at the top of that file or module.
- A field or model detail → the comment in `schema.prisma`.
- An env var → `.env.example` (root = production, `r_trading_journal_backend/.env.example` = local).
- An endpoint, DTO or page composition → `API_CONTRACTS.md`.
- Market data, history, import, deploy → `MARKET_DATA.md`, `HISTORICAL_DATA_DESIGN.md`, `IMPORT_DESIGN.md`, `DEPLOY.md`.
- A cross-cutting decision with rejected options → `DECISIONS.md` (by its own rule, see `/adr-clean-up`).
- A detailed convention → `.agent/rules/*.md`.

## Steps

1. **Measure.** Count the size of each section and find the longest lines (`awk '{ print length, NR }' AGENTS.md | sort -rn | head -20`).
2. **Review.** For each section, decide Keep / Shorten / Move. For each detail to move or delete, find where it already lives (`file:line`). If it lives nowhere, write down the exact text to add and where. For a large file, group the sections and start one Sonnet/Hydrogen (high) sub-agent per group. Sub-agents only report; they do not edit.
3. **Decide.** Spot-check the proof yourself. Show the user one table (section · action · where the details go · size before → after) and **wait for approval** before editing anything.
4. **Apply** (after approval):
   - First add any missing text to its new home, so no knowledge is lost.
   - Then rewrite `AGENTS.md`. Use simple English and no hard line wraps.
   - Check every path, script name and command you kept still exists.
   - Fix every file that points to an `AGENTS.md` section or text you removed or renamed. Search all file types: `grep -rn "AGENTS.md" . --exclude-dir={node_modules,dist,.git}`.
   - When you send details to a code comment or `schema.prisma`, check that comment is still true first. An old comment there is not a safe home.
5. **Verify.** Run the lint/format/type checks for any code file you changed. Summarise the result to the user (size before → after). Do not commit until the user approves.
