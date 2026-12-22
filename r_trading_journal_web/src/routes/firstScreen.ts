/**
 * Which page files the first screen needs, from the address and whether this
 * device has a saved sign-in. It follows the router: a signed-out visitor
 * only ever sees the front page (every other address sends them to it), the
 * legal page is public, and every signed-in screen needs the core file
 * (Dashboard + Positions) plus, on another page, that page's own file.
 *
 * No imports on purpose: the tiny start script (`startFirstPage.ts`) uses it
 * too, and must stay tiny.
 */

/**
 * The id of the data in index.html that lists each page file's files
 * (written at build time by `src/buildPlugins/pageFilesPlugin.ts`).
 */
export const PAGE_FILES_DATA_ID = 'rtj-page-files';

/** A page file: the front page, the legal page, the core file, or a page. */
export type PageFileKey =
  | 'landing'
  | 'legal'
  | 'core'
  | 'transactions'
  | 'cashflows'
  | 'fx-conversions'
  | 'broker-sync'
  | 'import'
  | 'export'
  | 'roadmap'
  | 'support'
  | 'tools'
  | 'settings'
  | 'developer-tools';

/** Signed-in pages with their own file, by the first part of their path. */
export const OWN_FILE_PAGES: readonly PageFileKey[] = [
  'transactions',
  'cashflows',
  'fx-conversions',
  'broker-sync',
  'import',
  'export',
  'roadmap',
  'support',
  'tools',
  'settings',
  'developer-tools',
];

/** The paths that show the legal page (the last two redirect to it). */
const LEGAL_PATHS: readonly string[] = ['legal', 'privacy', 'terms'];

export function firstScreenFiles(
  pathname: string,
  signedIn: boolean,
): PageFileKey[] {
  // The router matches paths in any letter case.
  const first = (pathname.split('/')[1] ?? '').toLowerCase();
  if (LEGAL_PATHS.includes(first)) return ['legal'];
  if (!signedIn) return ['landing'];
  const page = OWN_FILE_PAGES.find((key) => key === first);
  return page ? ['core', page] : ['core'];
}
