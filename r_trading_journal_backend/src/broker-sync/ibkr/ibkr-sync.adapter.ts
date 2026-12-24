import { Injectable } from '@nestjs/common';
import { BrokerProvider } from '@prisma/client';
import {
  BrokerSyncError,
  IBKR_FLEX_MAX_CHUNK_DAYS,
  IBKR_MAX_BULK_YEARS,
  IbkrFlexError,
} from '../broker-sync.constants';
import type {
  BrokerSyncAdapter,
  BrokerSyncFetchParams,
  MappedBrokerSyncError,
} from '../broker-sync-adapter.interface';
import type { NormalizedBrokerActivity } from '../broker-sync.types';
import { IbkrFlexApiError, IbkrFlexClient } from './ibkr-flex.client';
import { parseIbkrActivityXml } from './ibkr-flex-xml.parser';

class IbkrXmlParseError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Invalid IBKR Flex XML');
    this.name = 'IbkrXmlParseError';
  }
}

@Injectable()
export class IbkrSyncAdapter implements BrokerSyncAdapter {
  readonly provider = BrokerProvider.IBKR;
  readonly maxBulkYears = IBKR_MAX_BULK_YEARS;
  readonly maxChunkDays = IBKR_FLEX_MAX_CHUNK_DAYS;

  constructor(private readonly ibkrClient: IbkrFlexClient) {}

  async fetchActivityForRange(
    params: BrokerSyncFetchParams,
  ): Promise<NormalizedBrokerActivity[]> {
    if (!params.flexQueryId) {
      throw new Error('IBKR connection is missing flexQueryId');
    }
    const xmlResponses = await this.ibkrClient.fetchActivityXmlForRange(
      params.decryptedCredential,
      params.flexQueryId,
      params.fromDate,
      params.toDate,
    );
    const results: NormalizedBrokerActivity[] = [];
    for (const xml of xmlResponses) {
      try {
        results.push(
          parseIbkrActivityXml(xml, {
            reportTimezone: params.reportTimezone,
            now: params.now,
          }),
        );
      } catch (error) {
        throw new IbkrXmlParseError(error);
      }
    }
    return results;
  }

  mapSyncError(error: unknown): MappedBrokerSyncError {
    if (error instanceof IbkrFlexApiError) {
      return {
        errorCode: error.code,
        message: error.ibkrCode
          ? `IBKR error ${error.ibkrCode}: ${error.message}`
          : error.message,
        isTokenExpired: error.code === IbkrFlexError.TOKEN_EXPIRED,
      };
    }
    if (error instanceof IbkrXmlParseError) {
      return {
        errorCode: IbkrFlexError.INVALID_XML,
        message: error.message,
        isTokenExpired: false,
      };
    }
    return {
      errorCode: BrokerSyncError.SYNC_FAILED,
      message: error instanceof Error ? error.message : String(error),
      isTokenExpired: false,
    };
  }
}
