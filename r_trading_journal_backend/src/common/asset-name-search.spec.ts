import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ASSET_NAME_SEARCH_LIMIT,
  AssetNameSearchClient,
  resolveAssetNameMatches,
} from './asset-name-search';

describe('resolveAssetNameMatches', () => {
  const mockClient = {
    stockAsset: { findMany: jest.fn() },
    cryptoAsset: { findMany: jest.fn() },
  };
  const client = mockClient as unknown as AssetNameSearchClient;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient.stockAsset.findMany.mockResolvedValue([]);
    mockClient.cryptoAsset.findMany.mockResolvedValue([]);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('queries both masters case-insensitively, capped with a deterministic order', async () => {
    await resolveAssetNameMatches(client, 'apple');

    const stockArgs = (
      mockClient.stockAsset.findMany.mock.calls as [
        Prisma.StockAssetFindManyArgs,
      ][]
    )[0][0];
    expect(stockArgs.where).toEqual({
      name: { contains: 'apple', mode: 'insensitive' },
    });
    expect(stockArgs.take).toBe(ASSET_NAME_SEARCH_LIMIT);
    expect(stockArgs.orderBy).toEqual({ canonicalSymbol: 'asc' });

    const cryptoArgs = (
      mockClient.cryptoAsset.findMany.mock.calls as [
        Prisma.CryptoAssetFindManyArgs,
      ][]
    )[0][0];
    expect(cryptoArgs.where).toEqual({
      name: { contains: 'apple', mode: 'insensitive' },
    });
    expect(cryptoArgs.take).toBe(ASSET_NAME_SEARCH_LIMIT);
    expect(cryptoArgs.orderBy).toEqual({ symbol: 'asc' });
  });

  it('returns the matched keys/ids plus key→name maps for seeding', async () => {
    mockClient.stockAsset.findMany.mockResolvedValue([
      { canonicalSymbol: 'AAPL', name: 'Apple Inc' },
      { canonicalSymbol: 'APLE', name: null },
    ]);
    mockClient.cryptoAsset.findMany.mockResolvedValue([
      { id: 'cry-btc', name: 'Bitcoin' },
    ]);

    const result = await resolveAssetNameMatches(client, 'app');

    expect(result.stockSymbols).toEqual(['AAPL', 'APLE']);
    expect(result.cryptoIds).toEqual(['cry-btc']);
    expect(result.stockNames.get('AAPL')).toBe('Apple Inc');
    // A not-yet-fetched name stays an explicit null, never fabricated.
    expect(result.stockNames.get('APLE')).toBeNull();
    expect(result.cryptoNames.get('cry-btc')).toBe('Bitcoin');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('logs a warn per master when a result hits the cap (truncation is never silent)', async () => {
    mockClient.stockAsset.findMany.mockResolvedValue(
      Array.from({ length: ASSET_NAME_SEARCH_LIMIT }, (_, i) => ({
        canonicalSymbol: `S${i}`,
        name: `Stock ${i}`,
      })),
    );
    mockClient.cryptoAsset.findMany.mockResolvedValue([
      { id: 'cry-1', name: 'Coin' },
    ]);

    const result = await resolveAssetNameMatches(client, 'a');

    expect(result.stockSymbols).toHaveLength(ASSET_NAME_SEARCH_LIMIT);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(`${ASSET_NAME_SEARCH_LIMIT}-row cap`),
    );
  });
});
