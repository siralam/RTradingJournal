import { ApiProperty } from '@nestjs/swagger';

export class StockSymbolSearchExchangeDto {
  @ApiProperty({ example: 'cl1abcd2e0000xyz' })
  id!: string;

  @ApiProperty({ example: 'MX' })
  finnhubExchangeId!: string;

  @ApiProperty({ example: 'Mexican Stock Exchange' })
  name!: string;

  @ApiProperty({ example: 'MXN' })
  currency!: string;
}

export class StockSymbolSearchMatchDto {
  @ApiProperty({
    example: 'AAPL.MX',
    description: 'The Finnhub query symbol to use when fetching prices',
  })
  finnhubSymbolId!: string;

  @ApiProperty({
    example: 'AAPL.MX',
    description: 'Human-friendly display form of the symbol',
  })
  displaySymbol!: string;

  @ApiProperty({ example: 'APPLE INC' })
  description!: string;

  @ApiProperty({ type: StockSymbolSearchExchangeDto })
  exchange!: StockSymbolSearchExchangeDto;
}

export class StockSymbolSearchResponseDto {
  @ApiProperty({ example: 'AAPL' })
  query!: string;

  @ApiProperty({ type: [StockSymbolSearchMatchDto] })
  matches!: StockSymbolSearchMatchDto[];
}
