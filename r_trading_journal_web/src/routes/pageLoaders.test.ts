import { describe, expect, it, vi } from 'vitest';
import {
  firstScreenPages,
  loadCorePages,
  loadLandingPage,
  loadLegalPage,
  loadSettingsPages,
  OTHER_SIGNED_IN_PAGES,
  pageLoader,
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

  it('prefetch list has the other signed-in pages, never core or the front page', () => {
    expect(OTHER_SIGNED_IN_PAGES).toContain(loadSettingsPages);
    expect(OTHER_SIGNED_IN_PAGES).not.toContain(loadCorePages);
    expect(OTHER_SIGNED_IN_PAGES).not.toContain(loadLandingPage);
    expect(OTHER_SIGNED_IN_PAGES).not.toContain(loadLegalPage);
  });
});
