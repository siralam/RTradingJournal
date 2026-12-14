---
name: adr-clean-up
description: Review DECISIONS.md and trim it, so that it keeps only the decisions that cannot live in code comments. Run only when the user asks for it.
disable-model-invocation: true
---

Review `DECISIONS.md` and trim it.

## The rule: when an ADR stays

An ADR stays only if BOTH are true:

1. **It cannot be naturally covered by code comments or a topic doc.** If everything in the ADR (the reason, the options we rejected and why, the risks we accepted) is already written in code comments or a topic doc (`API_CONTRACTS.md`, `DEPLOY.md`, `MARKET_DATA.md`, `IMPORT_DESIGN.md`, `HISTORICAL_DATA_DESIGN.md`, `.agent/rules/*.md`), or could be added there in a natural way, the ADR goes. Rejected options and accepted risks count as content. They are usually NOT in code comments yet.
2. **It affects other parts of the project.** A decision that only matters in one place belongs in a comment at that place. An ADR should hold the decisions that are easy to miss because they matter far from where the code is.

Also, everything that stays must still be true. Outdated parts are fixed or deleted.

Entries marked `[retired]` are checked like every other entry. Their pointer may be gone or outdated, so do not trust it.

## Steps

1. **Group.** The main session reads `DECISIONS.md` and groups the ADRs by area or concern (e.g. auth, market data, NAV maths, deploy, import).
2. **Review.** Start one Sonnet/Hydrogen (high) sub-agent per group. For each ADR in its group, it searches the code and docs, then reports:
   - **Action**: Keep / Update / Remove
   - **Reason**
   - **Proof**:
     - Remove: for each part of the ADR, the `file:line` where it is already written, OR the exact comment text to add and where to add it.
     - Update: what is outdated, and the code (`file:line`) that shows it.
     - Keep: which other parts of the project the decision affects.
   - **References**: every place that mentions this ADR number (`grep -rnE 'ADR-<N>\b'` over the repo, excluding `node_modules`, `dist`, `.git`).

   Sub-agents only report. They do not edit files.
3. **Decide.** The main session checks each report (spot-check the proof yourself) and makes the final decision. Then show the user one table (ADR · action · reason) and **wait for approval** before editing anything.
4. **Apply** (after approval):
   - **Remove**: first add any missing comment / doc text from the proof, so no knowledge is lost. Then delete the whole entry from `DECISIONS.md`. Then update every reference: replace "ADR-N" with a pointer to where the content now lives (or drop it if the sentence reads fine without it). Check `AGENTS.md` and the topic docs too.
   - **Update**: fix the entry and any reference that repeats the outdated part.
   - **Never reuse an ADR number.** Old commits still mention old numbers. Gaps in the numbers are fine.
   - Remove any rule in the `DECISIONS.md` header that says entries must never be deleted or must be kept as `[retired]` tombstones. That rule is replaced by this skill.
5. **Verify.** `grep` once more for every removed ADR number. Nothing should point to a deleted entry. Then summarise the result to the user. Do not commit until the user approves.
