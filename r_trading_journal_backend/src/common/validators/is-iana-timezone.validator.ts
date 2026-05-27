import {
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';
import { isValidIanaTimezone } from '../utils/timezone';

/**
 * Validates that the value is a known IANA timezone name (as recognised
 * by `Intl.DateTimeFormat`). Accepts case-insensitive input and common
 * aliases (e.g. `UTC`, `Etc/UTC`, `GMT`, `US/Eastern`); reject unknown
 * names with a 400. Canonicalisation happens separately at the service
 * layer via `normalizeIanaTimezone`.
 */
export function IsIanaTimezone(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isIanaTimezone',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return isValidIanaTimezone(value);
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be a valid IANA timezone name (e.g. "UTC", "Asia/Hong_Kong")`;
        },
      },
    });
  };
}
