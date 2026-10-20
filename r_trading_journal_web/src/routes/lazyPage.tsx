import { use, type ComponentType } from 'react';
import type { PageLoader } from './pageLoaders';
import { reloadOnce } from './reloadOnce';

/**
 * A page whose code is in its own file (see `pageLoaders.ts`).
 *
 * - File already loaded (first screen, prefetched, visited before): the page
 *   shows at once. It never waits, even outside a router change, so signing
 *   in shows the dashboard with no loading screen in between.
 * - File not loaded yet: the page waits for it. A router change (a link,
 *   `navigate`) keeps the current page on screen meanwhile; only the very
 *   first screen shows the app's loading screen.
 * - File failed: if a new release is out (the old files are gone), reload
 *   once to get it (`reloadOnce`). Otherwise (offline, server down) the
 *   error goes to the router's error page, whose button reloads. The
 *   failure is kept until then: handing React a new download on each draw
 *   would only retry in a loop instead of saying why (and some browsers
 *   remember a failed file until the page reloads anyway).
 *
 * Why `lazyPage` and not route `lazy`: the front page is drawn by the layout at
 * `/` (the dashboard's index route), so route `lazy` would download the
 * dashboard for guests. A loaded file renders synchronously, so the first
 * screen (awaited before `createRoot`) and sign-in (prefetched while the
 * dialog is open) never show a loading screen.
 *
 * Accepted: guests still download most dashboard/positions code (the front page
 * pictures reuse it). Every release, even backend-only, renames every file, so
 * an open tab may reload once and everyone downloads again. After sign-out the
 * loading screen can show briefly.
 *
 * Rejected: a global `vite:preloadError` reload (it also fires for background
 * prefetches, including offline); drawing front page pictures only when
 * scrolled near (a fast scroll could show an empty box).
 */
export function lazyPage<M, P extends object>(
  loader: PageLoader<M>,
  pick: (module: M) => ComponentType<P>,
): ComponentType<P> {
  // The one download this page waits for; `use` needs the same promise on
  // every render. Kept even when it fails (see above).
  let waiting: Promise<M> | null = null;
  const waitForFile = () =>
    (waiting ??= loader.load().catch(async (error: unknown) => {
      // Keep waiting while the page reloads: nothing else is shown.
      if (await reloadOnce()) return new Promise<M>(() => {});
      throw error;
    }));

  function LazyPage(props: P) {
    const Page = pick(loader.loaded() ?? use(waitForFile()));
    return <Page {...props} />;
  }
  return LazyPage;
}
