import { Injectable, Logger } from '@nestjs/common';
import { BrokerProvider } from '@prisma/client';
import { todayUtcDay } from '@rtj/shared';
import {
  BrokerSyncError,
  FUTU_DEFAULT_CASH_LOG_CURRENCY,
  FUTU_MAX_BULK_YEARS,
  FUTU_MAX_CHUNK_DAYS,
  FutuApiErrorCode,
  type BrokerSyncErrorCode,
} from '../broker-sync.constants';
import type {
  BrokerSyncAdapter,
  BrokerSyncFetchParams,
  MappedBrokerSyncError,
} from '../broker-sync-adapter.interface';
import type { NormalizedBrokerActivity } from '../broker-sync.types';
import {
  normalizeFutuAccountActivity,
  normalizeFutuCashLogs,
  normalizeFutuCryptoFills,
} from './futu-activity.normalizer';
import {
  FUTU_ENABLE_MARKET_TO_TRD_MARKET,
  parseFutuSecurityCode,
} from './futu-market-map';
import { FutuApiError, FutuOpenApiClient } from './futu-openapi.client';
import type {
  FutuCredentialBundle,
  FutuOrder,
  FutuOrderFeeResponse,
  FutuOrderFill,
  FutuProviderConfig,
} from './futu-openapi.types';

function dayStartUs(isoDay: string): string {
  return (BigInt(Date.parse(`${isoDay}T00:00:00.000Z`)) * 1000n).toString();
}

function dayEndUs(isoDay: string): string {
  return (
    BigInt(Date.parse(`${isoDay}T23:59:59.999Z`)) * 1000n +
    999n
  ).toString();
}

export function parseFutuCredentialBundle(raw: string): FutuCredentialBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new FutuApiError(
      FutuApiErrorCode.INVALID_PRIVATE_KEY,
      'Stored Futu credentials are malformed. Please reconnect.',
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FutuApiError(
      FutuApiErrorCode.INVALID_PRIVATE_KEY,
      'Stored Futu credentials are malformed. Please reconnect.',
    );
  }
  const obj = parsed as Record<string, unknown>;
  const appKey = typeof obj.appKey === 'string' ? obj.appKey.trim() : '';
  const privateKeyPem =
    typeof obj.privateKeyPem === 'string' ? obj.privateKeyPem.trim() : '';
  if (!appKey || !privateKeyPem) {
    throw new FutuApiError(
      FutuApiErrorCode.INVALID_PRIVATE_KEY,
      'Stored Futu credentials are incomplete. Please reconnect.',
    );
  }
  return { appKey, privateKeyPem };
}

export function parseFutuProviderConfig(raw: unknown): FutuProviderConfig {
  const empty: FutuProviderConfig = {
    publicKeyPem: null,
    authorizedAccounts: [],
    selectedAccountIds: [],
    defaultCashLogCurrency: FUTU_DEFAULT_CASH_LOG_CURRENCY,
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return empty;
  }
  const obj = raw as Record<string, unknown>;
  const publicKeyPem =
    typeof obj.publicKeyPem === 'string' && obj.publicKeyPem.trim().length > 0
      ? obj.publicKeyPem
      : null;
  const selectedAccountIds = Array.isArray(obj.selectedAccountIds)
    ? obj.selectedAccountIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      )
    : [];
  const defaultCashLogCurrency =
    typeof obj.defaultCashLogCurrency === 'string' &&
    obj.defaultCashLogCurrency.trim().length > 0
      ? obj.defaultCashLogCurrency.trim().toUpperCase()
      : FUTU_DEFAULT_CASH_LOG_CURRENCY;
  const authorizedAccounts = Array.isArray(obj.authorizedAccounts)
    ? obj.authorizedAccounts.flatMap((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return [];
        }
        const acc = entry as Record<string, unknown>;
        const accountId =
          typeof acc.accountId === 'string' ? acc.accountId.trim() : '';
        if (!accountId) return [];
        const enableMarkets = Array.isArray(acc.enableMarkets)
          ? acc.enableMarkets.filter(
              (m): m is number => typeof m === 'number' && Number.isInteger(m),
            )
          : [];
        return [
          {
            accountId,
            displayName:
              typeof acc.displayName === 'string' ? acc.displayName : '',
            securityFirm:
              typeof acc.securityFirm === 'string' ? acc.securityFirm : '',
            enableMarkets,
            accType: typeof acc.accType === 'string' ? acc.accType : '',
            isCrypto: acc.isCrypto === true,
          },
        ];
      })
    : [];
  return {
    publicKeyPem,
    authorizedAccounts,
    selectedAccountIds,
    defaultCashLogCurrency,
  };
}

function mapFutuCodeToBrokerError(code: string): BrokerSyncErrorCode {
  switch (code) {
    case FutuApiErrorCode.TOKEN_EXPIRED:
      return BrokerSyncError.TOKEN_EXPIRED;
    case FutuApiErrorCode.INSUFFICIENT_PERMISSION:
      return BrokerSyncError.INSUFFICIENT_PERMISSION;
    case FutuApiErrorCode.INVALID_PRIVATE_KEY:
      return BrokerSyncError.INVALID_PRIVATE_KEY;
    case FutuApiErrorCode.NO_AUTHORIZED_ACCOUNTS:
      return BrokerSyncError.NO_AUTHORIZED_ACCOUNTS;
    case FutuApiErrorCode.RATE_LIMITED:
      return BrokerSyncError.RATE_LIMITED;
    case FutuApiErrorCode.RESPONSE_TOO_LARGE:
      return BrokerSyncError.RESPONSE_TOO_LARGE;
    case FutuApiErrorCode.UPSTREAM_UNAVAILABLE:
      return BrokerSyncError.UPSTREAM_UNAVAILABLE;
    default:
      return BrokerSyncError.SYNC_FAILED;
  }
}

@Injectable()
export class FutuSyncAdapter implements BrokerSyncAdapter {
  private readonly logger = new Logger(FutuSyncAdapter.name);
  readonly provider = BrokerProvider.FUTU;
  readonly maxBulkYears = FUTU_MAX_BULK_YEARS;
  readonly maxChunkDays = FUTU_MAX_CHUNK_DAYS;

  constructor(private readonly futuClient: FutuOpenApiClient) {}

  async fetchActivityForRange(
    params: BrokerSyncFetchParams,
  ): Promise<NormalizedBrokerActivity[]> {
    const creds = parseFutuCredentialBundle(params.decryptedCredential);
    const config = parseFutuProviderConfig(params.providerConfig);
    const authorized = await this.futuClient.getAuthorizedAccounts(creds);

    if (authorized.length === 0) {
      throw new FutuApiError(
        FutuApiErrorCode.NO_AUTHORIZED_ACCOUNTS,
        'No authorized Futu trading accounts found for this AppKey.',
      );
    }

    const selectedSet = new Set(config.selectedAccountIds);
    const accounts =
      selectedSet.size > 0
        ? authorized.filter((acc) => selectedSet.has(acc.accountId))
        : authorized;

    if (accounts.length === 0) {
      throw new FutuApiError(
        FutuApiErrorCode.NO_AUTHORIZED_ACCOUNTS,
        'None of the selected Futu accounts are currently authorized.',
      );
    }

    const startUs = dayStartUs(params.fromDate);
    const endUs = dayEndUs(params.toDate);
    const includeTodayFills = params.toDate >= todayUtcDay(params.now);
    const results: NormalizedBrokerActivity[] = [];
    this.logger.log(
      `Fetching Futu activity for ${params.fromDate}..${params.toDate} (${accounts.length} account(s))`,
    );

    for (const account of accounts) {
      if (account.isCrypto) {
        // Crypto accounts must never be passed to securities endpoints (upstream returns HTTP 500).
        const fills = await this.futuClient.getCryptoFillHistory(
          creds,
          account.accountId,
          { startTimeUs: startUs, endTimeUs: endUs },
        );
        const normalized = normalizeFutuCryptoFills({
          accountId: account.accountId,
          fills,
          reportTimezone: params.reportTimezone,
          now: params.now,
        });
        results.push({
          ...normalized,
          fromDate: params.fromDate,
          toDate: params.toDate,
        });
        continue;
      }

      const trdMarkets = Array.from(
        new Set(
          account.enableMarkets
            .map((m) => FUTU_ENABLE_MARKET_TO_TRD_MARKET[m])
            .filter((m): m is string => Boolean(m)),
        ),
      );

      const ordersById = new Map<string, FutuOrder>();
      const fillsByDealId = new Map<string, FutuOrderFill>();

      for (const trdMarket of trdMarkets) {
        const orders = await this.futuClient.getHistoricalOrders(
          creds,
          account.accountId,
          { trdMarket, startUs, endUs },
        );
        for (const order of orders) {
          if (order.order_id) ordersById.set(order.order_id, order);
        }

        const fills = await this.futuClient.getHistoricalFills(
          creds,
          account.accountId,
          { trdMarket, startUs, endUs },
        );
        for (const fill of fills) {
          if (fill.deal_id) fillsByDealId.set(fill.deal_id, fill);
        }

        if (includeTodayFills) {
          const todayFills = await this.futuClient.getTodayFills(
            creds,
            account.accountId,
            { trdMarket },
          );
          for (const fill of todayFills) {
            if (fill.deal_id) fillsByDealId.set(fill.deal_id, fill);
          }
        }
      }

      const missingOrderIdsByExchange = new Map<string, Set<string>>();
      for (const fill of fillsByDealId.values()) {
        if (
          (fill.status ?? '').trim().toUpperCase() !== 'OK' ||
          !fill.order_id ||
          ordersById.has(fill.order_id)
        ) {
          continue;
        }
        const rawPrefix = parseFutuSecurityCode(fill.code ?? '').rawPrefix;
        if (!rawPrefix) continue;
        const set = missingOrderIdsByExchange.get(rawPrefix) ?? new Set();
        set.add(fill.order_id);
        missingOrderIdsByExchange.set(rawPrefix, set);
      }

      for (const [exchange, idSet] of missingOrderIdsByExchange.entries()) {
        const details = await this.futuClient.getOrderDetails(
          creds,
          account.accountId,
          exchange,
          [...idSet],
        );
        for (const order of details) {
          if (order.order_id) ordersById.set(order.order_id, order);
        }
      }

      const feesByOrderId = new Map<string, FutuOrderFeeResponse>();
      const candidateOrderIds = new Set<string>();
      for (const fill of fillsByDealId.values()) {
        if ((fill.status ?? '').trim().toUpperCase() !== 'OK') continue;
        if (!fill.order_id) continue;
        const order = ordersById.get(fill.order_id);
        const securityType = (order?.security_type ?? '').trim().toUpperCase();
        if (securityType && securityType !== 'STOCK') continue;
        const side = (order?.side ?? fill.trd_side ?? '').trim().toUpperCase();
        if (side !== 'BUY' && side !== 'SELL') continue;
        candidateOrderIds.add(fill.order_id);
      }

      for (const orderId of candidateOrderIds) {
        try {
          const fee = await this.futuClient.getOrderFees(
            creds,
            account.accountId,
            orderId,
          );
          if (fee) feesByOrderId.set(orderId, fee);
        } catch (error) {
          if (
            error instanceof FutuApiError &&
            (error.code === FutuApiErrorCode.INVALID_RESPONSE ||
              error.code === FutuApiErrorCode.INSUFFICIENT_PERMISSION)
          ) {
            this.logger.warn(
              `Skipping Futu order fee lookup for order ${orderId} on account ${account.accountId}: ${error.message}`,
            );
            continue;
          }
          throw error;
        }
      }

      const tradesNormalized = normalizeFutuAccountActivity({
        accountId: account.accountId,
        orders: [...ordersById.values()],
        fills: [...fillsByDealId.values()],
        feesByOrderId,
        reportTimezone: params.reportTimezone,
        now: params.now,
      });
      results.push({
        ...tradesNormalized,
        fromDate: params.fromDate,
        toDate: params.toDate,
      });

      const cashLogs = await this.futuClient.getCashLogs(
        creds,
        account.accountId,
        { beginTimeUs: startUs, endTimeUs: endUs },
      );
      const cashLogsNormalized = normalizeFutuCashLogs({
        accountId: account.accountId,
        cashLogs,
        defaultCashLogCurrency: config.defaultCashLogCurrency,
        reportTimezone: params.reportTimezone,
        now: params.now,
      });
      results.push({
        ...cashLogsNormalized,
        fromDate: params.fromDate,
        toDate: params.toDate,
      });
    }

    let totalItems = 0;
    let totalUnsupported = 0;
    for (const entry of results) {
      totalItems += entry.items.length;
      totalUnsupported += entry.unsupported.total;
    }
    this.logger.log(
      `Fetched Futu activity for ${params.fromDate}..${params.toDate}: accounts=${accounts.length}, items=${totalItems}, unsupported=${totalUnsupported}`,
    );
    return results;
  }

  mapSyncError(error: unknown): MappedBrokerSyncError {
    if (error instanceof FutuApiError) {
      return {
        errorCode: mapFutuCodeToBrokerError(error.code),
        message: error.message,
        isTokenExpired: error.code === FutuApiErrorCode.TOKEN_EXPIRED,
      };
    }
    return {
      errorCode: BrokerSyncError.SYNC_FAILED,
      message: error instanceof Error ? error.message : String(error),
      isTokenExpired: false,
    };
  }
}
