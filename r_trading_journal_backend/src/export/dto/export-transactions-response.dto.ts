import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AssetType, CashflowType, TransactionType } from '@prisma/client';

// Dates are UTC instants (ISO 8601). Amounts are decimal strings
// (conventions #9). A field that does not apply to a row is `null`, never 0.

export class TransactionExportRowDto {
  @ApiProperty() id: string;
  @ApiProperty() positionId: string;
  @ApiProperty({ example: '2026-01-15T10:30:00.000Z' }) date: string;
  @ApiProperty({ enum: TransactionType }) transactionType: TransactionType;
  @ApiProperty({
    example: '2828.HK',
    description:
      'Exchange-qualified symbol (canonicalSymbol); the ticker for crypto, ' +
      'custom assets and old stock rows without one.',
  })
  symbol: string;
  @ApiProperty({ enum: AssetType }) assetType: AssetType;

  @ApiProperty({ description: "The owning position's currency." })
  currency: string;

  @ApiProperty({
    description: 'BUY/SELL only (always positive). Null for DIVIDEND/OTHERS.',
    nullable: true,
    type: String,
  })
  quantity: string | null;

  @ApiProperty({
    description: 'BUY/SELL only. Null for DIVIDEND/OTHERS.',
    nullable: true,
    type: String,
  })
  price: string | null;

  @ApiProperty({
    description: 'DIVIDEND/OTHERS only. Null for BUY/SELL.',
    nullable: true,
    type: String,
  })
  amount: string | null;

  @ApiProperty({ type: String }) fees: string;
  @ApiProperty({ nullable: true, type: String }) remarks: string | null;

  @ApiProperty({
    type: [String],
    description: 'Tag names. A deleted tag is left out.',
  })
  tags: string[];
}

export class CashflowExportRowDto {
  @ApiProperty() id: string;
  @ApiProperty() date: string;
  @ApiProperty({ enum: CashflowType }) cashflowType: CashflowType;
  @ApiProperty({ type: String }) amount: string;
  @ApiProperty() currency: string;
  @ApiProperty({ nullable: true, type: String }) remarks: string | null;
  @ApiProperty({ type: [String] }) tags: string[];
}

export class FxConversionExportRowDto {
  @ApiProperty() id: string;
  @ApiProperty() date: string;
  @ApiProperty() fromCurrency: string;
  @ApiProperty({ type: String }) fromAmount: string;
  @ApiProperty() toCurrency: string;
  @ApiProperty({ type: String }) toAmount: string;
  @ApiProperty({ type: String }) fee: string;
  @ApiProperty() feeCurrency: string;
  @ApiProperty({ nullable: true, type: String }) remarks: string | null;
  @ApiProperty({ type: [String] }) tags: string[];
}

export class ExportTransactionsResponseDto {
  @ApiProperty({
    description:
      'The journal timezone that `from` / `to` were read in (IANA name).',
    example: 'Asia/Hong_Kong',
  })
  timezone: string;

  @ApiProperty({ nullable: true, type: String, example: '2026-01-01' })
  from: string | null;

  @ApiProperty({ nullable: true, type: String, example: '2026-12-31' })
  to: string | null;

  @ApiPropertyOptional({ type: [TransactionExportRowDto] })
  transactions?: TransactionExportRowDto[];

  @ApiPropertyOptional({ type: [CashflowExportRowDto] })
  cashflows?: CashflowExportRowDto[];

  @ApiPropertyOptional({ type: [FxConversionExportRowDto] })
  fxConversions?: FxConversionExportRowDto[];
}
