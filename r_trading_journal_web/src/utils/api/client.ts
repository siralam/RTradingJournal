const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:3001';

// ============================================================================
// API CLIENT INFRASTRUCTURE
// ============================================================================

/** Custom error class carrying HTTP status code and optional server-provided details. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// --- Token management ---

let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

// --- 401 handler ---

let unauthorizedHandler: (() => void) | null = null;

/**
 * Register a callback invoked when an authenticated request receives a 401.
 * Typically wired to your logout / redirect-to-login logic.
 * Pass `null` to unregister.
 */
export function onUnauthorized(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

// --- Core fetch wrapper ---

export interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Set to false for unauthenticated endpoints (login, signup). Default true. */
  auth?: boolean;
  params?: Record<string, string | number | undefined>;
  /**
   * Forwarded to `fetch`'s `credentials` option. Default is fetch's own
   * default (`same-origin`). Set to `'include'` for onboarding endpoints
   * that need the trusted-device cookie (`r_tj_td`) to ride on cross-site
   * dev requests. Opt-in per call so non-cookie endpoints don't broadcast
   * cookies unnecessarily.
   */
  credentials?: RequestCredentials;
}

/**
 * Centralised fetch wrapper.
 *  – Injects Authorization header when `auth` is true (default)
 *  – Parses JSON responses (handles empty bodies for 204 / DELETE)
 *  – On non-2xx responses throws ApiError with the server message
 *  – On 401 for authenticated requests, calls the registered unauthorizedHandler
 */
export async function apiClient<T>(
  endpoint: string,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, auth = true, params, credentials } = options;

  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && accessToken) {
    headers['Authorization'] = `Bearer ${accessToken}`;
  }

  // Build URL with optional query string
  let url = `${API_BASE}${endpoint}`;
  if (params) {
    const sp = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) sp.set(key, String(value));
    }
    const qs = sp.toString();
    if (qs) url += `?${qs}`;
  }

  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  if (credentials !== undefined) init.credentials = credentials;

  const response = await fetch(url, init);

  // --- Error handling ---
  if (!response.ok) {
    let errorMessage = `Request failed: ${response.statusText}`;
    let errorDetails: unknown;

    try {
      const data = await response.json();
      errorDetails = data;
      // NestJS returns { message, statusCode, error }
      errorMessage = data.message || data.error || errorMessage;
    } catch {
      // body wasn't JSON — keep the default message
    }

    if (response.status === 401 && auth) {
      unauthorizedHandler?.();
    }

    throw new ApiError(response.status, errorMessage, errorDetails);
  }

  // Handle empty bodies (204 No Content / some DELETEs)
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

// --- FX-unavailable detection ---

/**
 * Returns true when the error is the backend's `FX_RATES_UNAVAILABLE`
 * 503 — i.e. the metrics endpoint could not compute base-currency
 * aggregates because an FX rate was missing. Other failures (auth lapse,
 * 500s, network) return false so callers don't surface FX-specific copy
 * for unrelated outages.
 */
export function isFxRatesUnavailableError(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 503) return false;
  const details = error.details;
  if (
    details &&
    typeof details === 'object' &&
    'errorCode' in details &&
    (details as { errorCode?: unknown }).errorCode === 'FX_RATES_UNAVAILABLE'
  ) {
    return true;
  }
  return false;
}

// --- Paginated response type ---

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}
