import { ApiProperty } from '@nestjs/swagger';

/**
 * Response DTO for stock ticker data
 */
export class StockTickerData {
  @ApiProperty({ example: 'AAPL', description: 'Ticker symbol' })
  ticker: string;

  @ApiProperty({ example: 'STOCK', enum: ['STOCK'] })
  assetType: 'STOCK';

  @ApiProperty({
    example: '185.5',
    nullable: true,
    description: 'Opening price (decimal string). Null when unavailable.',
  })
  open: string | null;

  @ApiProperty({
    example: '187.2',
    nullable: true,
    description:
      'Highest price of the day (decimal string). Null when unavailable.',
  })
  high: string | null;

  @ApiProperty({
    example: '184.1',
    nullable: true,
    description:
      'Lowest price of the day (decimal string). Null when unavailable.',
  })
  low: string | null;

  @ApiProperty({
    example: '186.75',
    nullable: true,
    description:
      'Current/last traded price (decimal string). Null when unavailable.',
  })
  price: string | null;

  @ApiProperty({
    example: 52340000,
    nullable: true,
    description:
      'Trading volume. Null when the source did not provide it — never 0.',
  })
  volume: number | null;

  @ApiProperty({
    example: '2026-01-10',
    nullable: true,
    description: 'Latest trading day. Null when the source did not provide it.',
  })
  latestTradingDay: string | null;

  @ApiProperty({
    example: '185.0',
    nullable: true,
    description:
      'Previous close price (decimal string). Null when unavailable.',
  })
  previousClose: string | null;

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

  @ApiProperty({
    example: 'Bitcoin',
    nullable: true,
    description:
      'Currency name. Not carried in the price cache — currently always null here; never a fabricated empty string.',
  })
  name: string | null;

  @ApiProperty({
    example: '95000.5',
    nullable: true,
    description: 'Price in USD (decimal string). Null when unavailable.',
  })
  price: string | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Bid price (decimal string). Not provided by the current source — always null here, never a fabricated 0.',
  })
  bidPrice: string | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description:
      'Ask price (decimal string). Not provided by the current source — always null here, never a fabricated 0.',
  })
  askPrice: string | null;

  @ApiProperty({
    example: '2026-01-11 12:30:00',
    nullable: true,
    description: 'Last refreshed time. Null when unavailable.',
  })
  lastRefreshed: string | null;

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
