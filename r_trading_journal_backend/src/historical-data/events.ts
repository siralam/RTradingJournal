/**
 * Domain events emitted by the historical-data module.
 *
 * historical-data is a pure, immutable fact store and must not depend on any
 * consuming module (portfolio, etc.). It announces facts via these events;
 * consumers subscribe. The dependency therefore points the correct way:
 * consumers → historical-data (they import this contract), never the reverse.
 */

/** Emitted after one or more corporate-action SPLIT rows are ingested. */
export const SPLIT_INGESTED_EVENT = 'historical.split.ingested';

export interface SplitIngestedEvent {
  /**
   * The corporate_actions ticker key the split was written under
   * (`canonicalSymbol ?? ticker`). Consumers match positions on this.
   */
  ticker: string;
}
