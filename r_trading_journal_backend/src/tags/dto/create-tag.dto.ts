import { IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateTagDto {
  @ApiProperty({ 
    description: 'Tag name', 
    example: 'Tech Stocks' 
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ 
    description: 'Tag color in hex format', 
    example: '#3B82F6',
    required: false,
    default: '#3B82F6'
  })
  @IsOptional()
  @IsString()
  color?: string;
}

