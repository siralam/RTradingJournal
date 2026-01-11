import { IsString, IsArray, ValidateNested, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class TickerRequest {
  @ApiProperty({ example: 'AAPL', description: 'Ticker symbol' })
  @IsString()
  ticker: string;

  @ApiProperty({
    enum: ['STOCK', 'CRYPTO'],
    description: 'Asset type',
    example: 'STOCK',
  })
  @IsIn(['STOCK', 'CRYPTO'])
  assetType: 'STOCK' | 'CRYPTO';
}

export class BatchPricesDto {
  @ApiProperty({
    type: [TickerRequest],
    description: 'Array of ticker requests',
    example: [
      { ticker: 'AAPL', assetType: 'STOCK' },
      { ticker: 'BTC', assetType: 'CRYPTO' },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TickerRequest)
  tickers: TickerRequest[];
}

