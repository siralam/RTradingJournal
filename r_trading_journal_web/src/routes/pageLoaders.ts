import {
  firstScreenFiles,
  OWN_FILE_PAGES,
  type PageFileKey,
} from './firstScreen';

/**
 * Every page's code is its own file, downloaded when it is first needed
 * (the main file only has the shell: router, header, sign-in state). This is
 * the ONE place that knows which file holds which page.
 *
 * A loader downloads its file once and then keeps it, so a page that was
 * already loaded (or prefetched) shows at once, with no waiting at all.
 */

export interface PageLoader<M> {
  /** Start (or join) the download. A failed download is forgotten, so the
   * next call asks again (some browsers still answer from their memory of
   * the failure until the page reloads). */
  load(): Promise<M>;
  /** The file, if it has finished downloading; otherwise `null`. */
  loaded(): M | null;
}

export function pageLoader<M>(download: () => Promise<M>): PageLoader<M> {
  let module: M | null = null;
  let pending: Promise<M> | null = null;
  return {
    load() {
      if (module) return Promise.resolve(module);
      pending ??= download().then(
        (m) => {
          module = m;
          return m;
        },
        (error: unknown) => {
          pending = null;
          throw error;
        },
      );
      return pending;
    },
    loaded: () => module,
  };
}

// Dashboard and Positions are one file: most visits go between the two, so
// switching between them must never wait for a download.
export const loadCorePages = pageLoader(() => import('./corePages'));
export const loadLandingPage = pageLoader(
  () => import('../components/landing/LandingPage'),
);
export const loadTransactionsPage = pageLoader(
  () => import('./transactionsPage'),
);
export const loadCashflowsPage = pageLoader(() => import('./cashflowsPage'));
export const loadFxConversionsPage = pageLoader(
  () => import('./fxConversionsPage'),
);
export const loadBrokerSyncPage = pageLoader(
  () => import('../components/broker-sync/BrokerSyncPage'),
);
export const loadImportPage = pageLoader(
  () => import('../components/import/ImportPage'),
);
export const loadExportPage = pageLoader(
  () => import('../components/export/ExportPage'),
);
export const loadRoadmapPage = pageLoader(
  () => import('../components/roadmap/RoadmapPage'),
);
export const loadSupportPage = pageLoader(
  () => import('../components/support/SupportPage'),
);
export const loadToolsPage = pageLoader(
  () => import('../components/tools/ToolsPage'),
);
export const loadSettingsPages = pageLoader(() => import('./settingsPages'));
export const loadLegalPage = pageLoader(
  () => import('../components/legal/LegalPage'),
);
// Dev only: `null` in a production build, so its file is not even built.
export const loadDeveloperToolsPage = import.meta.env.DEV
  ? pageLoader(() => import('../components/DeveloperToolsPage'))
  : null;

/** Every page file's loader, by its key (`null`: not in this build). */
const LOADERS: Readonly<Record<PageFileKey, PageLoader<unknown> | null>> = {
  landing: loadLandingPage,
  legal: loadLegalPage,
  core: loadCorePages,
  transactions: loadTransactionsPage,
  cashflows: loadCashflowsPage,
  'fx-conversions': loadFxConversionsPage,
  'broker-sync': loadBrokerSyncPage,
  import: loadImportPage,
  export: loadExportPage,
  roadmap: loadRoadmapPage,
  support: loadSupportPage,
  tools: loadToolsPage,
  settings: loadSettingsPages,
  'developer-tools': loadDeveloperToolsPage,
};

const present = (
  loader: PageLoader<unknown> | null,
): loader is PageLoader<unknown> => loader !== null;

/**
 * The files the first screen needs (`firstScreenFiles`), so they can be
 * downloaded before the app draws anything.
 */
export function firstScreenPages(
  pathname: string,
  signedIn: boolean,
): PageLoader<unknown>[] {
  return firstScreenFiles(pathname, signedIn)
    .map((key) => LOADERS[key])
    .filter(present);
}

/** Pages a phone never shows (the app says to use a computer instead). */
const DESKTOP_ONLY_PAGES: readonly PageFileKey[] = ['import'];

/**
 * The signed-in pages outside the core file worth prefetching on this
 * screen: all of them, except the desktop-only ones on a phone.
 */
export function pagesToPrefetch(isPhone: boolean): PageLoader<unknown>[] {
  return OWN_FILE_PAGES.filter(
    (key) => !(isPhone && DESKTOP_ONLY_PAGES.includes(key)),
  )
    .map((key) => LOADERS[key])
    .filter(present);
}
