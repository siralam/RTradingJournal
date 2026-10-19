import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAGE_FILES_DATA_ID } from './routes/firstScreen';

const FILES = {
  landing: ['/assets/landing.js', '/assets/landing.css'],
  core: ['/assets/core.js'],
  settings: ['/assets/settings.js'],
};

/** Run the start script once, as the browser would on this address. */
async function start(path: string, signedIn: boolean, data: unknown = FILES) {
  window.history.replaceState(null, '', path);
  if (signedIn) localStorage.setItem('accessToken', 't');
  const tag = document.createElement('script');
  tag.type = 'application/json';
  tag.id = PAGE_FILES_DATA_ID;
  tag.textContent = typeof data === 'string' ? data : JSON.stringify(data);
  document.head.appendChild(tag);
  vi.resetModules();
  await import('./startFirstPage');
}

const preloads = () =>
  [...document.head.querySelectorAll('link')].map((l) => [
    l.rel,
    l.getAttribute('href'),
    l.getAttribute('crossorigin'),
  ]);

afterEach(() => {
  document.head.innerHTML = '';
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('startFirstPage', () => {
  it('preloads the front page files for a signed-out visit', async () => {
    await start('/', false);
    expect(preloads()).toEqual([
      ['modulepreload', '/assets/landing.js', ''],
      ['preload', '/assets/landing.css', ''],
    ]);
  });

  it('preloads the core file and the page file for a signed-in visit', async () => {
    await start('/settings/profile', true);
    expect(preloads()).toEqual([
      ['modulepreload', '/assets/core.js', ''],
      ['modulepreload', '/assets/settings.js', ''],
    ]);
  });

  it('does nothing (and does not throw) without a usable file list', async () => {
    await start('/', false, '{not json');
    expect(preloads()).toEqual([]);
  });
});
