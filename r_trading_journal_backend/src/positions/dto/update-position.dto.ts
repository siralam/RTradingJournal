import {
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsNumber,
  IsArray,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { AssetType } from './create-position.dto';

export class UpdatePositionDto {
  @ApiProperty({
    description: 'Stock ticker or crypto symbol',
    example: 'AAPL',
    required: false,
  })
  @IsOptional()
  @IsString()
  ticker?: string;

  @ApiProperty({
    description: 'Type of asset',
    enum: AssetType,
    example: AssetType.STOCK,
    required: false,
  })
  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @ApiProperty({
    description: 'Exchange where the asset is traded',
    example: 'NASDAQ',
    required: false,
  })
  @IsOptional()
  @IsString()
  exchange?: string;

  @ApiProperty({
    description: 'Currency the asset is denominated in',
    example: 'USD',
    required: false,
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({
    description: 'Position entry date and time (ISO 8601)',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  entryDate?: string;

  @ApiProperty({
    description: 'Position exit date and time (ISO 8601)',
    example: '2024-02-15T14:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  exitDate?: string;

  @ApiProperty({
    description: 'Initial stop loss price',
    example: 150.0,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  initialStopLoss?: number;

  @ApiProperty({
    description: 'Current stop loss price (can be updated)',
    example: 155.0,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  currentStopLoss?: number;

  @ApiProperty({
    description: 'Array of tag names associated with this position',
    type: [String],
    example: ['tech', 'growth'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiProperty({
    description: 'Additional notes or remarks about the position',
    example: 'Long-term tech position',
    required: false,
  })
  @IsOptional()
  @IsString()
  remarks?: string;
}

