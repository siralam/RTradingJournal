/**
 * The browser/system IANA timezone (e.g. "Asia/Hong_Kong").
 *
 * This is the ONE sanctioned use of the browser timezone in the app: as the
 * initial default for a brand-new account's journal timezone at sign-up. Every
 * other date path uses the stored journal timezone (`useUserTimezone`), never
 * the browser's. Returns `undefined` when the environment can't resolve a zone,
 * so the backend falls back to its `UTC` default rather than guessing.
 */
export function getBrowserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
