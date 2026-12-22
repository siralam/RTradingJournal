/**
 * Server-side caps on pageSize for paginated list endpoints. Keeps a
 * malicious / buggy client from triggering OOM on the JSON serialiser via
 * `?pageSize=10000`. Pick a per-endpoint value here so the limit is shared
 * across the controller + any direct service callers (e.g. tests).
 */
export const MAX_CLOSED_POSITION_PAGE_SIZE = 200;

/** Same rationale as above, for `GET /transactions`. */
export const MAX_TRANSACTION_PAGE_SIZE = 200;

/** Same rationale as above, for `GET /cashflows`. */
export const MAX_CASHFLOW_PAGE_SIZE = 200;

/** Same rationale as above, for `GET /fx-conversions`. */
export const MAX_FX_CONVERSION_PAGE_SIZE = 200;

/** Same rationale as above, for the admin `GET /admin/users` list. */
export const MAX_ADMIN_USER_PAGE_SIZE = 200;

/** Same rationale as above, for the admin `GET /admin/ai-usage` report. */
export const MAX_ADMIN_AI_USAGE_PAGE_SIZE = 200;

/** Same rationale as above, for the admin `GET /admin/support-requests` list. */
export const MAX_ADMIN_SUPPORT_REQUEST_PAGE_SIZE = 200;

/** Same rationale as above, for the admin `GET /admin/data-health/unreconciled-closes` list. */
export const MAX_ADMIN_DATA_HEALTH_PAGE_SIZE = 200;

/** Same rationale as above, for `GET /broker-sync/runs`. */
export const MAX_BROKER_SYNC_RUNS_PAGE_SIZE = 100;

/** Same rationale as above, for `GET /broker-sync/pending`. */
export const MAX_BROKER_PENDING_ITEMS_PAGE_SIZE = 100;
