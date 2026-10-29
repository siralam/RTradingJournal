import { describe, expect, it, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { ApiError } from '../../utils/api';
import {
  buildExport,
  exportOutputName,
  planExportFiles,
  saveFile,
  type ExportSelection,
} from './exportDownload';

const ALL = { from: null, to: null };
const STAMP = '20261026';

const select = (s: Partial<ExportSelection>): ExportSelection => ({
  transactions: null,
  performance: null,
  ...s,
});

describe('planExportFiles', () => {
  it('makes one file per kind, in page order, with the window', () => {
    const files = planExportFiles(
      select({
        transactions: {
          kinds: ['fxConversions', 'transactions'],
          merge: false,
          window: { from: '2026-01-01', to: null },
        },
      }),
    );
    expect(files).toEqual([
      {
        key: 'transactions',
        endpoint: 'transactions',
        params: { types: ['transactions'], from: '2026-01-01', to: undefined },
      },
      {
        key: 'fxConversions',
        endpoint: 'transactions',
        params: { types: ['fxConversions'], from: '2026-01-01', to: undefined },
      },
    ]);
  });

  it('merges several kinds into one file when asked', () => {
    const files = planExportFiles(
      select({
        transactions: {
          kinds: ['cashflows', 'transactions'],
          merge: true,
          window: ALL,
        },
        performance: { window: { from: '2025-12-31', to: null } },
      }),
    );
    expect(files.map((f) => [f.key, f.params])).toEqual([
      [
        'merged',
        {
          types: ['transactions', 'cashflows'],
          merge: 'true',
          from: undefined,
          to: undefined,
        },
      ],
      ['performance', { from: '2025-12-31', to: undefined }],
    ]);
  });

  it('never sends merge for a single kind', () => {
    const files = planExportFiles(
      select({
        transactions: { kinds: ['cashflows'], merge: true, window: ALL },
      }),
    );
    expect(files).toHaveLength(1);
    expect(files[0].key).toBe('cashflows');
    expect(files[0].params.merge).toBeUndefined();
  });

  it('makes nothing when nothing is picked', () => {
    expect(
      planExportFiles(
        select({ transactions: { kinds: [], merge: false, window: ALL } }),
      ),
    ).toEqual([]);
  });
});

describe('exportOutputName', () => {
  it('names one CSV, or a ZIP for several', () => {
    const one = planExportFiles(select({ performance: { window: ALL } }));
    expect(exportOutputName(one, STAMP)).toBe(
      'r_trading_journal_performance_history_20261026.csv',
    );
    const two = planExportFiles(
      select({
        transactions: { kinds: ['cashflows'], merge: false, window: ALL },
        performance: { window: ALL },
      }),
    );
    expect(exportOutputName(two, STAMP)).toBe(
      'r_trading_journal_export_20261026.zip',
    );
    expect(exportOutputName([], STAMP)).toBeNull();
  });
});

describe('buildExport', () => {
  const csv = (text: string) =>
    new Blob([`\uFEFF${text}`], { type: 'text/csv' });

  it('returns a single CSV as it came', async () => {
    const files = planExportFiles(select({ performance: { window: ALL } }));
    const blob = csv('date,nav\r\n');
    const fetchCsv = vi.fn().mockResolvedValue(blob);
    const out = await buildExport(files, STAMP, fetchCsv);
    expect(out).toEqual({
      name: 'r_trading_journal_performance_history_20261026.csv',
      blob,
    });
    expect(fetchCsv).toHaveBeenCalledWith('performance', {
      from: undefined,
      to: undefined,
    });
  });

  it('zips several CSVs under their own names, keeping the bytes (BOM too)', async () => {
    const files = planExportFiles(
      select({
        transactions: { kinds: ['cashflows'], merge: false, window: ALL },
        performance: { window: ALL },
      }),
    );
    const fetchCsv = vi
      .fn()
      .mockResolvedValueOnce(csv('date,type\r\n'))
      .mockResolvedValueOnce(csv('date,nav\r\n'));
    const out = await buildExport(files, STAMP, fetchCsv);
    expect(out.name).toBe('r_trading_journal_export_20261026.zip');
    const entries = unzipSync(new Uint8Array(await out.blob.arrayBuffer()));
    expect(Object.keys(entries)).toEqual([
      'r_trading_journal_transactions_cashflows_20261026.csv',
      'r_trading_journal_performance_history_20261026.csv',
    ]);
    // Byte for byte: the UTF-8 BOM (EF BB BF) that Excel needs is kept.
    const perf = entries['r_trading_journal_performance_history_20261026.csv'];
    expect(Array.from(perf.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(strFromU8(perf.slice(3))).toBe('date,nav\r\n');
  });

  it('fails the whole export when one file fails, and stops asking', async () => {
    const files = planExportFiles(
      select({
        transactions: {
          kinds: ['transactions', 'cashflows'],
          merge: false,
          window: ALL,
        },
        performance: { window: ALL },
      }),
    );
    const fetchCsv = vi
      .fn()
      .mockResolvedValueOnce(csv('a\r\n'))
      .mockRejectedValueOnce(new ApiError(429, 'Too Many Requests'));
    await expect(buildExport(files, STAMP, fetchCsv)).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(fetchCsv).toHaveBeenCalledTimes(2);
  });
});

describe('saveFile', () => {
  it('clicks a link in the page, removes it, and frees the file a minute later', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: { name: string; inPage: boolean }[] = [];
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push({ name: this.download, inPage: this.isConnected });
      });

    saveFile(new Blob(['x']), 'out.csv');
    expect(clicked).toEqual([{ name: 'out.csv', inPage: true }]);
    expect(document.querySelector('a[download]')).toBeNull();
    vi.advanceTimersByTime(59_999);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith('blob:x');

    click.mockRestore();
    vi.useRealTimers();
  });
});
