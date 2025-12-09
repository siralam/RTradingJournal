import {
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsNumber,
  IsArray,
} from 'class-validator';

export enum AssetType {
  STOCK = 'STOCK',
  CRYPTO = 'CRYPTO',
}

export class CreatePositionDto {
  @IsString()
  ticker: string;

  @IsEnum(AssetType)
  assetType: AssetType;

  @IsString()
  exchange: string;

  @IsDateString()
  entryDate: string;

  @IsOptional()
  @IsDateString()
  exitDate?: string;

  @IsOptional()
  @IsNumber()
  initialStopLoss?: number;

  @IsOptional()
  @IsNumber()
  currentStopLoss?: number;

  @IsArray()
  @IsString({ each: true })
  tags: string[];

  @IsOptional()
  @IsString()
  remarks?: string;
}

