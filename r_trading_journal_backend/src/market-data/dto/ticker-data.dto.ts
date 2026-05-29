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
    example: '1.75',
    nullable: true,
    description:
      'Absolute price change from previous close, as a decimal string in the position currency. Null when the provider gave no usable previous close — never fabricated as 0.',
  })
  change: string | null;

  @ApiProperty({
    example: '0.0095',
    nullable: true,
    description:
      'Change vs previous close as a decimal-string FRACTION (0.0095 = 0.95%), not a display-formatted percent. Null when unavailable — never 0.',
  })
  changePercent: string | null;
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

  @ApiProperty({
    example: '0.0253',
    nullable: true,
    description:
      'Trailing-24h change as a decimal-string FRACTION (0.0253 = 2.53%; CoinGecko usd_24h_change ÷ 100), not a display-formatted percent. Null when the provider did not supply it — never fabricated as 0. CoinGecko exposes no absolute-change figure, so crypto has no `change` field.',
  })
  changePercent: string | null;
}

/**
 * Union type for ticker data response
 */
export type TickerData = StockTickerData | CryptoTickerData;
