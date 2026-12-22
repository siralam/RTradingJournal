import type {
  CallToolResult,
  ToolAnnotations,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RtjApiError } from '../client.js';

/** Plain signed decimal string without scientific notation (matches backend `@IsDecimalString()`). */
export const signedDecimalStringSchema = z
  .string()
  .regex(
    /^-?\d+(\.\d+)?$/,
    'Must be a plain decimal string (e.g. "123.45" or "-10.00"), never scientific notation',
  );

/** Plain non-negative decimal string (`>= 0`, e.g. fees, manual prices). */
export const nonNegativeDecimalStringSchema = z
  .string()
  .regex(
    /^\d+(\.\d+)?$/,
    'Must be a non-negative plain decimal string (>= 0, e.g. "0" or "12.50")',
  );

/** Plain strictly-positive decimal string (`> 0`, e.g. quantities, prices, cashflow/FX amounts).
 * Uses a pure RE2-compatible pattern (no lookarounds, so Gemini/Antigravity JSON Schema
 * compilers accept it) paired with a runtime `.refine` check rejecting zero. */
export const positiveDecimalStringSchema = z
  .string()
  .regex(
    /^\d+(\.\d+)?$/,
    'Must be a non-negative plain decimal string (e.g. "100.50")',
  )
  .refine(
    (value) => /[1-9]/.test(value),
    'Must be strictly greater than 0 (e.g. "100.50")',
  );

export const isoDaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be a calendar date YYYY-MM-DD');

export const isoDateTimeSchema = z
  .string()
  .min(10)
  .describe('ISO 8601 date-time string (e.g. "2026-12-22T10:30:00.000Z")');

export const nonEmptyIdSchema = z.string().trim().min(1);

export const ASSET_TYPES = ['STOCK', 'CRYPTO', 'CUSTOM'] as const;
export const TRANSACTION_TYPES = ['BUY', 'SELL', 'DIVIDEND', 'OTHERS'] as const;
export const CASHFLOW_TYPES = [
  'DEPOSIT',
  'WITHDRAWAL',
  'COST',
  'PROFIT',
] as const;
export const RECURRENCE_FREQUENCIES = [
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'YEARLY',
] as const;
export const RECURRENCE_END_TYPES = [
  'NEVER',
  'AFTER_COUNT',
  'ON_DATE',
] as const;

/** Mirrors `packages/shared/src/benchmarks.ts` (`SUPPORTED_BENCHMARKS`). */
export const SUPPORTED_BENCHMARKS = [
  'SPY',
  'QQQ',
  'IWM',
  'SPMO',
  'VTI',
  'VXUS',
  'ARKK',
  'BTC',
  'ETH',
] as const;

export const benchmarkSymbolSchema = z.enum(SUPPORTED_BENCHMARKS);

export const READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const UPDATE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const DESTRUCTIVE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export function jsonResult(data: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

export function textResult(text: string): CallToolResult {
  return {
    content: [{ type: 'text', text }],
  };
}

export async function runTool(
  fn: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err: unknown) {
    if (err instanceof RtjApiError) {
      const codePart = err.errorCode ? ` [${err.errorCode}]` : '';
      return {
        isError: true,
        content: [
          { type: 'text', text: `API error${codePart}: ${err.message}` },
        ],
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [{ type: 'text', text: `Tool error: ${msg}` }],
    };
  }
}

/** Strips `undefined` keys so PATCH/PUT bodies only send explicitly provided fields (preserving explicit `null` clears). */
export function compactObject(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}
