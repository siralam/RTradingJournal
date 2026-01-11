import { Controller, Get, Post, Param, Query, Body } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
} from '@nestjs/swagger';
import { MarketDataService } from './market-data.service';
import { BatchPricesDto } from './dto/batch-prices.dto';

@ApiTags('market-data')
@Controller('market')
export class MarketDataController {
  constructor(private readonly marketDataService: MarketDataService) {}

  @Get('price/:ticker/:assetType')
  @ApiOperation({ summary: 'Get current price for a ticker' })
  @ApiParam({ name: 'ticker', example: 'AAPL', description: 'Ticker symbol' })
  @ApiParam({
    name: 'assetType',
    enum: ['STOCK', 'CRYPTO'],
    description: 'Asset type',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns the current price',
    schema: {
      type: 'object',
      properties: {
        ticker: { type: 'string', example: 'AAPL' },
        price: { type: 'number', example: 185.5 },
      },
    },
  })
  async getCurrentPrice(
    @Param('ticker') ticker: string,
    @Param('assetType') assetType: 'STOCK' | 'CRYPTO',
  ) {
    const price = await this.marketDataService.getCurrentPrice(
      ticker,
      assetType,
    );
    return { ticker, price };
  }

  @Post('batch')
  @ApiOperation({ summary: 'Get prices for multiple tickers' })
  @ApiResponse({
    status: 200,
    description: 'Returns prices for all requested tickers',
    schema: {
      type: 'object',
      additionalProperties: { type: 'number' },
      example: { AAPL: 185.5, MSFT: 420.3, BTC: 95000 },
    },
  })
  async getBatchPrices(@Body() dto: BatchPricesDto) {
    return this.marketDataService.getBatchPrices(dto.tickers);
  }

  @Get('benchmark/:symbol')
  @ApiOperation({ summary: 'Get historical benchmark data' })
  @ApiParam({ name: 'symbol', example: 'SPY', description: 'Benchmark symbol' })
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
    description: 'Returns historical price data',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string', example: '2025-01-02' },
          value: { type: 'number', example: 475.25 },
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
      symbol,
      new Date(startDate),
      new Date(endDate),
    );
  }
}
