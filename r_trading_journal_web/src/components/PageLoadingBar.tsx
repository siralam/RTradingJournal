import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import {
  getShownLocation,
  reportShownLocation,
  subscribeToShownLocation,
} from '../routes/pageLoading';

/** A wait shorter than this shows no bar at all (no flicker). */
export const PAGE_LOADING_BAR_DELAY_MS = 200;

/** The parts of the router the bar reads (a `createBrowserRouter` router). */
export interface RouterLocationSource {
  state: { location: { key: string } };
  subscribe(listener: () => void): () => void;
}

/**
 * Tells the loading bar which page React has drawn. Rendered in the
 * router's root route (and its error page), so it runs its effect only
 * once a page is really on screen.
 */
export function ShownLocation() {
  const { key } = useLocation();
  useEffect(() => reportShownLocation(key), [key]);
  return null;
}

/**
 * A thin bar across the top of the screen while the router has moved to a
 * page that is not drawn yet: mostly its file is still downloading, but a
 * very slow draw counts too. The old page stays on screen meanwhile, so
 * without this a slow click would look ignored. Clicking another page that
 * shows at once hides it again.
 */
export function PageLoadingBar({ router }: { router: RouterLocationSource }) {
  const { t } = useTranslation();
  const subscribeToRouter = useCallback(
    (listener: () => void) => router.subscribe(() => listener()),
    [router],
  );
  const wantedKey = useSyncExternalStore(
    subscribeToRouter,
    () => router.state.location.key,
  );
  const shownKey = useSyncExternalStore(
    subscribeToShownLocation,
    getShownLocation,
  );
  const waiting = shownKey !== null && wantedKey !== shownKey;
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(
      () => setShown(true),
      PAGE_LOADING_BAR_DELAY_MS,
    );
    return () => {
      window.clearTimeout(timer);
      setShown(false);
    };
  }, [waiting]);

  if (!waiting || !shown) return null;
  return (
    <div
      role="progressbar"
      aria-label={t('common.loading')}
      className="fixed inset-x-0 top-0 z-[100] h-0.5 overflow-hidden pointer-events-none"
    >
      <div className="rtj-page-loading-slice" />
    </div>
  );
}
