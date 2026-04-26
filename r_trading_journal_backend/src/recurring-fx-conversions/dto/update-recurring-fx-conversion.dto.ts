import { PartialType } from '@nestjs/swagger';
import { CreateRecurringFXConversionDto } from './create-recurring-fx-conversion.dto';

export class UpdateRecurringFXConversionDto extends PartialType(
  CreateRecurringFXConversionDto,
) {}
