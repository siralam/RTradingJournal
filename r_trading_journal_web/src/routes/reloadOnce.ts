/**
 * After a release, the old page files are gone from the server. A tab that
 * was opened before the release still asks for the old files, so the first
 * page it opens that it had not loaded yet fails. A reload gets the new
 * version, with the files that exist.
 *
 * A failed file is NOT always a release: the phone may just be offline, and
 * a reload would then swap the app for the browser's "no internet" page and
 * lose everything on screen. So it reloads only when the server's current
 * index.html starts different files than this tab did — proof that a new
 * version is out — and at most once in a short time, as a last guard
 * against a loop.
 */

const STORAGE_KEY = 'rtj.pageFileReloadAt';

/** How long to wait for the server's answer before giving up (no reload). */
const VERSION_CHECK_TIMEOUT_MS = 5_000;

/** A reload inside this time after the last one is not tried again. */
export const RELOAD_GUARD_MS = 30_000;

interface ReloadDeps {
  now: number;
  /** A getter, because only reading `sessionStorage` can throw. */
  storage: () => Pick<Storage, 'getItem' | 'setItem'>;
  reload: () => void;
  /** Whether the server now has a different version than this tab. */
  newVersionOut: () => Promise<boolean>;
}

/** The files this tab's own index.html started (its module scripts). */
export function startedFiles(doc: ParentNode): string[] {
  return [...doc.querySelectorAll('script[type="module"][src]')].map(
    (script) => script.getAttribute('src') ?? '',
  );
}

/**
 * Whether the server's index.html starts different files than this tab.
 * Every file name has the file's hash in it, so any release changes them.
 * `false` when the server cannot be reached (offline) or does not answer in
 * time: nothing is known.
 */
export async function serverHasNewVersion(
  doc: ParentNode = document,
  fetchPage: typeof fetch = fetch,
): Promise<boolean> {
  const mine = startedFiles(doc);
  if (mine.length === 0) return false; // nothing to compare
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), VERSION_CHECK_TIMEOUT_MS);
  try {
    const response = await fetchPage(import.meta.env.BASE_URL, {
      cache: 'no-store',
      signal: abort.signal,
    });
    if (!response.ok) return false;
    const html = await response.text();
    return mine.some((file) => !html.includes(file));
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const browserDeps = (): ReloadDeps => ({
  now: Date.now(),
  storage: () => window.sessionStorage,
  reload: () => window.location.reload(),
  newVersionOut: () => serverHasNewVersion(),
});

/**
 * Reload the page to get the new version, if one is out and it was not just
 * reloaded for this. Resolves to whether it reloaded. When the time of the
 * last reload cannot be saved (site data is blocked), it does NOT reload:
 * without that time, nothing could stop a loop.
 */
export async function reloadOnce(
  deps: ReloadDeps = browserDeps(),
): Promise<boolean> {
  if (!(await deps.newVersionOut())) return false;
  try {
    const storage = deps.storage();
    const last = Number(storage.getItem(STORAGE_KEY));
    if (last > 0 && deps.now - last < RELOAD_GUARD_MS) return false;
    storage.setItem(STORAGE_KEY, String(deps.now));
  } catch {
    return false;
  }
  deps.reload();
  return true;
}
