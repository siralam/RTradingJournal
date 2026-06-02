import { Test, TestingModule } from '@nestjs/testing';
import { StockAssetService } from './stock-asset.service';
import { PrismaService } from '../prisma/prisma.service';
import { YahooProvider } from './providers/yahoo.provider';

const mockPrisma = {
  stockAsset: {
    upsert: jest.fn(),
    updateMany: jest.fn(),
  },
};

const mockYahoo = {
  getSymbolInfo: jest.fn(),
};

describe('StockAssetService', () => {
  let service: StockAssetService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.stockAsset.upsert.mockResolvedValue({ name: null });
    mockPrisma.stockAsset.updateMany.mockResolvedValue({ count: 1 });
    mockYahoo.getSymbolInfo.mockResolvedValue({
      ticker: 'AAPL',
      exchange: 'NasdaqGS',
      currency: 'USD',
      name: 'Apple Inc.',
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StockAssetService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: YahooProvider, useValue: mockYahoo },
      ],
    }).compile();

    service = module.get<StockAssetService>(StockAssetService);
  });

  describe('keyFor', () => {
    it('prefers canonicalSymbol, falls back to ticker, null when neither', () => {
      expect(StockAssetService.keyFor('AAPL', 'AAPL')).toBe('AAPL');
      expect(StockAssetService.keyFor(null, '2330')).toBe('2330');
      expect(StockAssetService.keyFor('  ', '')).toBeNull();
    });
  });

  describe('registerFromPosition', () => {
    it('upserts create-only (never clobbers an existing row) then fetches the name when missing', async () => {
      await service.registerFromPosition({
        canonicalSymbol: 'AAPL',
        ticker: 'AAPL',
        exchangeId: 'ex-us',
        currency: 'USD',
      });

      const upsertArg = (
        mockPrisma.stockAsset.upsert.mock.calls as [
          {
            where: { canonicalSymbol: string };
            update: Record<string, unknown>;
            create: Record<string, unknown>;
          },
        ][]
      )[0][0];
      expect(upsertArg.where).toEqual({ canonicalSymbol: 'AAPL' });
      // create-only: empty update so an already-fetched name is preserved.
      expect(upsertArg.update).toEqual({});
      expect(upsertArg.create).toMatchObject({
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        currency: 'USD',
      });
      expect(mockYahoo.getSymbolInfo).toHaveBeenCalledWith('AAPL');
      const arg = (
        mockPrisma.stockAsset.updateMany.mock.calls as [
          { where: { canonicalSymbol: string }; data: { name?: string } },
        ][]
      )[0][0];
      expect(arg.where).toEqual({ canonicalSymbol: 'AAPL' });
      expect(arg.data.name).toBe('Apple Inc.');
    });

    it('skips the Yahoo fetch when the asset already has a name', async () => {
      mockPrisma.stockAsset.upsert.mockResolvedValue({ name: 'Apple Inc.' });

      await service.registerFromPosition({
        canonicalSymbol: 'AAPL',
        ticker: 'AAPL',
        exchangeId: 'ex-us',
        currency: 'USD',
      });

      expect(mockYahoo.getSymbolInfo).not.toHaveBeenCalled();
      expect(mockPrisma.stockAsset.updateMany).not.toHaveBeenCalled();
    });

    it('uses the ticker as the key when canonicalSymbol is null', async () => {
      await service.registerFromPosition({
        canonicalSymbol: null,
        ticker: '2330',
        exchangeId: 'ex-tw',
        currency: 'TWD',
      });

      const upsertArg = (
        mockPrisma.stockAsset.upsert.mock.calls as [
          { where: { canonicalSymbol: string } },
        ][]
      )[0][0];
      expect(upsertArg.where).toEqual({ canonicalSymbol: '2330' });
    });

    it('is best-effort — never throws when the upsert fails', async () => {
      mockPrisma.stockAsset.upsert.mockRejectedValue(new Error('db down'));

      await expect(
        service.registerFromPosition({
          canonicalSymbol: 'AAPL',
          ticker: 'AAPL',
          exchangeId: null,
          currency: null,
        }),
      ).resolves.toBeUndefined();
      expect(mockYahoo.getSymbolInfo).not.toHaveBeenCalled();
    });

    it('no-ops when there is no usable key', async () => {
      await service.registerFromPosition({
        canonicalSymbol: null,
        ticker: '   ',
        exchangeId: null,
        currency: null,
      });
      expect(mockPrisma.stockAsset.upsert).not.toHaveBeenCalled();
    });
  });

  describe('fetchAndStoreName', () => {
    it('stores a trimmed non-empty name + stamps nameCheckedAt, and reports success', async () => {
      mockYahoo.getSymbolInfo.mockResolvedValue({
        ticker: 'AAPL',
        exchange: 'NasdaqGS',
        currency: 'USD',
        name: '  Apple Inc.  ',
      });

      await expect(service.fetchAndStoreName('AAPL')).resolves.toBe(true);
      const arg = (
        mockPrisma.stockAsset.updateMany.mock.calls as [
          {
            where: { canonicalSymbol: string };
            data: { name?: string; nameCheckedAt: Date };
          },
        ][]
      )[0][0];
      expect(arg.where).toEqual({ canonicalSymbol: 'AAPL' });
      expect(arg.data.name).toBe('Apple Inc.');
      expect(arg.data.nameCheckedAt).toBeInstanceOf(Date);
    });

    it('updates the name when Yahoo now reports a different one (rename propagates)', async () => {
      mockYahoo.getSymbolInfo.mockResolvedValue({
        ticker: 'FB',
        exchange: 'NasdaqGS',
        currency: 'USD',
        name: 'Meta Platforms, Inc.',
      });

      await service.fetchAndStoreName('FB');
      const arg = (
        mockPrisma.stockAsset.updateMany.mock.calls as [
          { data: { name?: string } },
        ][]
      )[0][0];
      expect(arg.data.name).toBe('Meta Platforms, Inc.');
    });

    it('on an empty/null response: stamps nameCheckedAt but PRESERVES the name (never wipes a good one)', async () => {
      mockYahoo.getSymbolInfo.mockResolvedValue({
        ticker: 'OBSCURE',
        exchange: null,
        currency: null,
        name: null,
      });

      await expect(service.fetchAndStoreName('OBSCURE')).resolves.toBe(false);
      const arg = (
        mockPrisma.stockAsset.updateMany.mock.calls as [
          { data: Record<string, unknown> },
        ][]
      )[0][0];
      // stamped, but no `name` key → existing name (if any) untouched.
      expect(arg.data).toHaveProperty('nameCheckedAt');
      expect(arg.data).not.toHaveProperty('name');
    });

    it('never throws and writes nothing when the Yahoo call rejects (retried promptly, not rotated)', async () => {
      mockYahoo.getSymbolInfo.mockRejectedValue(new Error('yahoo 429'));

      await expect(service.fetchAndStoreName('AAPL')).resolves.toBe(false);
      expect(mockPrisma.stockAsset.updateMany).not.toHaveBeenCalled();
    });
  });
});
