/**
 * Batch-scan scaffolding for the recurring-template schedulers, shared by the
 * recurring-cashflows and recurring-fx-conversions services (DECISIONS.md
 * see recurrence.ts): walk every matching template in id-ordered cursor batches and run a
 * per-template generator, isolating failures so one bad template is logged +
 * counted instead of aborting the sweep.
 *
 * Value-returning and caller-agnostic: the caller supplies the Prisma query
 * (`fetchBatch`), the per-template work (typically a `$transaction` that
 * reloads the row and generates its due occurrences), and the error reporting
 * wording; this helper owns only the pagination/isolation/counting loop.
 */

// Templates scanned per page. Bounded work per query; combined with the
// per-portfolio template cap this keeps the sweep memory-flat at any scale.
export const SCAN_BATCH_SIZE = 200;

export interface ScanRecurringTemplatesOptions<T extends { id: string }> {
  /**
   * Page of templates ordered by id ascending, starting AFTER `cursor`.
   *
   * History note: the pre-extraction inline loops needed an explicit row-type
   * annotation because a `let cursor` reassigned from the batch fed back into
   * the same findMany's args, tipping Prisma's nested-select inference into a
   * TS7022 circular-`any`. Passing `cursor` as a typed parameter breaks that
   * cycle — if TS7022 ever resurfaces in a caller, annotate the callback's
   * return type explicitly.
   */
  fetchBatch(cursor: string | null, batchSize: number): Promise<T[]>;
  /** Generate due occurrences for one template; returns rows created. */
  generateForTemplate(template: T): Promise<number>;
  /** Called when `generateForTemplate` throws; the scan continues. */
  onTemplateError(template: T, error: unknown): void;
  batchSize?: number;
}

export interface ScanRecurringTemplatesResult {
  processed: number;
  generated: number;
  failed: number;
}

export async function scanRecurringTemplates<T extends { id: string }>(
  options: ScanRecurringTemplatesOptions<T>,
): Promise<ScanRecurringTemplatesResult> {
  const batchSize = options.batchSize ?? SCAN_BATCH_SIZE;
  let cursor: string | null = null;
  let processed = 0;
  let generated = 0;
  let failed = 0;

  for (;;) {
    const batch = await options.fetchBatch(cursor, batchSize);
    if (batch.length === 0) break;
    cursor = batch[batch.length - 1].id;

    for (const template of batch) {
      processed++;
      try {
        generated += await options.generateForTemplate(template);
      } catch (err) {
        failed++;
        options.onTemplateError(template, err);
      }
    }

    if (batch.length < batchSize) break;
  }

  return { processed, generated, failed };
}
