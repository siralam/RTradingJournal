import { Inject, Injectable, Optional } from '@nestjs/common';
import { shiftDay } from '@rtj/shared';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  IBKR_FLEX_BASE_URL,
  IBKR_FLEX_MAX_CHUNK_DAYS,
  IBKR_FLEX_MAX_RESPONSE_BYTES,
  IBKR_FLEX_MIN_REQUEST_GAP_MS,
  IbkrFlexError,
  type IbkrFlexErrorCode,
} from '../broker-sync.constants';

export const IBKR_FLEX_CLIENT_OPTIONS = Symbol('IBKR_FLEX_CLIENT_OPTIONS');

export interface DateRangeChunk {
  from: string;
  to: string;
}

export interface IbkrFlexClientOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  baseUrl?: string;
  minRequestGapMs?: number;
  initialPollDelayMs?: number;
  maxPollDelayMs?: number;
  maxPollMs?: number;
  requestTimeoutMs?: number;
  maxResponseBytes?: number;
}

export class IbkrFlexApiError extends Error {
  constructor(
    public readonly code: IbkrFlexErrorCode,
    message: string,
    public readonly ibkrCode?: string,
  ) {
    super(message);
    this.name = 'IbkrFlexApiError';
  }
}

interface ParsedFlexResponse {
  hasFlexQueryResponse: boolean;
  statementResponse?: {
    status?: string;
    referenceCode?: string;
    errorCode?: string;
    errorMessage?: string;
  };
}

const ISO_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const NUMERIC_IBKR_CODE_PATTERN = /^\d{1,10}$/;
const DEFAULT_INITIAL_POLL_DELAY_MS = IBKR_FLEX_MIN_REQUEST_GAP_MS;
const DEFAULT_MAX_POLL_DELAY_MS = 10_000;
const DEFAULT_MAX_POLL_MS = 60_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

const responseXmlParser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  trimValues: true,
});

function decodePredefinedXmlEntities(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot|apos);/g,
    (_, entity: string): string => {
      switch (entity) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default:
          return `&${entity};`;
      }
    },
  );
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function isValidIsoDay(day: string): boolean {
  const match = ISO_DAY_PATTERN.exec(day);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, date));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === date
  );
}

/** Splits inclusive `[from, to]` UTC days into chunks of at most `maxDays` days because IBKR rejects ranges over 365 days. */
export function splitDateRangeIntoChunks(
  from: string,
  to: string,
  maxDays: number = IBKR_FLEX_MAX_CHUNK_DAYS,
): DateRangeChunk[] {
  if (!isValidIsoDay(from) || !isValidIsoDay(to)) {
    throw new RangeError('Dates must be valid YYYY-MM-DD strings');
  }
  if (!Number.isInteger(maxDays) || maxDays < 1) {
    throw new RangeError('maxDays must be a positive integer');
  }
  if (from > to) {
    throw new RangeError('from date must not be after to date');
  }
  const chunks: DateRangeChunk[] = [];
  let cursor = from;
  while (cursor <= to) {
    const candidateEnd = shiftDay(cursor, maxDays - 1);
    const end = candidateEnd < to ? candidateEnd : to;
    chunks.push({ from: cursor, to: end });
    cursor = shiftDay(end, 1);
  }
  return chunks;
}

function classifyIbkrCode(ibkrCode: string): IbkrFlexErrorCode {
  switch (ibkrCode) {
    case '1012':
    case '1015':
      return IbkrFlexError.TOKEN_EXPIRED;
    case '1014':
    case '1020':
      return IbkrFlexError.INVALID_QUERY_ID;
    case '1018':
      return IbkrFlexError.RATE_LIMITED;
    case '1003':
    case '1004':
    default:
      return IbkrFlexError.UPSTREAM_UNAVAILABLE;
  }
}

function safeIbkrCode(raw: string | undefined): string | undefined {
  return raw && NUMERIC_IBKR_CODE_PATTERN.test(raw) ? raw : undefined;
}

function sanitizeMessage(raw: string, token: string): string {
  const variants = new Set<string>();
  const trimmed = token.trim();
  for (const candidate of [token, trimmed]) {
    if (!candidate) continue;
    variants.add(candidate);
    const encoded = encodeURIComponent(candidate);
    variants.add(encoded);
    variants.add(encoded.toLowerCase());
    variants.add(escapeXml(candidate));
  }
  let output = raw;
  for (const variant of variants) {
    output = output.replaceAll(variant, '[REDACTED]');
  }
  return output;
}

function toCompactDate(isoDay: string): string {
  return isoDay.replaceAll('-', '');
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string'
    ? decodePredefinedXmlEntities(value.trim())
    : undefined;
}

function cancelBody(response: Response): void {
  if (response.body) {
    void response.body.cancel().catch(() => undefined);
  }
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
  token: string,
): Promise<string> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      cancelBody(response);
      throw new IbkrFlexApiError(
        IbkrFlexError.RESPONSE_TOO_LARGE,
        `IBKR Flex response exceeded ${maxBytes} bytes`,
      );
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new IbkrFlexApiError(
        IbkrFlexError.RESPONSE_TOO_LARGE,
        `IBKR Flex response exceeded ${maxBytes} bytes`,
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
        throw new IbkrFlexApiError(
          IbkrFlexError.RESPONSE_TOO_LARGE,
          `IBKR Flex response exceeded ${maxBytes} bytes`,
        );
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof IbkrFlexApiError) throw error;
    const message = error instanceof Error ? error.message : 'stream failure';
    throw new IbkrFlexApiError(
      IbkrFlexError.UPSTREAM_UNAVAILABLE,
      `IBKR Flex response read failed: ${sanitizeMessage(message, token)}`,
    );
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

function parseFlexResponse(xml: string): ParsedFlexResponse {
  if (XMLValidator.validate(xml) !== true) {
    throw new IbkrFlexApiError(
      IbkrFlexError.INVALID_XML,
      'Malformed XML response from IBKR Flex service',
    );
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = responseXmlParser.parse(xml) as Record<string, unknown>;
  } catch {
    throw new IbkrFlexApiError(
      IbkrFlexError.INVALID_XML,
      'Failed to parse XML response from IBKR Flex service',
    );
  }

  const rawStatement = parsed?.FlexStatementResponse;
  if (
    rawStatement &&
    typeof rawStatement === 'object' &&
    !Array.isArray(rawStatement)
  ) {
    const obj = rawStatement as Record<string, unknown>;
    return {
      hasFlexQueryResponse: false,
      statementResponse: {
        status: asString(obj.Status),
        referenceCode: asString(obj.ReferenceCode),
        errorCode: asString(obj.ErrorCode),
        errorMessage: asString(obj.ErrorMessage),
      },
    };
  }

  const hasFlexQueryResponse =
    parsed !== null &&
    typeof parsed === 'object' &&
    Object.prototype.hasOwnProperty.call(parsed, 'FlexQueryResponse') &&
    parsed.FlexQueryResponse !== undefined;

  return { hasFlexQueryResponse };
}

/** Thrown errors never include the Flex token. */
@Injectable()
export class IbkrFlexClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly baseUrl: string;
  private readonly minRequestGapMs: number;
  private readonly initialPollDelayMs: number;
  private readonly maxPollDelayMs: number;
  private readonly maxPollMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxResponseBytes: number;
  private lastRequestAtMs: number | null = null;
  private paceQueue: Promise<void> = Promise.resolve();

  constructor(
    @Optional()
    @Inject(IBKR_FLEX_CLIENT_OPTIONS)
    options: IbkrFlexClientOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepFn =
      options.sleep ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowFn = options.now ?? (() => Date.now());
    this.baseUrl = options.baseUrl ?? IBKR_FLEX_BASE_URL;
    this.minRequestGapMs =
      options.minRequestGapMs ?? IBKR_FLEX_MIN_REQUEST_GAP_MS;
    this.initialPollDelayMs =
      options.initialPollDelayMs ?? DEFAULT_INITIAL_POLL_DELAY_MS;
    this.maxPollDelayMs = options.maxPollDelayMs ?? DEFAULT_MAX_POLL_DELAY_MS;
    this.maxPollMs = options.maxPollMs ?? DEFAULT_MAX_POLL_MS;
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxResponseBytes =
      options.maxResponseBytes ?? IBKR_FLEX_MAX_RESPONSE_BYTES;
  }

  async fetchActivityXmlForRange(
    token: string,
    queryId: string,
    from: string,
    to: string,
  ): Promise<string[]> {
    const cleanToken = token.trim();
    const chunks = splitDateRangeIntoChunks(from, to, IBKR_FLEX_MAX_CHUNK_DAYS);
    const results: string[] = [];
    for (const chunk of chunks) {
      results.push(await this.fetchChunk(cleanToken, queryId, chunk));
    }
    return results;
  }

  async testCredentials(token: string, queryId: string): Promise<void> {
    const cleanToken = token.trim();
    const today = new Date(this.nowFn()).toISOString().slice(0, 10);
    // Yesterday is guaranteed closed in America/New_York even right after 00:00 UTC.
    const yesterday = shiftDay(today, -1);
    await this.fetchChunk(cleanToken, queryId, {
      from: yesterday,
      to: yesterday,
    });
  }

  private async fetchChunk(
    token: string,
    queryId: string,
    chunk: DateRangeChunk,
  ): Promise<string> {
    const refCode = await this.sendRequest(token, queryId, chunk);
    return this.pollStatement(token, refCode);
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

  private async sendRequest(
    token: string,
    queryId: string,
    chunk: DateRangeChunk,
  ): Promise<string> {
    const url =
      `${this.baseUrl}/SendRequest` +
      `?t=${encodeURIComponent(token)}` +
      `&q=${encodeURIComponent(queryId)}` +
      `&fd=${toCompactDate(chunk.from)}` +
      `&td=${toCompactDate(chunk.to)}` +
      `&v=3`;

    const body = await this.executeGet(url, token);
    const parsed = parseFlexResponse(body);
    const res = parsed.statementResponse;
    if (!res) {
      throw new IbkrFlexApiError(
        IbkrFlexError.INVALID_XML,
        'Unexpected IBKR SendRequest response',
      );
    }
    if (res.status === 'Success' && res.referenceCode) {
      return res.referenceCode;
    }
    const ibkrCode = safeIbkrCode(res.errorCode);
    const detail = sanitizeMessage(
      res.errorMessage ?? 'IBKR SendRequest failed',
      token,
    );
    throw new IbkrFlexApiError(
      classifyIbkrCode(ibkrCode ?? ''),
      detail,
      ibkrCode,
    );
  }

  private async pollStatement(token: string, refCode: string): Promise<string> {
    const url =
      `${this.baseUrl}/GetStatement` +
      `?t=${encodeURIComponent(token)}` +
      `&q=${encodeURIComponent(refCode)}` +
      `&v=3`;

    const startedAt = this.nowFn();
    let delayMs = this.initialPollDelayMs;

    while (true) {
      const elapsed = this.nowFn() - startedAt;
      const remaining = this.maxPollMs - elapsed;
      if (remaining <= 0) {
        throw new IbkrFlexApiError(
          IbkrFlexError.UPSTREAM_UNAVAILABLE,
          'Timed out waiting for IBKR Flex statement generation',
          '1019',
        );
      }
      await this.sleepFn(Math.min(delayMs, remaining));

      const body = await this.executeGet(url, token);
      const parsed = parseFlexResponse(body);
      if (parsed.statementResponse) {
        const res = parsed.statementResponse;
        const ibkrCode = safeIbkrCode(res.errorCode);
        if (ibkrCode === '1019') {
          delayMs = Math.min(delayMs * 2, this.maxPollDelayMs);
          continue;
        }
        const detail = sanitizeMessage(
          res.errorMessage ?? 'IBKR GetStatement failed',
          token,
        );
        throw new IbkrFlexApiError(
          classifyIbkrCode(ibkrCode ?? ''),
          detail,
          ibkrCode,
        );
      }
      if (parsed.hasFlexQueryResponse) {
        return body;
      }
      throw new IbkrFlexApiError(
        IbkrFlexError.INVALID_XML,
        'Unexpected IBKR GetStatement response',
      );
    }
  }

  private async executeGet(url: string, token: string): Promise<string> {
    await this.acquireRequestSlot();
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'network error';
      throw new IbkrFlexApiError(
        IbkrFlexError.UPSTREAM_UNAVAILABLE,
        `IBKR Flex request failed: ${sanitizeMessage(message, token)}`,
      );
    }

    if (response.status === 429) {
      cancelBody(response);
      throw new IbkrFlexApiError(
        IbkrFlexError.RATE_LIMITED,
        'IBKR Flex rate limit exceeded',
      );
    }
    if (!response.ok) {
      cancelBody(response);
      throw new IbkrFlexApiError(
        IbkrFlexError.UPSTREAM_UNAVAILABLE,
        `IBKR Flex returned HTTP ${response.status}`,
      );
    }

    return readBodyWithLimit(response, this.maxResponseBytes, token);
  }
}
