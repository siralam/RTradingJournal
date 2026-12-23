import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { RtjApiClient } from '../client.js';
import type { McpConfig } from '../config.js';
import { createMcpServer } from '../server.js';

const CONFIG: McpConfig = {
  apiBase: 'https://api.rtradingjournal.com',
  apiToken: `rtj_${'b'.repeat(64)}`,
  timeoutMs: 5_000,
};

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const RUN_ID = '22222222-2222-4222-8222-222222222222';
const POS_ID = '33333333-3333-4333-8333-333333333333';
const TAG_ID = '44444444-4444-4444-8444-444444444444';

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('broker sync MCP tools', () => {
  it('calls list runs, trigger sync, and list pending with exact query strings and bodies', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          data: [],
          pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ id: RUN_ID, status: 'RUNNING' }, 202),
      )
      .mockResolvedValueOnce(
        jsonResponse({ id: RUN_ID, status: 'RUNNING' }, 202),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [],
          pagination: { page: 2, pageSize: 10, totalItems: 0, totalPages: 0 },
        }),
      );

    const { server, client } = await connectTestPair(fetchMock);
    try {
      const runs = await client.callTool({
        name: 'get_broker_sync_runs',
        arguments: {},
      });
      expect(runs.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[0][0])).toBe(
        'https://api.rtradingjournal.com/broker-sync/runs?page=1&pageSize=20',
      );
      expect(fetchMock.mock.calls[0][1]?.method).toBe('GET');

      const incSync = await client.callTool({
        name: 'trigger_broker_sync',
        arguments: {},
      });
      expect(incSync.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[1][0])).toBe(
        'https://api.rtradingjournal.com/broker-sync/ibkr/sync',
      );
      expect(fetchMock.mock.calls[1][1]?.method).toBe('POST');
      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual(
        {},
      );

      const bulkSync = await client.callTool({
        name: 'trigger_broker_sync',
        arguments: { fromDate: '2026-01-01', toDate: '2026-06-30' },
      });
      expect(bulkSync.isError).toBeFalsy();
      expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
        fromDate: '2026-01-01',
        toDate: '2026-06-30',
      });

      const pending = await client.callTool({
        name: 'list_broker_pending_items',
        arguments: {
          status: 'PENDING',
          recordKind: 'TRADE',
          syncRunId: RUN_ID,
          hasErrors: false,
          page: 2,
          pageSize: 10,
        },
      });
      expect(pending.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[3][0])).toBe(
        `https://api.rtradingjournal.com/broker-sync/pending?status=PENDING&recordKind=TRADE&syncRunId=${RUN_ID}&hasErrors=false&page=2&pageSize=10`,
      );
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('preserves explicit null clears on update_broker_pending_item and forwards approve/dismiss batches', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ id: ITEM_ID }))
      .mockResolvedValueOnce(
        jsonResponse({ approvedCount: 1, createdPositionCount: 0 }),
      )
      .mockResolvedValueOnce(jsonResponse({ dismissedCount: 1 }));

    const { server, client } = await connectTestPair(fetchMock);
    try {
      const updated = await client.callTool({
        name: 'update_broker_pending_item',
        arguments: {
          id: ITEM_ID,
          draft: {
            quantity: '10.5',
            price: '0',
            fees: '0',
            currency: 'USD',
            remarks: null,
            tags: [TAG_ID],
          },
          targetMode: 'EXISTING_POSITION',
          targetPositionId: null,
        },
      });
      expect(updated.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[0][0])).toBe(
        `https://api.rtradingjournal.com/broker-sync/pending/${ITEM_ID}`,
      );
      expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
      expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({
        draft: {
          quantity: '10.5',
          price: '0',
          fees: '0',
          currency: 'USD',
          remarks: null,
          tags: [TAG_ID],
        },
        targetMode: 'EXISTING_POSITION',
        targetPositionId: null,
      });

      const approved = await client.callTool({
        name: 'approve_broker_pending_items',
        arguments: { ids: [ITEM_ID] },
      });
      expect(approved.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[1][0])).toBe(
        'https://api.rtradingjournal.com/broker-sync/pending/approve',
      );
      expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
        ids: [ITEM_ID],
      });

      const dismissed = await client.callTool({
        name: 'dismiss_broker_pending_items',
        arguments: { ids: [ITEM_ID] },
      });
      expect(dismissed.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[2][0])).toBe(
        'https://api.rtradingjournal.com/broker-sync/pending/dismiss',
      );
      expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
        ids: [ITEM_ID],
      });
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('routes FUTU provider sync without sending provider in body and filters runs/pending by provider', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          data: [],
          pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ id: RUN_ID, provider: 'FUTU', status: 'RUNNING' }, 202),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [],
          pagination: { page: 1, pageSize: 50, totalItems: 0, totalPages: 0 },
        }),
      );

    const { server, client } = await connectTestPair(fetchMock);
    try {
      const runs = await client.callTool({
        name: 'get_broker_sync_runs',
        arguments: { provider: 'FUTU' },
      });
      expect(runs.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[0][0])).toBe(
        'https://api.rtradingjournal.com/broker-sync/runs?provider=FUTU&page=1&pageSize=20',
      );

      const sync = await client.callTool({
        name: 'trigger_broker_sync',
        arguments: {
          provider: 'FUTU',
          fromDate: '2026-09-01',
          toDate: '2026-11-30',
        },
      });
      expect(sync.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[1][0])).toBe(
        'https://api.rtradingjournal.com/broker-sync/futu/sync',
      );
      expect(fetchMock.mock.calls[1][1]?.method).toBe('POST');
      const syncBody = JSON.parse(
        fetchMock.mock.calls[1][1]?.body as string,
      ) as Record<string, unknown>;
      expect(syncBody).toEqual({
        fromDate: '2026-09-01',
        toDate: '2026-11-30',
      });
      expect(syncBody).not.toHaveProperty('provider');

      const pending = await client.callTool({
        name: 'list_broker_pending_items',
        arguments: { provider: 'FUTU', hasErrors: true },
      });
      expect(pending.isError).toBeFalsy();
      expect(requestHref(fetchMock.mock.calls[2][0])).toBe(
        'https://api.rtradingjournal.com/broker-sync/pending?provider=FUTU&hasErrors=true&page=1&pageSize=50',
      );
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('rejects invalid inputs locally before making HTTP requests', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, client } = await connectTestPair(fetchMock);
    try {
      const onlyFrom = await client.callTool({
        name: 'trigger_broker_sync',
        arguments: { fromDate: '2026-01-01' },
      });
      expect(onlyFrom.isError).toBe(true);

      const reversedDates = await client.callTool({
        name: 'trigger_broker_sync',
        arguments: { fromDate: '2026-06-30', toDate: '2026-01-01' },
      });
      expect(reversedDates.isError).toBe(true);

      const badRunsPageSize = await client.callTool({
        name: 'get_broker_sync_runs',
        arguments: { pageSize: 101 },
      });
      expect(badRunsPageSize.isError).toBe(true);

      const badPendingPageSize = await client.callTool({
        name: 'list_broker_pending_items',
        arguments: { pageSize: 101 },
      });
      expect(badPendingPageSize.isError).toBe(true);

      const badId = await client.callTool({
        name: 'update_broker_pending_item',
        arguments: { id: '../connections/ibkr', targetPositionId: POS_ID },
      });
      expect(badId.isError).toBe(true);

      const unknownDraftKey = await client.callTool({
        name: 'update_broker_pending_item',
        arguments: {
          id: ITEM_ID,
          draft: { extraField: 'nope' },
        },
      });
      expect(unknownDraftKey.isError).toBe(true);

      const emptyApprove = await client.callTool({
        name: 'approve_broker_pending_items',
        arguments: { ids: [] },
      });
      expect(emptyApprove.isError).toBe(true);

      const tooManyDismiss = await client.callTool({
        name: 'dismiss_broker_pending_items',
        arguments: { ids: Array.from({ length: 201 }, () => ITEM_ID) },
      });
      expect(tooManyDismiss.isError).toBe(true);

      const badCurrency = await client.callTool({
        name: 'update_broker_pending_item',
        arguments: {
          id: ITEM_ID,
          draft: { currency: 'ZZZ' },
        },
      });
      expect(badCurrency.isError).toBe(true);

      const badProvider = await client.callTool({
        name: 'trigger_broker_sync',
        arguments: { provider: 'SCHWAB' },
      });
      expect(badProvider.isError).toBe(true);

      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('surfaces backend error codes cleanly with isError=true', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          errorCode: 'SYNC_ALREADY_RUNNING',
          message: 'A broker sync is already running for this connection.',
        },
        409,
      ),
    );
    const { server, client } = await connectTestPair(fetchMock);
    try {
      const res = await client.callTool({
        name: 'trigger_broker_sync',
        arguments: {},
      });
      expect(res.isError).toBe(true);
      const text = (res.content as { type: string; text: string }[])[0].text;
      expect(text).toContain('[SYNC_ALREADY_RUNNING]');
      expect(text).toContain('409');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
