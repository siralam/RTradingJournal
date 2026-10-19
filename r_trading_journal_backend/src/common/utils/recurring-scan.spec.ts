import { scanRecurringTemplates } from './recurring-scan';

interface Row {
  id: string;
}

/** In-memory pager mimicking the id-ordered cursor findMany the services use. */
function pagerFor(rows: Row[]) {
  return (cursor: string | null, batchSize: number): Promise<Row[]> => {
    const start =
      cursor === null ? 0 : rows.findIndex((r) => r.id === cursor) + 1;
    return Promise.resolve(rows.slice(start, start + batchSize));
  };
}

describe('scanRecurringTemplates', () => {
  it('returns zero work for an empty template set', async () => {
    const result = await scanRecurringTemplates({
      fetchBatch: pagerFor([]),
      generateForTemplate: () => Promise.resolve(1),
      onTemplateError: () => {
        throw new Error('should not be called');
      },
    });
    expect(result).toEqual({ processed: 0, generated: 0, failed: 0 });
  });

  it('paginates with a cursor across multiple full pages and sums generated counts', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}` }));
    const seen: string[] = [];
    const fetchCalls: (string | null)[] = [];
    const pager = pagerFor(rows);

    const result = await scanRecurringTemplates({
      batchSize: 2,
      fetchBatch: (cursor, batchSize) => {
        fetchCalls.push(cursor);
        return pager(cursor, batchSize);
      },
      generateForTemplate: (row) => {
        seen.push(row.id);
        return Promise.resolve(2);
      },
      onTemplateError: () => undefined,
    });

    expect(seen).toEqual(['t0', 't1', 't2', 't3', 't4']);
    // Last page was short (1 < 2) → no extra empty-page fetch.
    expect(fetchCalls).toEqual([null, 't1', 't3']);
    expect(result).toEqual({ processed: 5, generated: 10, failed: 0 });
  });

  it('stops without an extra fetch when a page comes back exactly full then empty', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => ({ id: `t${i}` }));
    const fetchCalls: (string | null)[] = [];
    const pager = pagerFor(rows);

    const result = await scanRecurringTemplates({
      batchSize: 2,
      fetchBatch: (cursor, batchSize) => {
        fetchCalls.push(cursor);
        return pager(cursor, batchSize);
      },
      generateForTemplate: () => Promise.resolve(1),
      onTemplateError: () => undefined,
    });

    // Full-full-empty: the empty third fetch terminates the loop.
    expect(fetchCalls).toEqual([null, 't1', 't3']);
    expect(result.processed).toBe(4);
  });

  it('isolates a per-template failure: counts it, reports it, and continues', async () => {
    const rows = [{ id: 'ok1' }, { id: 'bad' }, { id: 'ok2' }];
    const errors: string[] = [];

    const result = await scanRecurringTemplates({
      fetchBatch: pagerFor(rows),
      generateForTemplate: (row) =>
        row.id === 'bad'
          ? Promise.reject(new Error('boom'))
          : Promise.resolve(3),
      onTemplateError: (row, err) => {
        errors.push(`${row.id}:${err instanceof Error ? err.message : '?'}`);
      },
    });

    expect(errors).toEqual(['bad:boom']);
    expect(result).toEqual({ processed: 3, generated: 6, failed: 1 });
  });
});
