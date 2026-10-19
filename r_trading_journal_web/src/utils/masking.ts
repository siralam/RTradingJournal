/**
 * Explicit per-call-site marker that a formatted value is deliberately NOT
 * masked by the privacy toggle (`src/masking-context.tsx`) — public data that
 * does not reveal the portfolio's absolute size: live/current market prices,
 * percentages, R multiples, day changes, stop levels, and form-surface echoes
 * of what the user is typing. Identity at runtime; it exists so the
 * `rtj/require-masking-annotation` ESLint rule can demand that every
 * money/quantity formatter call carries a masking decision (`mask(...)` or
 * `keepVisible(...)`) instead of silently rendering unmasked.
 *
 * Lives outside `masking-context.tsx` so pure utils can annotate without
 * importing the React context module.
 */
export function keepVisible(formatted: string): string {
  return formatted;
}
