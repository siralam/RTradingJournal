/**
 * Parses the TRUST_PROXY env var into Fastify's `trustProxy` option.
 *
 * `req.ip` feeds the per-IP auth rate limits (ADR-57) and audit logging, so
 * trusting X-Forwarded-For is a security decision: any hop that is trusted
 * but actually client-reachable lets an attacker forge a fresh `req.ip` per
 * request and bypass per-IP throttling entirely. The default is therefore
 * FALSE — correct for local dev, and for any deployment where the api
 * container's port is reachable from outside the host (API_BIND_ADDR=0.0.0.0,
 * the pre-domain state; see DEPLOY.md §6). Set TRUST_PROXY only when a
 * reverse proxy that sanitizes client-supplied X-Forwarded-For fronts the API
 * — in this stack, Caddy's api.<domain> block, with the container port left
 * on its 127.0.0.1 default so Caddy is the only way in. Caddy sanitizes only
 * from v2.7 onward; older versions appended, and `true` takes the LEFTMOST
 * XFF entry. That pairing cannot be checked from inside this process (it
 * cannot see the host's port mapping), so it is enforced on the deploy path
 * by scripts/deploy.sh instead — a hand-run `docker compose up -d` bypasses
 * that gate. See DECISIONS.md ADR-58.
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
