import { IsEnum, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { ImportPositionMatching } from '@prisma/client';
import { IsIanaTimezone } from '../../common/validators/is-iana-timezone.validator';
import { MAX_CSV_TEXT_LENGTH } from '../import.constants';

export { ImportPositionMatching };

export class CreateCsvImportDto {
  @ApiProperty({
    description:
      'Raw CSV text. Header row required; dates must be YYYY-MM-DD[ HH:mm[:ss]].',
    example: 'date,symbol,quantity,price\n2024-01-15,AAPL,10,150.5\n',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_CSV_TEXT_LENGTH)
  csvText: string;

  @ApiProperty({
    description:
      'IANA timezone the transaction dates are interpreted in. Date-only rows anchor at noon in this zone.',
    example: 'Asia/Tokyo',
  })
  @IsIanaTimezone()
  timezone: string;

  @ApiProperty({
    description:
      'How same-symbol rows map onto positions: MERGE into an existing live position, or always CREATE_NEW.',
    enum: ImportPositionMatching,
    example: ImportPositionMatching.MERGE,
  })
  @IsEnum(ImportPositionMatching)
  positionMatching: ImportPositionMatching;
}
