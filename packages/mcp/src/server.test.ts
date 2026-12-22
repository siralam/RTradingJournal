import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { RtjApiClient } from './client.js';
import type { McpConfig } from './config.js';
import { createMcpServer } from './server.js';

const CONFIG: McpConfig = {
  apiBase: 'https://api.rtradingjournal.com',
  apiToken: `rtj_${'c'.repeat(64)}`,
  timeoutMs: 5_000,
};

const EXPECTED_TOOLS = [
  'get_portfolio_summary',
  'get_nav_history',
  'export_transactions',
  'export_performance',
  'search_stocks',
  'list_crypto_coins',
  'get_stock_quote',
  'get_crypto_quote',
  'get_fx_rates',
  'get_benchmark_history',
  'list_open_positions',
  'list_closed_positions',
  'create_position',
  'update_position',
  'update_position_manual_price',
  'delete_position',
  'list_transactions',
  'list_position_transactions',
  'create_transaction',
  'update_transaction',
  'delete_transaction',
  'list_cashflows',
  'create_cashflow',
  'update_cashflow',
  'delete_cashflow',
  'list_fx_conversions',
  'create_fx_conversion',
  'update_fx_conversion',
  'delete_fx_conversion',
  'list_tags',
  'create_tag',
  'update_tag',
  'delete_tag',
  'list_recurring_cashflows',
  'create_recurring_cashflow',
  'update_recurring_cashflow',
  'delete_recurring_cashflow',
  'regenerate_recurring_cashflows',
  'list_recurring_fx_conversions',
  'create_recurring_fx_conversion',
  'update_recurring_fx_conversion',
  'delete_recurring_fx_conversion',
  'regenerate_recurring_fx_conversions',
  'get_broker_sync_runs',
  'trigger_broker_sync',
  'list_broker_pending_items',
  'update_broker_pending_item',
  'approve_broker_pending_items',
  'dismiss_broker_pending_items',
].sort();

async function connectTestPair(fetchMock: typeof fetch) {
  const apiClient = new RtjApiClient(CONFIG, fetchMock);
  const server = createMcpServer(apiClient);
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return { server, client };
}

function requestHref(url: string | URL | Request): string {
  return typeof url === 'string'
    ? url
    : url instanceof URL
      ? url.href
      : url.url;
}

describe('MCP server end-to-end over InMemoryTransport', () => {
  it('registers the exact 49 allowed tools with RE2-safe JSON schemas and benchmark enums', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, client } = await connectTestPair(fetchMock);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual(EXPECTED_TOOLS);

      // Guardrail: every emitted JSON Schema `pattern` must be RE2-compatible
      // (no lookahead/lookbehind assertions that Gemini / Antigravity reject).
      const serialized = JSON.stringify(tools);
      expect(serialized).not.toMatch(/\(\?[=!<]/);

      // Benchmark enum must be advertised directly in JSON Schema.
      const benchTool = tools.find((t) => t.name === 'get_benchmark_history');
      expect(JSON.stringify(benchTool?.inputSchema)).toContain('"VTI"');
      expect(JSON.stringify(benchTool?.inputSchema)).toContain('"enum"');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('calls get_portfolio_summary combining /portfolio/nav and /user/settings', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((url) => {
      const href = requestHref(url);
      if (href.endsWith('/portfolio/nav')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              nav: '500000.12',
              dayPnl: '1234.56',
              dayPnlReturn: '0.25',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (href.endsWith('/user/settings')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              currency: 'HKD',
              rPercentage: '1.0',
              timezone: 'Asia/Hong_Kong',
              isAdmin: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    });

    const { server, client } = await connectTestPair(fetchMock);
    try {
      const res = await client.callTool({
        name: 'get_portfolio_summary',
        arguments: {},
      });
      expect(res.isError).toBeFalsy();
      const text = (res.content as { type: string; text: string }[])[0].text;
      const parsed = JSON.parse(text) as {
        baseCurrency: string;
        timezone: string;
        metrics: { nav: string; dayPnl: string };
      };
      expect(parsed.baseCurrency).toBe('HKD');
      expect(parsed.timezone).toBe('Asia/Hong_Kong');
      expect(parsed.metrics.nav).toBe('500000.12');
      expect(parsed.metrics.dayPnl).toBe('1234.56');
      expect(text).not.toContain('isAdmin');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('supports export_transactions, CSV export_performance, list_transactions, and list_crypto_coins filtering', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { id: 'c1', symbol: 'BTC', name: 'Bitcoin', marketCapRank: 1 },
            { id: 'c2', symbol: 'ETH', name: 'Ethereum', marketCapRank: 2 },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response('date (UTC),nav,pnl,twrrReturn,currency,remarks\r\n', {
          status: 200,
          headers: { 'content-type': 'text/csv' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ timezone: 'UTC', transactions: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [],
            pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const { server, client } = await connectTestPair(fetchMock);
    try {
      const coinsRes = await client.callTool({
        name: 'list_crypto_coins',
        arguments: { query: 'bit', limit: 10 },
      });
      const coinsParsed = JSON.parse(
        (coinsRes.content as { type: string; text: string }[])[0].text,
      ) as { totalMatches: number; coins: { symbol: string }[] };
      expect(coinsParsed.totalMatches).toBe(1);
      expect(coinsParsed.coins[0]?.symbol).toBe('BTC');

      const csvRes = await client.callTool({
        name: 'export_performance',
        arguments: { from: '2026-12-20', to: '2026-12-22', format: 'csv' },
      });
      expect(
        (csvRes.content as { type: string; text: string }[])[0].text,
      ).toContain('date (UTC),nav');

      const txExport = await client.callTool({
        name: 'export_transactions',
        arguments: {
          types: ['transactions', 'cashflows'],
          from: '2026-01-01',
          format: 'json',
        },
      });
      expect(txExport.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[2][0])).toContain(
        '/export/transactions?types=transactions%2Ccashflows&from=2026-01-01&format=json',
      );

      const listTx = await client.callTool({
        name: 'list_transactions',
        arguments: { page: 1, pageSize: 10, filter: 'buy' },
      });
      expect(listTx.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[3][0])).toContain(
        '/transactions?page=1&pageSize=10&filter=buy',
      );
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('normalizes currency/benchmark on create_position and preserves explicit null clears on update_position', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'pos-1' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'pos-1', benchmark: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const { server, client } = await connectTestPair(fetchMock);
    try {
      const created = await client.callTool({
        name: 'create_position',
        arguments: {
          ticker: 'AAPL',
          assetType: 'STOCK',
          exchangeId: 'ex-1',
          canonicalSymbol: 'AAPL',
          currency: 'usd',
          entryDate: '2026-12-22T10:00:00.000Z',
          benchmark: 'SPY',
        },
      });
      expect(created.isError).toBeFalsy();
      const createBody = JSON.parse(
        fetchMock.mock.calls[0][1]?.body as string,
      ) as Record<string, unknown>;
      expect(createBody.currency).toBe('USD');
      expect(createBody.benchmark).toBe('SPY');

      const updated = await client.callTool({
        name: 'update_position',
        arguments: {
          id: 'pos-1',
          benchmark: null,
          targetNavPercent: null,
        },
      });
      expect(updated.isError).toBeFalsy();
      const updateBody = JSON.parse(
        fetchMock.mock.calls[1][1]?.body as string,
      ) as Record<string, unknown>;
      expect(updateBody).toEqual({ benchmark: null, targetNavPercent: null });
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('rejects BUY/SELL without quantity/price, rejects negative unsigned amounts, and blocks path traversal', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, client } = await connectTestPair(fetchMock);
    try {
      // BUY missing quantity & price -> rejected before network call
      const buyMissing = await client.callTool({
        name: 'create_transaction',
        arguments: {
          positionId: 'pos-1',
          type: 'BUY',
          ticker: 'AAPL',
          assetType: 'STOCK',
          date: '2026-12-22T10:00:00.000Z',
          fees: '1.00',
          amount: '1500.00',
        },
      });
      expect(buyMissing.isError).toBe(true);
      expect(
        (buyMissing.content as { type: string; text: string }[])[0].text,
      ).toContain('require both positive "quantity"');

      // Path traversal on delete_position -> rejected before network call
      const traversal = await client.callTool({
        name: 'delete_position',
        arguments: { id: '../admin/users' },
      });
      expect(traversal.isError).toBe(true);
      expect(
        (traversal.content as { type: string; text: string }[])[0].text,
      ).toContain('Invalid id');

      // Negative cashflow amount -> rejected by Zod input schema
      const negCashflow = await client.callTool({
        name: 'create_cashflow',
        arguments: {
          type: 'WITHDRAWAL',
          date: '2026-12-22T10:00:00.000Z',
          currency: 'USD',
          amount: '-500',
        },
      });
      expect(negCashflow.isError).toBe(true);

      // Unknown benchmark -> rejected by Zod input schema
      const badBenchmark = await client.callTool({
        name: 'get_benchmark_history',
        arguments: {
          symbols: ['VT'],
          from: '2026-12-01',
          to: '2026-12-22',
        },
      });
      expect(badBenchmark.isError).toBe(true);

      // Zero HTTP calls made for all invalid inputs!
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('surfaces backend HTTP errors cleanly with isError=true instead of crashing', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Position not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const { server, client } = await connectTestPair(fetchMock);
    try {
      const res = await client.callTool({
        name: 'delete_position',
        arguments: { id: 'missing-id' },
      });
      expect(res.isError).toBe(true);
      const text = (res.content as { type: string; text: string }[])[0].text;
      expect(text).toContain('404');
      expect(text).toContain('Position not found');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
