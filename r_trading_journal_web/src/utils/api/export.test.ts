import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExportCsv } from './export';

afterEach(() => vi.unstubAllGlobals());

describe('getExportCsv', () => {
  it('asks for CSV and sends the kinds as one comma list', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('csv'));
    vi.stubGlobal('fetch', fetchMock);
    await getExportCsv('transactions', {
      types: ['transactions', 'fxConversions'],
      merge: 'true',
      from: '2026-01-01',
    });
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.pathname).toBe('/export/transactions');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      types: 'transactions,fxConversions',
      merge: 'true',
      from: '2026-01-01',
      format: 'csv',
    });
  });

  it('leaves out what is not set', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('csv'));
    vi.stubGlobal('fetch', fetchMock);
    await getExportCsv('performance', {});
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.search).toBe('?format=csv');
  });
});
