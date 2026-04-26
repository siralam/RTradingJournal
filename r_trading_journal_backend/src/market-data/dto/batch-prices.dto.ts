import {
  IsString,
  IsArray,
  ValidateNested,
  IsIn,
  IsOptional,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class TickerRequest {
  @ApiProperty({
    enum: ['STOCK', 'CRYPTO'],
    description: 'Asset type',
    example: 'STOCK',
  })
  @IsIn(['STOCK', 'CRYPTO'])
  assetType: 'STOCK' | 'CRYPTO';

  @ApiProperty({ example: 'AAPL', description: 'Ticker symbol' })
  @IsString()
  ticker: string;

  @ApiProperty({
    example: 'bitcoin',
    description:
      'CoinGecko coin ID (CRYPTO only). When present, used for unambiguous price lookup.',
    required: false,
  })
  @IsOptional()
  @IsString()
  coinGeckoId?: string;
}

export class BatchPricesDto {
  @ApiProperty({
    type: [TickerRequest],
    description: 'Array of ticker requests',
    example: [
      { assetType: 'STOCK', ticker: 'AAPL' },
      { assetType: 'CRYPTO', ticker: 'BTC' },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TickerRequest)
  tickers: TickerRequest[];
}
