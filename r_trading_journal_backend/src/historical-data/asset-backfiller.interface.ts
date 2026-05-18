import { BackfillAssetClass } from '@prisma/client';

/**
 * Earliest date any backfill will reach (design §4). Where a provider has no
 * data this far back, the key is marked EXHAUSTED at the provider's earliest.
 */
export const BACKFILL_HORIZON = new Date(Date.UTC(2000, 0, 1));

// Shared backfill policy — identical for every asset class. Kept here (next
// to BACKFILL_HORIZON) so the policy has a single source of truth; changing
// the resume overlap in one backfiller but not the others would silently
// break resumability.
export const DAY_MS = 86_400_000;
/** Rows per chunked raw upsert. */
export const UPSERT_CHUNK = 1000;
/**
 * A provider whose earliest data starts more than this many days after
 * BACKFILL_HORIZON is treated as having reached its own horizon (EXHAUSTED
 * rather than a clean DONE up to 2000-01-01).
 */
export const HORIZON_TOLERANCE_DAYS = 7;
/**
 * When resuming from a watermark, re-fetch this many days before the last
 * covered day so late provider corrections / revisions and gaps from missed
 * ticks are picked up. Re-upserts are idempotent and cheap.
 */
export const RESUME_OVERLAP_DAYS = 14;

/** The per-key watermark the orchestrator has persisted so far (design §4). */
export interface BackfillWatermark {
  earliestFilled: Date | null;
  latestFilled: Date | null;
}

export interface BackfillResult {
  /** Earliest date actually written this run (UTC midnight), or null if nothing. */
  earliestFilled: Date | null;
  /** Latest date actually written this run (UTC midnight), or null if nothing. */
  latestFilled: Date | null;
  /**
   * True when the provider has no data earlier than what was fetched, i.e. the
   * key is fully filled back to the provider's own horizon (mark EXHAUSTED).
   * False means a clean DONE up to the requested horizon.
   */
  exhausted: boolean;
}

/**
 * One implementation per asset class. The orchestrator (`BackfillService`)
 * owns queueing, state transitions and watermarks; an implementation only
 * fetches a key's full daily history and upserts it idempotently.
 */
export interface AssetBackfiller {
  readonly assetClass: BackfillAssetClass;

  /**
   * Discover the set of keys that should be tracked right now (e.g. distinct
   * currencies in use, distinct stock tickers, distinct crypto asset ids).
   * The orchestrator diffs this against `backfill_state` and enqueues new keys.
   */
  discoverKeys(): Promise<string[]>;

  /**
   * Fetch `key`'s daily history and upsert it into the relevant *_history
   * table. `watermark` is the coverage persisted so far: when `latestFilled`
   * is set the implementation should fetch only the still-missing recent slice
   * (plus a small re-overlap for late provider corrections) instead of the
   * full [BACKFILL_HORIZON, today] range — design §4 "resume from the
   * watermark". Must be idempotent (PK upsert) and must not throw for an
   * empty/unknown key — return all-null instead. The returned earliest/latest
   * are merged into the persisted watermark by the orchestrator.
   */
  backfillKey(
    key: string,
    watermark: BackfillWatermark,
  ): Promise<BackfillResult>;
}
