import { ApiProperty } from '@nestjs/swagger';

export class StockSymbolSearchExchangeDto {
  @ApiProperty({ example: 'cl1abcd2e0000xyz' })
  id!: string;

  @ApiProperty({
    example: 'MX',
    description:
      'Provider-agnostic exchange code (the suffix used in canonical symbols, e.g. "MX" → "AAPL.MX").',
  })
  exchangeCode!: string;

  @ApiProperty({ example: 'Mexican Stock Exchange' })
  name!: string;

  @ApiProperty({ example: 'MXN' })
  currency!: string;
}

export class StockSymbolSearchMatchDto {
  @ApiProperty({
    example: 'AAPL.MX',
    description:
      'Canonical exchange-qualified symbol used to look up market data.',
  })
  canonicalSymbol!: string;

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
