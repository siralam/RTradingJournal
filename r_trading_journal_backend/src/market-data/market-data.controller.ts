import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiExtraModels,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { MarketDataService } from './market-data.service';
import { BatchPricesDto } from './dto/batch-prices.dto';
import { StockTickerData, CryptoTickerData } from './dto/ticker-data.dto';
import { SymbolInfoDto } from './dto/symbol-info.dto';
import { FXRateResponseDto } from './dto/fx-rate-response.dto';
import { StockSymbolSearchResponseDto } from './dto/stock-symbol-search.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('market-data')
@Controller('market')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
@ApiExtraModels(StockTickerData, CryptoTickerData)
export class MarketDataController {
  constructor(private readonly marketDataService: MarketDataService) {}

  @Get('ticker/stock/:ticker')
  @ApiOperation({ summary: 'Get comprehensive data for a stock ticker' })
  @ApiParam({
    name: 'ticker',
    example: 'AAPL',
    description: 'Stock ticker symbol',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns comprehensive stock data including open, high, low, price, volume, change',
    type: StockTickerData,
  })
  async getStockTicker(
    @Param('ticker') ticker: string,
  ): Promise<StockTickerData> {
    return this.marketDataService.getStockTickerData(ticker.toUpperCase());
  }

  @Get('ticker/crypto/:ticker')
  @ApiOperation({ summary: 'Get comprehensive data for a cryptocurrency' })
  @ApiParam({
    name: 'ticker',
    example: 'BTC',
    description: 'Cryptocurrency symbol',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns crypto data including price, bid, ask, and name',
    type: CryptoTickerData,
  })
  async getCryptoTicker(
    @Param('ticker') ticker: string,
    @Query('cryptoAssetId') cryptoAssetId: string,
  ): Promise<CryptoTickerData> {
    return this.marketDataService.getCryptoTickerData(
      ticker.toUpperCase(),
      cryptoAssetId,
    );
  }

  @Post('batch')
  @ApiOperation({
    summary:
      'Get price, absolute change and percent change for multiple tickers',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns price + change per ticker. `change` (absolute) and `changePercent` are decimal STRINGS (decimal contract); `changePercent` is a FRACTION (0.0095 = 0.95%), not a display percent. The change window is "vs previous close" for STOCK and rolling-24h for CRYPTO. Both change fields are null when the provider did not supply them — never fabricated as 0. CRYPTO has no absolute `change` (CoinGecko exposes only the percent).',
    schema: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        properties: {
          price: { type: 'number', example: 185.5 },
          change: { type: 'string', nullable: true, example: '1.75' },
          changePercent: { type: 'string', nullable: true, example: '0.0095' },
        },
      },
      example: {
        AAPL: { price: 185.5, change: '1.75', changePercent: '0.0095' },
        MSFT: { price: 420.3, change: '-5.1', changePercent: '-0.012' },
        crypto_5bd9e24dd56f254b30c61e4692b8a77d: {
          price: 95000,
          change: null,
          changePercent: '0.0253',
        },
      },
    },
  })
  async getBatchPrices(@Body() dto: BatchPricesDto) {
    return this.marketDataService.getBatchPriceDetails(dto.tickers, 10_000);
  }

  @Get('exchange/:ticker')
  @ApiOperation({
    summary: 'Get exchange and currency info for a stock ticker',
  })
  @ApiParam({
    name: 'ticker',
    example: 'AAPL',
    description: 'Stock ticker symbol',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns exchange and currency for the ticker (cached in Redis)',
    type: SymbolInfoDto,
  })
  async getExchangeInfo(
    @Param('ticker') ticker: string,
  ): Promise<SymbolInfoDto> {
    return this.marketDataService.getSymbolInfo(ticker);
  }

  @Get('stock-search')
  @ApiOperation({
    summary: 'Search Finnhub for stock symbols, filtered to known exchanges',
  })
  @ApiQuery({
    name: 'q',
    required: true,
    description: 'Symbol query (case-insensitive, e.g. AAPL, BMW, 2330)',
    example: 'AAPL',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns matching common-stock symbols whose exchange is in our table. Cached 24h.',
    type: StockSymbolSearchResponseDto,
  })
  async searchStockSymbols(
    @Query('q') query: string,
  ): Promise<StockSymbolSearchResponseDto> {
    return this.marketDataService.searchStockSymbols(query ?? '');
  }

  @Get('fx-rates')
  @ApiOperation({
    summary: 'Get FX rates for all currencies relative to a base currency',
  })
  @ApiQuery({
    name: 'base',
    required: true,
    description: 'Base currency code (ISO 4217)',
    example: 'TWD',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns rates in "multiply to convert" convention: rates[X] = how many base per 1 X',
    type: FXRateResponseDto,
  })
  async getFXRates(
    @Query('base') baseCurrency: string,
  ): Promise<FXRateResponseDto> {
    return this.marketDataService.getFXRates(baseCurrency);
  }

  @Get('coins')
  @ApiOperation({
    summary: 'Get crypto asset list for client-side search',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns crypto assets with internal id, symbol (uppercase), and name. CoinGecko currently populates the list and provider mappings.',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            example: 'crypto_5bd9e24dd56f254b30c61e4692b8a77d',
          },
          symbol: { type: 'string', example: 'BTC' },
          name: { type: 'string', example: 'Bitcoin' },
          marketCapRank: { type: 'number', nullable: true, example: 1 },
          imageUrl: {
            type: 'string',
            nullable: true,
            example:
              'https://assets.coingecko.com/coins/images/1/large/bitcoin.png',
          },
        },
      },
    },
  })
  async getCoins() {
    return this.marketDataService.getCoinList();
  }

  @Get('benchmark/:symbol')
  @ApiOperation({ summary: 'Get historical benchmark data' })
  @ApiParam({
    name: 'symbol',
    example: 'SPY',
    description: 'Benchmark symbol (e.g., SPY, QQQ)',
  })
  @ApiQuery({
    name: 'startDate',
    required: true,
    description: 'Start date (ISO format)',
    example: '2025-01-01',
  })
  @ApiQuery({
    name: 'endDate',
    required: true,
    description: 'End date (ISO format)',
    example: '2025-12-31',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns historical OHLCV data',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string', example: '2025-01-02' },
          open: { type: 'number', example: 472.5 },
          high: { type: 'number', example: 478.3 },
          low: { type: 'number', example: 471.1 },
          close: { type: 'number', example: 475.25 },
          volume: { type: 'number', example: 52340000 },
        },
      },
    },
  })
  async getBenchmarkData(
    @Param('symbol') symbol: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
  ) {
    return this.marketDataService.getBenchmarkData(
      symbol.toUpperCase(),
      new Date(startDate),
      new Date(endDate),
    );
  }
}
