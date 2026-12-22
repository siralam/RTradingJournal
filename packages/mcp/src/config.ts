const API_TOKEN_REGEX = /^rtj_[0-9a-f]{64}$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 120_000;

export interface McpConfig {
  apiBase: string;
  apiToken: string;
  timeoutMs: number;
}

/**
 * Loads and validates MCP runtime configuration from environment variables.
 *
 * Security invariants:
 * - Requires `https://` for any non-loopback host so the API token never
 *   crosses a network in plaintext.
 * - Rejects embedded URL credentials (`user:pass@host`).
 * - Validates `rtj_<64 hex>` token shape at startup without ever echoing the
 *   token in error messages.
 */
export function loadConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): McpConfig {
  const rawBase = env.RTJ_API_BASE?.trim();
  if (!rawBase) {
    throw new Error(
      'RTJ_API_BASE is required (e.g. https://api.rtradingjournal.com or http://localhost:3001)',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawBase);
  } catch {
    throw new Error(`RTJ_API_BASE is not a valid URL: "${rawBase}"`);
  }

  if (parsed.username || parsed.password) {
    throw new Error('RTJ_API_BASE must not contain embedded credentials');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('RTJ_API_BASE must not contain query parameters or a hash');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(
      `RTJ_API_BASE must use https:// (or http:// for localhost only); got "${parsed.protocol}"`,
    );
  }
  if (parsed.protocol === 'http:' && !LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `RTJ_API_BASE must use https:// for non-loopback host "${parsed.hostname}"`,
    );
  }

  const apiBase = parsed.toString().replace(/\/+$/, '');

  const apiToken = env.RTJ_API_TOKEN?.trim();
  if (!apiToken) {
    throw new Error('RTJ_API_TOKEN is required (expected rtj_<64 hex>)');
  }
  if (!API_TOKEN_REGEX.test(apiToken)) {
    throw new Error(
      'RTJ_API_TOKEN has invalid format (expected rtj_ followed by 64 lowercase hex characters)',
    );
  }

  let timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS;
  const rawTimeout = env.RTJ_REQUEST_TIMEOUT_MS?.trim();
  if (rawTimeout) {
    const parsedTimeout = Number(rawTimeout);
    if (
      !Number.isInteger(parsedTimeout) ||
      parsedTimeout < MIN_TIMEOUT_MS ||
      parsedTimeout > MAX_TIMEOUT_MS
    ) {
      throw new Error(
        `RTJ_REQUEST_TIMEOUT_MS must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
      );
    }
    timeoutMs = parsedTimeout;
  }

  return { apiBase, apiToken, timeoutMs };
}
