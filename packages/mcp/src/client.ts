import type { McpConfig } from './config.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type QueryValue =
  string | number | boolean | readonly string[] | undefined;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  accept?: string;
}

export class RtjApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errorCode?: string,
    public readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'RtjApiError';
  }
}

const NON_NEGATIVE_INT_REGEX = /^\d+$/;

function formatTransportError(err: unknown): string {
  if (!(err instanceof Error)) {
    return String(err);
  }
  const cause = (err as Error & { cause?: unknown }).cause;
  if (
    cause instanceof Error &&
    cause.message &&
    cause.message !== err.message
  ) {
    return `${err.message} (${cause.message})`;
  }
  if (typeof cause === 'string' && cause.length > 0) {
    return `${err.message} (${cause})`;
  }
  return err.message;
}

/**
 * Validates and URL-encodes a single dynamic path segment so LLM-supplied
 * values can never perform path traversal (`../`, embedded `/`, `\`, NUL).
 */
export function encodePathSegment(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0')
  ) {
    throw new Error(`Invalid ${fieldName} path parameter`);
  }
  return encodeURIComponent(trimmed);
}

export class RtjApiClient {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: McpConfig,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.fetchImpl = fetchImpl;
  }

  async requestJson<T>(
    method: HttpMethod,
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const res = await this.send(method, path, {
      ...options,
      accept: options.accept ?? 'application/json',
    });
    if (res.status === 204) {
      return undefined as T;
    }
    const text = await this.readBodyText(method, path, res);
    if (text.trim().length === 0) {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new RtjApiError(
        res.status,
        this.redact(
          `Expected JSON response from ${method} ${path}, got non-JSON body: ${text.slice(0, 200)}`,
        ),
      );
    }
  }

  async requestText(
    method: HttpMethod,
    path: string,
    options: RequestOptions = {},
  ): Promise<string> {
    const res = await this.send(method, path, options);
    return this.readBodyText(method, path, res);
  }

  private async readBodyText(
    method: HttpMethod,
    path: string,
    res: Response,
  ): Promise<string> {
    try {
      return await res.text();
    } catch (err: unknown) {
      throw new RtjApiError(
        0,
        this.redact(
          `Network error reading body from ${method} ${path}: ${formatTransportError(err)}`,
        ),
      );
    }
  }

  private async send(
    method: HttpMethod,
    path: string,
    options: RequestOptions,
  ): Promise<Response> {
    const url = this.buildUrl(path, options.query);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiToken}`,
    };
    if (options.accept) {
      headers.Accept = options.accept;
    }
    let bodyText: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyText = JSON.stringify(options.body);
    }

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: bodyText,
        // Never follow redirects automatically so Authorization is never sent
        // to an unexpected origin.
        redirect: 'error',
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (err: unknown) {
      throw new RtjApiError(
        0,
        this.redact(
          `Network error calling ${method} ${path}: ${formatTransportError(err)}`,
        ),
      );
    }

    if (!res.ok) {
      throw await this.buildApiError(method, path, res);
    }
    return res;
  }

  private buildUrl(path: string, query?: Record<string, QueryValue>): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${this.config.apiBase}${normalizedPath}`);
    if (query) {
      for (const [key, raw] of Object.entries(query)) {
        if (raw === undefined) continue;
        if (Array.isArray(raw)) {
          if (raw.length > 0) {
            url.searchParams.set(key, raw.join(','));
          }
        } else {
          url.searchParams.set(key, String(raw));
        }
      }
    }
    return url.toString();
  }

  private async buildApiError(
    method: HttpMethod,
    path: string,
    res: Response,
  ): Promise<RtjApiError> {
    const retryAfterHeader = res.headers.get('retry-after')?.trim();
    const validRetryAfter =
      retryAfterHeader && NON_NEGATIVE_INT_REGEX.test(retryAfterHeader)
        ? Number.parseInt(retryAfterHeader, 10)
        : undefined;

    const rawBody = await res.text().catch(() => '');
    const contentType = res.headers.get('content-type') ?? '';
    let detail: string | undefined;
    let errorCode: string | undefined;

    if (contentType.includes('application/json') && rawBody.trim().length > 0) {
      try {
        const parsed: unknown = JSON.parse(rawBody);
        if (typeof parsed === 'object' && parsed !== null) {
          const record = parsed as Record<string, unknown>;
          if (
            typeof record.errorCode === 'string' &&
            record.errorCode.trim().length > 0
          ) {
            errorCode = this.redact(record.errorCode);
          }
          if (
            Array.isArray(record.message) &&
            record.message.every((m): m is string => typeof m === 'string')
          ) {
            detail = record.message.join('; ');
          } else if (typeof record.message === 'string') {
            detail = record.message;
          } else if (typeof record.error === 'string') {
            detail = record.error;
          }
        }
      } catch {
        // Fall through to plain-text snippet below.
      }
    }

    if (detail === undefined && rawBody.trim().length > 0) {
      detail = rawBody.replace(/\s+/g, ' ').trim().slice(0, 200);
    }

    let message = `HTTP ${res.status} from ${method} ${path}`;
    if (detail) {
      message = `${message}: ${detail}`;
    }
    if (validRetryAfter !== undefined) {
      message = `${message} (retry after ${validRetryAfter}s)`;
    }

    return new RtjApiError(
      res.status,
      this.redact(message),
      errorCode,
      validRetryAfter,
    );
  }

  private redact(text: string): string {
    return text.replaceAll(this.config.apiToken, '[REDACTED]');
  }
}
