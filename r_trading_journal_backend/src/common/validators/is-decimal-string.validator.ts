import {
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';
import {
  isPlainDecimalString,
  MAX_DECIMAL_INT_DIGITS,
  MAX_DECIMAL_FRAC_DIGITS,
} from '../decimal';

export function IsDecimalString(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isDecimalString',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        // SSOT: the accepted decimal-string shape lives in common/decimal.ts so
        // the DTO ingress path and the CSV import ingress path never drift.
        validate: (value: unknown) => isPlainDecimalString(value),
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be a plain decimal string (e.g. "123.45"), no scientific notation, up to ${MAX_DECIMAL_INT_DIGITS} integer digits and ${MAX_DECIMAL_FRAC_DIGITS} fractional digits`;
        },
      },
    });
  };
}
