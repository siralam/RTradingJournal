import { ApiProperty } from '@nestjs/swagger';

export class SymbolInfoDto {
  @ApiProperty({ example: 'AAPL', description: 'Ticker symbol' })
  ticker: string;

  @ApiProperty({
    example: 'NASDAQ',
    description: 'Exchange name',
    nullable: true,
  })
  exchange: string | null;

  @ApiProperty({
    example: 'USD',
    description: 'Trading currency',
    nullable: true,
  })
  currency: string | null;
}
