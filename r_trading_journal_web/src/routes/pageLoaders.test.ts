import { describe, expect, it, vi } from 'vitest';
import {
  firstScreenPages,
  loadCorePages,
  loadExportPage,
  loadImportPage,
  loadLandingPage,
  loadLegalPage,
  loadSettingsPages,
  pageLoader,
  pagesToPrefetch,
} from './pageLoaders';

describe('pageLoader', () => {
  it('downloads once, then keeps the file', async () => {
    const download = vi.fn(() => Promise.resolve({ page: 'A' }));
    const loader = pageLoader(download);
    expect(loader.loaded()).toBeNull();

    const [first, second] = await Promise.all([loader.load(), loader.load()]);
    expect(first).toBe(second);
    expect(loader.loaded()).toBe(first);
    await loader.load();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('forgets a failed download, so the next call tries again', async () => {
    const download = vi
      .fn<() => Promise<{ page: string }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ page: 'A' });
    const loader = pageLoader(download);

    await expect(loader.load()).rejects.toThrow('offline');
    expect(loader.loaded()).toBeNull();
    await expect(loader.load()).resolves.toEqual({ page: 'A' });
    expect(download).toHaveBeenCalledTimes(2);
  });
});

describe('firstScreenPages', () => {
  it('maps the first screen to its loaders', () => {
    expect(firstScreenPages('/', false)).toEqual([loadLandingPage]);
    expect(firstScreenPages('/legal', true)).toEqual([loadLegalPage]);
    expect(firstScreenPages('/', true)).toEqual([loadCorePages]);
    expect(firstScreenPages('/settings/profile', true)).toEqual([
      loadCorePages,
      loadSettingsPages,
    ]);
  });

  it('prefetches the other signed-in pages, never core or the front page', () => {
    for (const isPhone of [false, true]) {
      const pages = pagesToPrefetch(isPhone);
      expect(pages).toContain(loadSettingsPages);
      expect(pages).not.toContain(loadCorePages);
      expect(pages).not.toContain(loadLandingPage);
      expect(pages).not.toContain(loadLegalPage);
    }
  });

  it('does not prefetch the desktop-only import page on a phone', () => {
    expect(pagesToPrefetch(false)).toContain(loadImportPage);
    expect(pagesToPrefetch(true)).not.toContain(loadImportPage);
  });

  it('prefetches the export page on a phone too (a download works there)', () => {
    expect(pagesToPrefetch(false)).toContain(loadExportPage);
    expect(pagesToPrefetch(true)).toContain(loadExportPage);
  });
});
