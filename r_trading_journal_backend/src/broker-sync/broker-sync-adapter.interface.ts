import type { BrokerProvider } from '@prisma/client';
import type { BrokerSyncErrorCode } from './broker-sync.constants';
import type { NormalizedBrokerActivity } from './broker-sync.types';

export interface BrokerSyncFetchParams {
  decryptedCredential: string;
  flexQueryId: string | null;
  providerConfig: unknown;
  fromDate: string;
  toDate: string;
  reportTimezone: string;
  now: Date;
}

export interface MappedBrokerSyncError {
  errorCode: BrokerSyncErrorCode;
  message: string;
  isTokenExpired: boolean;
}

export interface BrokerSyncAdapter {
  readonly provider: BrokerProvider;
  readonly maxBulkYears: number;
  readonly maxChunkDays: number;
  fetchActivityForRange(
    params: BrokerSyncFetchParams,
  ): Promise<NormalizedBrokerActivity[]>;
  mapSyncError(error: unknown): MappedBrokerSyncError;
}
