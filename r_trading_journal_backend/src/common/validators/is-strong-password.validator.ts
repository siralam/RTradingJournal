import {
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';

// Password policy:
//   - 8 to 128 chars (upper bound prevents bcrypt-DoS via huge inputs;
//     bcrypt also silently truncates >72 bytes, so allowing unbounded
//     input would give a false sense of strength).
//   - At least 1 letter, 1 digit, 1 special character from ALLOWED_SPECIALS.
// The special-character set mirrors common commercial policies (OWASP ASCII
// printable specials, excluding whitespace and control characters).
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const ALLOWED_SPECIAL_CHARS = `!@#$%^&*()_+-=[]{};':"\\|,.<>/?~\``;

const LETTER_RE = /[A-Za-z]/;
const DIGIT_RE = /\d/;
// Escape regex metacharacters in the special-char set.
const SPECIAL_RE = new RegExp(
  `[${ALLOWED_SPECIAL_CHARS.replace(/[\\\]\-^]/g, '\\$&')}]`,
);
// Reject any character outside [printable ASCII minus space] to keep the
// allowed alphabet explicit and prevent control/whitespace characters.
const ALLOWED_CHAR_RE = new RegExp(
  `^[A-Za-z0-9${ALLOWED_SPECIAL_CHARS.replace(/[\\\]\-^]/g, '\\$&')}]+$`,
);

export function isStrongPassword(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length < MIN_PASSWORD_LENGTH) return false;
  if (value.length > MAX_PASSWORD_LENGTH) return false;
  if (!ALLOWED_CHAR_RE.test(value)) return false;
  if (!LETTER_RE.test(value)) return false;
  if (!DIGIT_RE.test(value)) return false;
  if (!SPECIAL_RE.test(value)) return false;
  return true;
}

export function IsStrongPassword(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isStrongPassword',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return isStrongPassword(value);
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters and include at least one letter, one digit, and one special character (${ALLOWED_SPECIAL_CHARS})`;
        },
      },
    });
  };
}
