import { ApiProperty } from '@nestjs/swagger';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';

/**
 * Body of `PATCH /positions/:id/manual-price` (CUSTOM positions only —
 * ADR-51). The server stamps `manualPriceUpdatedAt = now()`; there is no
 * user-supplied "as of" date by design (the dated-price-points model was
 * rejected — see the ADR).
 */
export class UpdateManualPriceDto {
  @ApiProperty({
    description:
      'The new latest price for the CUSTOM position (plain decimal string, ≥ 0 — a genuinely worthless asset may be priced "0").',
    type: String,
    example: '105.5',
  })
  @IsDecimalString()
  price: string;
}
