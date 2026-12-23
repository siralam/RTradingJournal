import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  FUTU_API_BASE_URL,
  FUTU_MAX_CHUNK_DAYS,
  FUTU_MAX_RESPONSE_BYTES,
  FUTU_MIN_REQUEST_GAP_MS,
  FutuApiErrorCode,
  type FutuApiErrorCodeType,
} from '../broker-sync.constants';
import { FutuPrivateKeyError, buildFutuAuthHeaders } from './futu-auth.signer';
import { isFutuCryptoAccount } from './futu-market-map';
import type {
  FutuAuthorizedAccountsData,
  FutuAuthorizedAccountSummary,
  FutuCashLog,
  FutuCashLogsData,
  FutuCredentialBundle,
  FutuCryptoEnvelope,
  FutuCryptoFill,
  FutuCryptoFillsData,
  FutuFillsHistoryData,
  FutuOrder,
  FutuOrderFeeResponse,
  FutuOrderFill,
  FutuOrdersHistoryData,
  FutuSecuritiesEnvelope,
  FutuServerTimeResponse,
} from './futu-openapi.types';

export const FUTU_OPENAPI_CLIENT_OPTIONS = Symbol(
  'FUTU_OPENAPI_CLIENT_OPTIONS',
);

export interface FutuOpenApiClientOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  baseUrl?: string;
  minRequestGapMs?: number;
  requestTimeoutMs?: number;
  maxResponseBytes?: number;
  maxRetries?: number;
  initialRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  maxPages?: number;
}

export class FutuApiError extends Error {
  constructor(
    public readonly code: FutuApiErrorCodeType,
    message: string,
    public readonly httpStatus?: number,
    public readonly upstreamCode?: number | string,
  ) {
    super(message);
    this.name = 'FutuApiError';
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_INITIAL_RETRY_DELAY_MS = 1_000;
const DEFAULT_MAX_RETRY_DELAY_MS = 10_000;
const DEFAULT_MAX_PAGES = 200;
const ORDER_DETAILS_BATCH_SIZE = 49;
const MAX_CRYPTO_CHUNK_US = BigInt(FUTU_MAX_CHUNK_DAYS) * 86_400_000_000n;

interface RateLimitSignal {
  isRateLimited: true;
  message: string;
  httpStatus?: number;
  upstreamCode?: number | string;
}

interface RawResponseResult {
  status: number;
  text: string;
}

function sanitizeMessage(raw: string, creds?: FutuCredentialBundle): string {
  if (!creds) return raw;
  let output = raw;
  const secrets = [creds.appKey.trim(), creds.privateKeyPem.trim()];
  for (const secret of secrets) {
    if (!secret) continue;
    output = output.replaceAll(secret, '[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      output = output.replaceAll(encoded, '[REDACTED]');
    }
  }
  return output;
}

function cancelBody(response: Response): void {
  if (response.body) {
    void response.body.cancel().catch(() => undefined);
  }
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
  creds?: FutuCredentialBundle,
): Promise<string> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      cancelBody(response);
      throw new FutuApiError(
        FutuApiErrorCode.RESPONSE_TOO_LARGE,
        `Futu OpenAPI response exceeded ${maxBytes} bytes`,
        response.status,
      );
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new FutuApiError(
        FutuApiErrorCode.RESPONSE_TOO_LARGE,
        `Futu OpenAPI response exceeded ${maxBytes} bytes`,
        response.status,
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new FutuApiError(
          FutuApiErrorCode.RESPONSE_TOO_LARGE,
          `Futu OpenAPI response exceeded ${maxBytes} bytes`,
          response.status,
        );
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof FutuApiError) throw error;
    const message = error instanceof Error ? error.message : 'stream failure';
    throw new FutuApiError(
      FutuApiErrorCode.UPSTREAM_UNAVAILABLE,
      `Futu OpenAPI response read failed: ${sanitizeMessage(message, creds)}`,
      response.status,
    );
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function extractErrorMeta(payload: unknown): {
  code?: number;
  errcode?: number;
  retCode?: number;
  message?: string;
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {};
  }
  const obj = payload as Record<string, unknown>;
  const message =
    typeof obj.errmsg === 'string'
      ? obj.errmsg
      : typeof obj.msg === 'string'
        ? obj.msg
        : undefined;
  return {
    code: asFiniteNumber(obj.code),
    errcode: asFiniteNumber(obj.errcode),
    retCode: asFiniteNumber(obj.ret_code),
    message,
  };
}

function isClockOrSignatureError(meta: {
  code?: number;
  errcode?: number;
}): boolean {
  return meta.code === -12006 || meta.errcode === -12006;
}

function isRateLimitError(
  status: number,
  meta: { code?: number; retCode?: number },
): boolean {
  return (
    status === 429 ||
    meta.code === -12011 ||
    meta.retCode === -11 ||
    meta.retCode === -13
  );
}

function mapUpstreamError(
  status: number,
  meta: {
    code?: number;
    errcode?: number;
    retCode?: number;
    message?: string;
  },
  creds?: FutuCredentialBundle,
): FutuApiError {
  const upstreamCode = meta.errcode ?? meta.code ?? meta.retCode;
  const detail = meta.message
    ? sanitizeMessage(meta.message, creds)
    : `Futu OpenAPI returned HTTP ${status}`;

  if (status === 401 || meta.code === -12006 || meta.code === -12102) {
    return new FutuApiError(
      FutuApiErrorCode.TOKEN_EXPIRED,
      detail,
      status,
      upstreamCode,
    );
  }
  if (status === 439 || meta.code === -12009 || meta.errcode === 485210003) {
    return new FutuApiError(
      FutuApiErrorCode.INSUFFICIENT_PERMISSION,
      detail,
      status,
      upstreamCode,
    );
  }
  if (isRateLimitError(status, meta)) {
    return new FutuApiError(
      FutuApiErrorCode.RATE_LIMITED,
      detail,
      status,
      upstreamCode,
    );
  }
  if (status === 504 || meta.code === -12301 || status >= 500) {
    return new FutuApiError(
      FutuApiErrorCode.UPSTREAM_UNAVAILABLE,
      detail,
      status,
      upstreamCode,
    );
  }
  return new FutuApiError(
    FutuApiErrorCode.INVALID_RESPONSE,
    detail,
    status,
    upstreamCode,
  );
}

function buildQueryString(
  entries: Array<[string, string | number | undefined]>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  return params.toString();
}

function splitMicrosecondRange(
  startUs: string,
  endUs: string,
): Array<{ startUs: string; endUs: string }> {
  const start = BigInt(startUs);
  const end = BigInt(endUs);
  if (start > end) return [];
  const ranges: Array<{ startUs: string; endUs: string }> = [];
  let cursor = start;
  while (cursor <= end) {
    const candidateEnd = cursor + MAX_CRYPTO_CHUNK_US - 1n;
    const chunkEnd = candidateEnd < end ? candidateEnd : end;
    ranges.push({ startUs: cursor.toString(), endUs: chunkEnd.toString() });
    cursor = chunkEnd + 1n;
  }
  return ranges;
}

@Injectable()
export class FutuOpenApiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly baseUrl: string;
  private readonly minRequestGapMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxRetries: number;
  private readonly initialRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly maxPages: number;
  private lastRequestAtMs: number | null = null;
  private paceQueue: Promise<void> = Promise.resolve();
  private clockOffsetMs = 0;

  constructor(
    @Optional()
    @Inject(FUTU_OPENAPI_CLIENT_OPTIONS)
    options: FutuOpenApiClientOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepFn =
      options.sleep ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowFn = options.now ?? (() => Date.now());
    this.baseUrl = (options.baseUrl ?? FUTU_API_BASE_URL).replace(/\/$/, '');
    this.minRequestGapMs = options.minRequestGapMs ?? FUTU_MIN_REQUEST_GAP_MS;
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? FUTU_MAX_RESPONSE_BYTES;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.initialRetryDelayMs =
      options.initialRetryDelayMs ?? DEFAULT_INITIAL_RETRY_DELAY_MS;
    this.maxRetryDelayMs =
      options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
    this.maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  }

  async getServerTimeMs(): Promise<number> {
    const res = await this.executeRawRequest({
      method: 'GET',
      path: '/api/v1.0/server-time',
    });
    if (res.status < 200 || res.status >= 300) {
      throw mapUpstreamError(res.status, this.safeExtractMeta(res.text));
    }
    const parsed = this.parseJson<FutuServerTimeResponse>(res.text);
    const ms = Number(parsed.server_time_ms);
    if (!Number.isFinite(ms) || ms <= 0) {
      throw new FutuApiError(
        FutuApiErrorCode.INVALID_RESPONSE,
        'Futu server-time response missing valid server_time_ms',
        res.status,
      );
    }
    return ms;
  }

  async getAuthorizedAccounts(
    creds: FutuCredentialBundle,
  ): Promise<FutuAuthorizedAccountSummary[]> {
    const data = await this.requestSecurities<FutuAuthorizedAccountsData>({
      creds,
      method: 'GET',
      path: '/api/v1.0/accounts/authorized_trd_accs',
    });
    const rawAccounts = Array.isArray(data?.accounts) ? data.accounts : [];
    const summaries: FutuAuthorizedAccountSummary[] = [];
    for (const acc of rawAccounts) {
      // Never read numeric account_id (exceeds JS MAX_SAFE_INTEGER) or card numbers.
      const accountId =
        typeof acc.account_id_str === 'string' ? acc.account_id_str.trim() : '';
      if (!accountId) continue;
      const enableMarkets = Array.isArray(acc.enable_market)
        ? acc.enable_market.filter(
            (m): m is number => typeof m === 'number' && Number.isInteger(m),
          )
        : [];
      summaries.push({
        accountId,
        displayName:
          typeof acc.display_name === 'string' ? acc.display_name.trim() : '',
        securityFirm:
          typeof acc.security_firm === 'string' ? acc.security_firm.trim() : '',
        enableMarkets,
        accType: typeof acc.acc_type === 'string' ? acc.acc_type.trim() : '',
        isCrypto: isFutuCryptoAccount(enableMarkets),
      });
    }
    return summaries;
  }

  async getHistoricalOrders(
    creds: FutuCredentialBundle,
    accountId: string,
    params: { trdMarket: string; startUs: string; endUs: string },
  ): Promise<FutuOrder[]> {
    const path = `/api/v1.0/accounts/${encodeURIComponent(accountId)}/orders_history`;
    return this.paginate(async (pageFlag) => {
      const data = await this.requestSecurities<FutuOrdersHistoryData>({
        creds,
        method: 'GET',
        path,
        queryString: buildQueryString([
          ['trd_market', params.trdMarket],
          ['start', params.startUs],
          ['end', params.endUs],
          ['page_size', 100],
          ['page_flag', pageFlag],
        ]),
      });
      return {
        items: Array.isArray(data?.orders) ? data.orders : [],
        pageFlag: data?.page_flag,
        completed: data?.completed === true,
      };
    });
  }

  async getOrderDetails(
    creds: FutuCredentialBundle,
    accountId: string,
    exchange: string,
    orderIds: string[],
  ): Promise<FutuOrder[]> {
    const uniqueIds = Array.from(
      new Set(orderIds.map((id) => id.trim()).filter(Boolean)),
    );
    if (uniqueIds.length === 0) return [];
    const path = `/api/v1.0/accounts/${encodeURIComponent(accountId)}/orders/detail`;
    const results: FutuOrder[] = [];
    for (let i = 0; i < uniqueIds.length; i += ORDER_DETAILS_BATCH_SIZE) {
      const batch = uniqueIds.slice(i, i + ORDER_DETAILS_BATCH_SIZE);
      const data = await this.requestSecurities<FutuOrder[]>({
        creds,
        method: 'POST',
        path,
        body: JSON.stringify({ exchange, order_ids: batch }),
      });
      if (Array.isArray(data)) {
        results.push(...data);
      }
    }
    return results;
  }

  async getHistoricalFills(
    creds: FutuCredentialBundle,
    accountId: string,
    params: { trdMarket: string; startUs: string; endUs: string },
  ): Promise<FutuOrderFill[]> {
    const path = `/api/v1.0/accounts/${encodeURIComponent(accountId)}/fills_history`;
    return this.paginate(async (pageFlag) => {
      const data = await this.requestSecurities<FutuFillsHistoryData>({
        creds,
        method: 'GET',
        path,
        queryString: buildQueryString([
          ['trd_market', params.trdMarket],
          ['start', params.startUs],
          ['end', params.endUs],
          ['page_size', 50],
          ['page_flag', pageFlag],
        ]),
      });
      return {
        items: Array.isArray(data?.order_fills) ? data.order_fills : [],
        pageFlag: data?.page_flag,
        completed: data?.completed === true,
      };
    });
  }

  async getTodayFills(
    creds: FutuCredentialBundle,
    accountId: string,
    params: { trdMarket: string },
  ): Promise<FutuOrderFill[]> {
    const path = `/api/v1.0/accounts/${encodeURIComponent(accountId)}/order_fills`;
    return this.paginate(async (pageFlag) => {
      const data = await this.requestSecurities<FutuFillsHistoryData>({
        creds,
        method: 'GET',
        path,
        queryString: buildQueryString([
          ['trd_market', params.trdMarket],
          ['page_size', 100],
          ['page_flag', pageFlag],
        ]),
      });
      return {
        items: Array.isArray(data?.order_fills) ? data.order_fills : [],
        pageFlag: data?.page_flag,
        completed: data?.completed === true,
      };
    });
  }

  async getOrderFees(
    creds: FutuCredentialBundle,
    accountId: string,
    orderId: string,
  ): Promise<FutuOrderFeeResponse | null> {
    const path = `/api/v1.0/accounts/${encodeURIComponent(accountId)}/orders/${encodeURIComponent(orderId)}/fees`;
    const data = await this.requestSecurities<FutuOrderFeeResponse>({
      creds,
      method: 'GET',
      path,
    });
    return data ?? null;
  }

  async getCashLogs(
    creds: FutuCredentialBundle,
    accountId: string,
    params: { beginTimeUs: string; endTimeUs: string },
  ): Promise<FutuCashLog[]> {
    const path = `/api/v1.0/accounts/${encodeURIComponent(accountId)}/cash_logs`;
    return this.paginate(async (pageFlag) => {
      const data = await this.requestSecurities<FutuCashLogsData>({
        creds,
        method: 'GET',
        path,
        queryString: buildQueryString([
          ['begin_time', params.beginTimeUs],
          ['end_time', params.endTimeUs],
          ['page_size', 20],
          ['page_flag', pageFlag],
        ]),
      });
      return {
        items: Array.isArray(data?.cash_logs) ? data.cash_logs : [],
        pageFlag: data?.page_flag,
        completed: data?.completed === true,
      };
    });
  }

  async getCryptoFillHistory(
    creds: FutuCredentialBundle,
    accountId: string,
    params: { startTimeUs: string; endTimeUs: string },
  ): Promise<FutuCryptoFill[]> {
    const path = `/api/v1/crypto/accounts/${encodeURIComponent(accountId)}/fills/history`;
    const chunks = splitMicrosecondRange(params.startTimeUs, params.endTimeUs);
    const allFills: FutuCryptoFill[] = [];
    for (const chunk of chunks) {
      const fills = await this.paginate(async (pageFlag) => {
        const data = await this.requestCrypto<FutuCryptoFillsData>({
          creds,
          method: 'GET',
          path,
          queryString: buildQueryString([
            ['start_time', chunk.startUs],
            ['end_time', chunk.endUs],
            ['page_size', 50],
            ['page_flag', pageFlag],
          ]),
        });
        return {
          items: Array.isArray(data?.fills) ? data.fills : [],
          pageFlag: data?.page_flag,
          completed: data?.completed === true,
        };
      });
      allFills.push(...fills);
    }
    return allFills;
  }

  private async paginate<T>(
    fetchPage: (pageFlag: string | undefined) => Promise<{
      items: T[];
      pageFlag?: string;
      completed: boolean;
    }>,
  ): Promise<T[]> {
    const all: T[] = [];
    const seenFlags = new Set<string>();
    let pageFlag: string | undefined;

    for (let page = 0; page < this.maxPages; page += 1) {
      const res = await fetchPage(pageFlag);
      all.push(...res.items);
      if (res.completed) break;
      const nextFlag =
        typeof res.pageFlag === 'string' ? res.pageFlag.trim() : '';
      if (!nextFlag || seenFlags.has(nextFlag)) break;
      seenFlags.add(nextFlag);
      pageFlag = nextFlag;
    }

    return all;
  }

  private async requestSecurities<T>(params: {
    creds: FutuCredentialBundle;
    method: 'GET' | 'POST';
    path: string;
    queryString?: string;
    body?: string;
  }): Promise<T | undefined> {
    return this.executeSignedWithRetries<T>(params, (text, status) => {
      const envelope = this.parseJson<FutuSecuritiesEnvelope<T>>(text);
      const meta = extractErrorMeta(envelope);
      if (status < 200 || status >= 300) {
        if (isRateLimitError(status, meta)) {
          return {
            retry: {
              isRateLimited: true,
              message: meta.message ?? `Futu rate limit (HTTP ${status})`,
              httpStatus: status,
              upstreamCode: meta.errcode ?? meta.code ?? meta.retCode,
            },
          };
        }
        throw mapUpstreamError(status, meta, params.creds);
      }
      if (envelope.s === 'ok') {
        return { value: envelope.d };
      }
      if (isRateLimitError(status, meta)) {
        return {
          retry: {
            isRateLimited: true,
            message: meta.message ?? 'Futu OpenAPI rate limit exceeded',
            httpStatus: status,
            upstreamCode: meta.errcode ?? meta.code ?? meta.retCode,
          },
        };
      }
      throw mapUpstreamError(status, meta, params.creds);
    });
  }

  private async requestCrypto<T>(params: {
    creds: FutuCredentialBundle;
    method: 'GET' | 'POST';
    path: string;
    queryString?: string;
    body?: string;
  }): Promise<T | undefined> {
    return this.executeSignedWithRetries<T>(params, (text, status) => {
      const envelope = this.parseJson<FutuCryptoEnvelope<T>>(text);
      const meta = extractErrorMeta(envelope);
      if (status < 200 || status >= 300) {
        if (isRateLimitError(status, meta)) {
          return {
            retry: {
              isRateLimited: true,
              message: meta.message ?? `Futu rate limit (HTTP ${status})`,
              httpStatus: status,
              upstreamCode: meta.code ?? meta.retCode,
            },
          };
        }
        throw mapUpstreamError(status, meta, params.creds);
      }
      if (envelope.code === 0) {
        return { value: envelope.data };
      }
      if (isRateLimitError(status, meta)) {
        return {
          retry: {
            isRateLimited: true,
            message: meta.message ?? 'Futu OpenAPI rate limit exceeded',
            httpStatus: status,
            upstreamCode: meta.code ?? meta.retCode,
          },
        };
      }
      throw mapUpstreamError(status, meta, params.creds);
    });
  }

  private async executeSignedWithRetries<T>(
    params: {
      creds: FutuCredentialBundle;
      method: 'GET' | 'POST';
      path: string;
      queryString?: string;
      body?: string;
    },
    parse: (
      text: string,
      status: number,
    ) => { value?: T; retry?: RateLimitSignal },
  ): Promise<T | undefined> {
    let clockSynced = false;
    let rateLimitAttempts = 0;

    while (true) {
      let headers: Record<string, string>;
      try {
        headers = buildFutuAuthHeaders({
          appKey: params.creds.appKey,
          privateKeyPem: params.creds.privateKeyPem,
          method: params.method,
          path: params.path,
          queryString: params.queryString,
          body: params.body,
          timestampMs: this.nowFn() + this.clockOffsetMs,
        });
      } catch (error) {
        if (error instanceof FutuPrivateKeyError) {
          throw new FutuApiError(
            FutuApiErrorCode.INVALID_PRIVATE_KEY,
            error.message,
          );
        }
        throw error;
      }

      if (params.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const res = await this.executeRawRequest({
        method: params.method,
        path: params.path,
        queryString: params.queryString,
        body: params.body,
        headers,
        creds: params.creds,
      });

      const meta = this.safeExtractMeta(res.text);
      if (!clockSynced && isClockOrSignatureError(meta)) {
        clockSynced = true;
        const serverTimeMs = await this.getServerTimeMs();
        this.clockOffsetMs = serverTimeMs - this.nowFn();
        continue;
      }

      const outcome = parse(res.text, res.status);

      if (outcome.retry) {
        if (rateLimitAttempts >= this.maxRetries) {
          throw new FutuApiError(
            FutuApiErrorCode.RATE_LIMITED,
            sanitizeMessage(outcome.retry.message, params.creds),
            outcome.retry.httpStatus,
            outcome.retry.upstreamCode,
          );
        }
        const delayMs = Math.min(
          this.initialRetryDelayMs * 2 ** rateLimitAttempts,
          this.maxRetryDelayMs,
        );
        rateLimitAttempts += 1;
        await this.sleepFn(delayMs);
        continue;
      }

      return outcome.value;
    }
  }

  private async executeRawRequest(params: {
    method: 'GET' | 'POST';
    path: string;
    queryString?: string;
    body?: string;
    headers?: Record<string, string>;
    creds?: FutuCredentialBundle;
  }): Promise<RawResponseResult> {
    await this.acquireRequestSlot();
    const url = params.queryString
      ? `${this.baseUrl}${params.path}?${params.queryString}`
      : `${this.baseUrl}${params.path}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: params.method,
        headers: params.headers,
        body: params.body,
        redirect: 'error',
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'network error';
      throw new FutuApiError(
        FutuApiErrorCode.UPSTREAM_UNAVAILABLE,
        `Futu OpenAPI request failed: ${sanitizeMessage(message, params.creds)}`,
      );
    }

    const text = await readBodyWithLimit(
      response,
      this.maxResponseBytes,
      params.creds,
    );
    return { status: response.status, text };
  }

  private safeExtractMeta(text: string): {
    code?: number;
    errcode?: number;
    retCode?: number;
    message?: string;
  } {
    try {
      return extractErrorMeta(JSON.parse(text));
    } catch {
      return {};
    }
  }

  private parseJson<T>(text: string): T {
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new FutuApiError(
        FutuApiErrorCode.INVALID_RESPONSE,
        'Malformed JSON response from Futu OpenAPI',
      );
    }
  }

  private async acquireRequestSlot(): Promise<void> {
    const previous = this.paceQueue;
    let release!: () => void;
    this.paceQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      if (this.lastRequestAtMs !== null) {
        const elapsed = this.nowFn() - this.lastRequestAtMs;
        const waitMs = this.minRequestGapMs - elapsed;
        if (waitMs > 0) {
          await this.sleepFn(waitMs);
        }
      }
      this.lastRequestAtMs = this.nowFn();
    } finally {
      release();
    }
  }
}
