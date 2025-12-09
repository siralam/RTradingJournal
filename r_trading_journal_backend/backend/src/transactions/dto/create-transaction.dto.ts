import {
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsNumber,
  IsArray,
} from 'class-validator';

export enum TransactionType {
  BUY = 'BUY',
  SELL = 'SELL',
  DIVIDEND = 'DIVIDEND',
  OTHERS = 'OTHERS',
}

export enum AssetType {
  STOCK = 'STOCK',
  CRYPTO = 'CRYPTO',
}

export class CreateTransactionDto {
  @IsEnum(TransactionType)
  type: TransactionType;

  @IsString()
  ticker: string;

  @IsEnum(AssetType)
  assetType: AssetType;

  @IsDateString()
  date: string;

  @IsOptional()
  @IsNumber()
  units?: number;

  @IsOptional()
  @IsNumber()
  price?: number;

  @IsNumber()
  fees: number;

  @IsNumber()
  amount: number;

  @IsOptional()
  @IsString()
  remarks?: string;

  @IsArray()
  @IsString({ each: true })
  tags: string[];

  @IsString()
  positionId: string;
}

