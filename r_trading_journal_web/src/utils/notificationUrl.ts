/**
 * Defense-in-depth mirror of the backend's documented notification `url`
 * contract (`NOTIFICATION_URL_PATTERN`, ADR-40): an app-internal route path
 * ("/" but NOT protocol-relative "//") or an absolute http(s) URL. Anything
 * else (javascript:, data:, bare host) gets no link affordance at all, so a
 * producer that slips an unvetted string into `url` never yields a clickable
 * navigation sink in the browser.
 */
export function classifyNotificationUrl(
  url: string,
): 'internal' | 'external' | null {
  if (url.startsWith('//')) return null;
  if (url.startsWith('/')) return 'internal';
  if (/^https?:\/\//.test(url)) return 'external';
  return null;
}
