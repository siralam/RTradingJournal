import { PartialType } from '@nestjs/swagger';
import { CreateFXConversionDto } from './create-fx-conversion.dto';

export class UpdateFXConversionDto extends PartialType(CreateFXConversionDto) {}

