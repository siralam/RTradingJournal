---
trigger: always_on
---

# Frontend Conventions (AI agent rules)

Guiding principles, not a bug log. Complements the root `AGENTS.md` conventions
(esp. 9 decimal contract, 14 no-fabricated-0, 15 don't model API on display).

## Principle: emptiness is not absence — keep them distinct across every boundary

`0`, `""`, `false`, and "the user cleared this" are real, intentional states.
`unknown` / `not provided` is a *different* state. Most data bugs in this class
come from collapsing the two — usually by reaching for `||` or `??`, whose whole
job is to substitute a fallback when a value is "missing." Using them on a value
that can legitimately be falsy/nullish silently *redefines that value as missing*.

Before writing `a || b` or `a ?? b`, ask: **can the left side be a real value that
happens to be falsy or null? If yes, this operator will discard it.** When the
answer is yes, decide from explicit meaning (is this field cleared? what type of
record is this?), not from truthiness.

Two faces of the same trap:

1. **Omitting a field ≠ clearing it.** Partial-update (PATCH) endpoints treat an
   absent field as "leave unchanged." So turning a cleared input into `undefined`
   (which `JSON.stringify` drops) means the user's deletion never reaches the
   server. Send the empty value (`""`, `null`) to *clear*; only omit when the
   field is genuinely not part of this action (e.g. a create-time default).

2. **Falsy is data, not a fallback trigger.** A stored `0` / `""` is not "missing,"
   yet `||` (and `??` against a field whose real value can be `0`) skips past it.
   Don't coalesce to *choose between* fields or to supply a number — branch on the
   real discriminant. Corollary of convention 14: never `?? 0` / `|| 0` for an
   unknown number — surface `null` or a gap; a computed 0 is fine, a fabricated
   one lies.

**The habit that prevents both:** represent unknown/absent with `null` (or
omission) and let empty/zero/false mean exactly themselves — in state, in the
payload, and in what you render — so no convenience operator can quietly merge
them. When you find one instance, check the siblings: the same shape of value
tends to be handled the same wrong way across parallel code.
