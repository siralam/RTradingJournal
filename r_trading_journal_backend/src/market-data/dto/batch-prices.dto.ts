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
    example: 'crypto_5bd9e24dd56f254b30c61e4692b8a77d',
    description:
      'Internal crypto asset ID (CRYPTO only). When present, used for unambiguous price lookup.',
    required: false,
  })
  @IsOptional()
  @IsString()
  cryptoAssetId?: string;
}

export class BatchPricesDto {
  @ApiProperty({
    type: [TickerRequest],
    description: 'Array of ticker requests',
    example: [
      { assetType: 'STOCK', ticker: 'AAPL' },
      {
        assetType: 'CRYPTO',
        ticker: 'BTC',
        cryptoAssetId: 'crypto_5bd9e24dd56f254b30c61e4692b8a77d',
      },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TickerRequest)
  tickers: TickerRequest[];
}
