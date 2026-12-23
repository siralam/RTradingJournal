# `@rtj/mcp` — R Trading Journal MCP Server

Local `stdio` Model Context Protocol (MCP) server for R Trading Journal. It acts as a thin, authenticated client over the NestJS REST API using a scoped personal API token (`rtj_...`) — zero duplicated business logic, zero direct database access, and zero extra public endpoints.

## Build

```sh
cd packages/mcp
npm ci
npm run build
```

## Mint a personal API token

On the home server (production Docker stack):

```sh
docker compose exec api node dist/api-tokens/cli.js create \
  --email you@example.com \
  --name antigravity-mcp \
  --scopes portfolio:read,export:read,market:read,journal:write
```

Add `broker:sync` to `--scopes` only if you want the agent to trigger IBKR Flex or Futu (HK) syncs and list, edit, approve, or dismiss staged inbox items.

The broker sync tools accept `provider` (`"IBKR"` or `"FUTU"`): `trigger_broker_sync` defaults to `"IBKR"` and routes to `/broker-sync/<provider>/sync` (IBKR chunks at 365 days, Futu at 90 days), while `get_broker_sync_runs` and `list_broker_pending_items` accept `provider` as an optional filter. On Futu cash logs and dividends flagged `CURRENCY_UNCONFIRMED`, passing `draft.currency` (even unchanged) in `update_broker_pending_item` confirms and clears that error.

Or locally in `r_trading_journal_backend/`:

```sh
npm run api-token -- create --email you@example.com --name antigravity-mcp
```

## Configure in Antigravity (`~/.gemini/config/mcp_config.json`)

Keep file permissions tight (`chmod 600 ~/.gemini/config/mcp_config.json`) and never commit your token.

```json
{
  "mcpServers": {
    "r-trading-journal": {
      "command": "node",
      "args": ["/absolute/path/to/r_trading_journal/packages/mcp/dist/index.js"],
      "env": {
        "RTJ_API_BASE": "https://api.rtradingjournal.com",
        "RTJ_API_TOKEN": "rtj_<64-hex>"
      }
    }
  }
}
```

## Security boundary

- Only explicitly opted-in routes accept API tokens (`API_CONTRACTS.md`).
- Blocked (JWT-only): `auth/*`, `admin/*`, `PUT /user/settings`, `llm/*`, `import/*`, `support/*`, `roadmap/*`, `notifications/*`, `broker-sync/connections/*` (IBKR Flex and Futu HK credential management), all `bulk-delete`, and `positions/debug/nuke-all`.
- Single-record deletes are soft-deletes (`deletedAt`).
- Requires `https://` for any non-loopback `RTJ_API_BASE` and disables automatic HTTP redirects (`redirect: 'error'`).
