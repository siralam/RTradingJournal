import {
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';
import { Prisma } from '@prisma/client';
import { isPlainDecimalString } from '../decimal';

/**
 * Bounds for a position's optional target allocation (a percent of NAV).
 * Defined ONCE here so the create + update DTOs share the exact same rule and
 * cannot drift. The web client keeps its own copy of these bounds (separate
 * codebase) — keep the two in sync if either changes.
 */
export const TARGET_NAV_PERCENT_MIN = new Prisma.Decimal('0.01');
export const TARGET_NAV_PERCENT_MAX = new Prisma.Decimal('100');
export const TARGET_NAV_PERCENT_MAX_DP = 2;

/**
 * Validates a position's `targetNavPercent`: a plain decimal string (reusing
 * the convention-9 shape predicate) between 0.01 and 100 inclusive, with at
 * most 2 fractional digits. `@IsOptional()` on the property already lets
 * `undefined` (omit) and `null` (explicit clear) through, so this only runs on
 * an actual value.
 */
export function IsTargetNavPercent(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isTargetNavPercent',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown) => {
          if (!isPlainDecimalString(value)) return false;
          // At most 2 decimal places (the 0.01 granularity).
          const frac = value.split('.')[1] ?? '';
          if (frac.length > TARGET_NAV_PERCENT_MAX_DP) return false;
          const d = new Prisma.Decimal(value);
          return (
            d.greaterThanOrEqualTo(TARGET_NAV_PERCENT_MIN) &&
            d.lessThanOrEqualTo(TARGET_NAV_PERCENT_MAX)
          );
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be a decimal string between ${TARGET_NAV_PERCENT_MIN.toString()} and ${TARGET_NAV_PERCENT_MAX.toString()} with at most ${TARGET_NAV_PERCENT_MAX_DP} decimal places`;
        },
      },
    });
  };
}
