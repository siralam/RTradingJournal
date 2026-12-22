import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { encodePathSegment, type RtjApiClient } from '../client.js';
import {
  benchmarkSymbolSchema,
  isoDaySchema,
  jsonResult,
  READ_ONLY_ANNOTATIONS,
  runTool,
  SUPPORTED_BENCHMARKS,
} from './helpers.js';

interface CryptoCoinItem {
  id: string;
  symbol: string;
  name: string;
  marketCapRank: number | null;
}

export function registerMarketTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'search_stocks',
    {
      title: 'Search stock symbols and exchanges',
      description:
        'Searches supported stock listings by ticker or company name. Each match includes `canonicalSymbol` and a nested `exchange` object (`exchange.id` -> pass as `exchangeId`, `exchange.currency` -> pass as `currency`) needed by `create_position` for STOCK positions.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .describe('Symbol or company query (e.g. "AAPL", "2828", "TSMC").'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ query }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/market/stock-search',
          { query: { q: query } },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'list_crypto_coins',
    {
      title: 'Search supported cryptocurrencies',
      description:
        'Searches the supported crypto asset master (returns internal `id` required as `cryptoAssetId` when creating a CRYPTO position or calling `get_crypto_quote`). Filters locally and caps output to keep context concise.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(100)
          .optional()
          .describe(
            'Optional case-insensitive filter on symbol or name (e.g. "BTC", "Ethereum").',
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(25)
          .describe('Max matching coins to return (default 25, max 100).'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ query, limit }) =>
      runTool(async () => {
        const all = await client.requestJson<CryptoCoinItem[]>(
          'GET',
          '/market/coins',
        );
        const q = query?.toLowerCase();
        const filtered = q
          ? all.filter(
              (c) =>
                c.symbol.toLowerCase().includes(q) ||
                c.name.toLowerCase().includes(q),
            )
          : all;
        return jsonResult({
          totalMatches: filtered.length,
          returned: Math.min(filtered.length, limit),
          coins: filtered.slice(0, limit),
        });
      }),
  );

  server.registerTool(
    'get_stock_quote',
    {
      title: 'Get live stock quote',
      description:
        'Fetches live quote data for a canonical stock ticker (e.g. "AAPL", "2828.HK"). Subject to per-user quote rate limit (15/min). IMPORTANT UNIT: `changePercent` is a decimal FRACTION (e.g. "0.0253" means 2.53% — multiply by 100 when displaying as %). `null` means unavailable.',
      inputSchema: {
        ticker: z
          .string()
          .trim()
          .min(1)
          .max(30)
          .describe('Canonical stock ticker (e.g. "AAPL", "2828.HK").'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ ticker }) =>
      runTool(async () => {
        const safe = encodePathSegment(ticker, 'ticker');
        const data = await client.requestJson<unknown>(
          'GET',
          `/market/ticker/stock/${safe}`,
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'get_crypto_quote',
    {
      title: 'Get live cryptocurrency quote',
      description:
        'Fetches live quote data for a cryptocurrency. Requires `cryptoAssetId` (UUID from `list_crypto_coins`). Subject to per-user quote rate limit (15/min). IMPORTANT UNIT: `changePercent` is a decimal FRACTION (e.g. "0.0253" means 2.53% — multiply by 100 when displaying as %). `null` means unavailable.',
      inputSchema: {
        ticker: z
          .string()
          .trim()
          .min(1)
          .max(30)
          .describe('Crypto symbol (e.g. "BTC", "ETH").'),
        cryptoAssetId: z
          .string()
          .uuid()
          .describe(
            'Required internal CryptoAsset UUID from `list_crypto_coins`.',
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ ticker, cryptoAssetId }) =>
      runTool(async () => {
        const safe = encodePathSegment(ticker, 'ticker');
        const data = await client.requestJson<unknown>(
          'GET',
          `/market/ticker/crypto/${safe}`,
          { query: { cryptoAssetId } },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'get_fx_rates',
    {
      title: 'Get live FX rates',
      description:
        'Returns FX rates relative to `base` currency using multiply-to-convert convention (`rates[X]` = units of `base` per 1 unit of `X`).',
      inputSchema: {
        base: z
          .string()
          .trim()
          .length(3)
          .describe('ISO 4217 base currency code (e.g. "USD", "HKD", "TWD").'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ base }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/market/fx-rates',
          { query: { base: base.toUpperCase() } },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'get_benchmark_history',
    {
      title: 'Get benchmark historical closes',
      description: `Returns daily UTC historical closes for supported benchmark symbols (${SUPPORTED_BENCHMARKS.join(', ')}).`,
      inputSchema: {
        symbols: z
          .array(benchmarkSymbolSchema)
          .min(1)
          .describe(
            `Whitelisted benchmark symbols (${SUPPORTED_BENCHMARKS.join(', ')}).`,
          ),
        from: isoDaySchema.describe('Inclusive start day YYYY-MM-DD (UTC).'),
        to: isoDaySchema.describe(
          'Inclusive end day YYYY-MM-DD (UTC, must not be in the future).',
        ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ symbols, from, to }) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>(
          'GET',
          '/market/benchmark-history',
          {
            query: {
              symbols,
              from,
              to,
            },
          },
        );
        return jsonResult(data);
      }),
  );
}
