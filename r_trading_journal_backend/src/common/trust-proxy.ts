/**
 * Parses the TRUST_PROXY env var into Fastify's `trustProxy` option.
 *
 * `req.ip` feeds the per-IP auth rate limits (ADR-57) and audit logging, so
 * trusting X-Forwarded-For is a security decision: any hop that is trusted
 * but actually client-reachable lets an attacker forge a fresh `req.ip` per
 * request and bypass per-IP throttling entirely. The default is therefore
 * FALSE — correct both for local dev and for the current deployment, where
 * the api container's port is published directly (no proxy in the API path;
 * see DEPLOY.md). Set TRUST_PROXY only when a reverse proxy that sanitizes
 * client-supplied X-Forwarded-For (e.g. Caddy's default behavior) fronts
 * the API.
 *
 * Accepted values:
 * - unset / '' / 'false'  → false (never trust X-Forwarded-For)
 * - 'true'                → trust all hops (only safe behind a sanitizing proxy)
 * - '1', '2', …           → trust that many hops from the socket peer
 * - 'a.b.c.d,e.f.g.h/24'  → comma-separated addresses/CIDRs to trust
 */
export function parseTrustProxy(
  value: string | undefined,
): boolean | number | string[] {
  const v = value?.trim() ?? '';
  if (v === '' || v.toLowerCase() === 'false') return false;
  if (v.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}
