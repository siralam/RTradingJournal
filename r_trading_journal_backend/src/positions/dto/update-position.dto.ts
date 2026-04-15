import {
  IsString,
  IsDateString,
  IsOptional,
  IsNumber,
  IsArray,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdatePositionDto {
  @ApiProperty({
    description: 'Position entry date and time (ISO 8601)',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  entryDate?: string;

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
