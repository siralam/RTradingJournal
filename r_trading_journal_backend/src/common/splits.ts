import { Decimal } from '@prisma/client/runtime/library';

/**
 * Multiplicative split ratio over `(afterDay, throughDay]`. Forward splits have
 * `ratio > 1`, reverse splits `ratio < 1`. A pre-split raw close is divided by
 * this to land on the post-split basis effective at `throughDay`.
 *
 * Shared invariant: every reader that compares a raw stored close against a
 * later price basis (per-position benchmark return, benchmark history series)
 * must adjust through the SAME window rule, or returns silently break across
 * corporate actions.
 */
export function cumulativeSplitRatio(
  splits: ReadonlyArray<{ exDay: string; ratio: Decimal }>,
  afterDay: string,
  throughDay: string,
): Decimal {
  let ratio = new Decimal(1);
  for (const s of splits) {
    if (s.exDay > afterDay && s.exDay <= throughDay) ratio = ratio.mul(s.ratio);
  }
  return ratio;
}
