import {
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';

// Mirrors the DB column bound: DECIMAL(65,30) → 35 integer digits + 30 fractional digits.
const MAX_INT_DIGITS = 35;
const MAX_FRAC_DIGITS = 30;
const DECIMAL_STRING_PATTERN = /^-?(\d+(\.\d+)?|\.\d+)$/;

export function IsDecimalString(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isDecimalString',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string') return false;
          if (value.length === 0) return false;
          if (!DECIMAL_STRING_PATTERN.test(value)) return false;

          const unsigned = value.startsWith('-') ? value.slice(1) : value;
          const [intPart, fracPart = ''] = unsigned.split('.');
          if (intPart.length > MAX_INT_DIGITS) return false;
          if (fracPart.length > MAX_FRAC_DIGITS) return false;
          return true;
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be a plain decimal string (e.g. "123.45"), no scientific notation, up to ${MAX_INT_DIGITS} integer digits and ${MAX_FRAC_DIGITS} fractional digits`;
        },
      },
    });
  };
}
