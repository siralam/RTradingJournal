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
  const response = await apiRequest(endpoint, options);
  // Handle empty bodies (204 No Content / some DELETEs)
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

/**
 * Fetches a binary response (currently: a support screenshot the API proxies
 * out of object storage, ADR-74).
 *
 * Shares `apiRequest` with `apiClient` because auth injection, the 401 hook
 * and the ApiError contract are the SAME rule — only the response parsing
 * differs, so that is the only thing that lives here.
 */
export async function apiClientBlob(
  endpoint: string,
  options: RequestOptions = {},
): Promise<Blob> {
  const response = await apiRequest(endpoint, options);
  return response.blob();
}

/**
 * The shared half: build the URL, attach auth, and turn a non-2xx into an
 * ApiError (firing the unauthorized hook on a 401). Callers parse the body.
 */
async function apiRequest(
  endpoint: string,
  options: RequestOptions = {},
): Promise<Response> {
  const { method = 'GET', body, auth = true, params, credentials } = options;

  // A FormData body is a multipart upload: let the browser set
  // `Content-Type: multipart/form-data; boundary=…` itself (setting it manually
  // would omit the boundary and corrupt the request). For every other body we
  // send JSON.
  const isFormData =
    typeof FormData !== 'undefined' && body instanceof FormData;

  const headers: Record<string, string> = {};
  if (body !== undefined && !isFormData)
    headers['Content-Type'] = 'application/json';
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
  if (body !== undefined)
    init.body = isFormData ? (body as FormData) : JSON.stringify(body);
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

  return response;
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
  return errorCodeOf(error) === 'FX_RATES_UNAVAILABLE';
}

// --- Price-unavailable detection ---

/**
 * Returns true when the error is the backend's `PRICE_DATA_UNAVAILABLE` 503 —
 * the metrics endpoint refused to serve a NAV computed with a missing live
 * price (a held position's price is absent even after the server's self-heal
 * poll window). The FX twin of {@link isFxRatesUnavailableError}: same
 * banner-plus-`--` degradation, different copy.
 */
export function isPriceDataUnavailableError(error: unknown): boolean {
  return errorCodeOf(error) === 'PRICE_DATA_UNAVAILABLE';
}

/**
 * The tickers named by a `PRICE_DATA_UNAVAILABLE` 503, for the banner copy.
 * Empty array when the error is anything else (or the payload is malformed) —
 * the caller then shows the generic no-ticker variant of the message.
 */
export function priceDataUnavailableTickers(error: unknown): string[] {
  if (!isPriceDataUnavailableError(error)) return [];
  const details = (error as ApiError).details as { tickers?: unknown };
  return Array.isArray(details.tickers)
    ? details.tickers.filter((t): t is string => typeof t === 'string')
    : [];
}

/**
 * The backend's machine-readable `errorCode` from an ApiError body, if any.
 * Callers switch on this rather than on the server's message, which is
 * English-only and not meant for display.
 */
export function apiErrorCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const details = error.details as { errorCode?: unknown } | undefined;
  return typeof details?.errorCode === 'string' ? details.errorCode : undefined;
}

/** Shared 503 `errorCode` extraction for the two detectors above. */
function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.status !== 503) return undefined;
  const details = error.details;
  if (
    details &&
    typeof details === 'object' &&
    'errorCode' in details &&
    typeof (details as { errorCode?: unknown }).errorCode === 'string'
  ) {
    return (details as { errorCode: string }).errorCode;
  }
  return undefined;
}

// --- User-safe error reference ---

/**
 * A short, user-safe reference TOKEN for an error-state "code" line (e.g. `503`
 * or a public `errorCode` like `FX_RATES_UNAVAILABLE`). Surfaces only the HTTP
 * status — a standard, non-sensitive signal — and a known public `errorCode`
 * when the backend sends one; it never exposes the server message or stack
 * trace, which could leak implementation details. Returns `undefined` for
 * non-HTTP failures (e.g. the network dropped) so the caller simply omits the
 * code line.
 *
 * This returns the raw token only — the caller owns presentation (the localized
 * "Error · {{code}}" label lives in the view, not here, so it stays out of this
 * framework-free util and gets translated).
 */
export function errorReferenceCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.status <= 0) return undefined;
  const details = error.details;
  if (
    details &&
    typeof details === 'object' &&
    'errorCode' in details &&
    typeof (details as { errorCode?: unknown }).errorCode === 'string'
  ) {
    return (details as { errorCode: string }).errorCode;
  }
  return String(error.status);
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
