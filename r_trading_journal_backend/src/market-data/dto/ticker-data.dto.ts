import { ApiProperty } from '@nestjs/swagger';

/**
 * Response DTO for stock ticker data
 */
export class StockTickerData {
  @ApiProperty({ example: 'AAPL', description: 'Ticker symbol' })
  ticker: string;

  @ApiProperty({ example: 'STOCK', enum: ['STOCK'] })
  assetType: 'STOCK';

  @ApiProperty({ example: 185.5, description: 'Opening price' })
  open: number;

  @ApiProperty({ example: 187.2, description: 'Highest price of the day' })
  high: number;

  @ApiProperty({ example: 184.1, description: 'Lowest price of the day' })
  low: number;

  @ApiProperty({ example: 186.75, description: 'Current/last traded price' })
  price: number;

  @ApiProperty({ example: 52340000, description: 'Trading volume' })
  volume: number;

  @ApiProperty({ example: '2026-01-10', description: 'Latest trading day' })
  latestTradingDay: string;

  @ApiProperty({ example: 185.0, description: 'Previous close price' })
  previousClose: number;

  @ApiProperty({
    example: 1.75,
    description: 'Price change from previous close',
  })
  change: number;

  @ApiProperty({
    example: '0.95%',
    description: 'Percentage change from previous close',
  })
  changePercent: string;
}

/**
 * Response DTO for crypto ticker data
 */
export class CryptoTickerData {
  @ApiProperty({ example: 'BTC', description: 'Crypto currency code' })
  ticker: string;

  @ApiProperty({ example: 'CRYPTO', enum: ['CRYPTO'] })
  assetType: 'CRYPTO';

  @ApiProperty({ example: 'Bitcoin', description: 'Currency name' })
  name: string;

  @ApiProperty({ example: 95000.5, description: 'Exchange rate to USD' })
  price: number;

  @ApiProperty({ example: 94950.0, description: 'Bid price' })
  bidPrice: number;

  @ApiProperty({ example: 95050.0, description: 'Ask price' })
  askPrice: number;

  @ApiProperty({
    example: '2026-01-11 12:30:00',
    description: 'Last refreshed time',
  })
  lastRefreshed: string;
}

/**
 * Union type for ticker data response
 */
export type TickerData = StockTickerData | CryptoTickerData;
