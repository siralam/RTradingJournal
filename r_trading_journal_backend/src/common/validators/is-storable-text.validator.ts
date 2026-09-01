import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

/**
 * Matches characters Postgres cannot store in a `text`/`varchar` column, or
 * that have no business in a plain-text field.
 *
 * Two classes of input are genuinely UNSTORABLE, and both pass every length
 * and type check before aborting the INSERT — turning ordinary user input
 * into a 500:
 *   - U+0000: Postgres rejects a NUL byte in a text value outright.
 *   - an UNPAIRED surrogate (U+D800-U+DFFF with no partner): it has no UTF-8
 *     encoding at all, so it cannot survive the wire to the database.
 *     Multipart cannot deliver one (busboy decodes UTF-8 and substitutes
 *     U+FFFD), but a JSON body can, and this validator is written for any
 *     untrusted string rather than for one endpoint.
 *
 * The remaining control characters (the rest of C0, DEL, and C1) are rejected
 * for a weaker reason: they cannot be typed into a form legitimately and only
 * serve to corrupt log lines and admin views. TAB, LF and CR are deliberately
 * allowed so multi-line text keeps working.
 */
const UNSTORABLE_TEXT = new RegExp(
  [
    // C0 controls except TAB (09), LF (0A) and CR (0D); plus DEL and C1.
    '[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F]',
    // A high surrogate not followed by a low one.
    '[\\uD800-\\uDBFF](?![\\uDC00-\\uDFFF])',
    // A low surrogate not preceded by a high one.
    '(?<![\\uD800-\\uDBFF])[\\uDC00-\\uDFFF]',
  ].join('|'),
);

/**
 * Rejects text a Postgres text column cannot hold, plus control characters
 * that have no place in a plain-text field. Use on any string written
 * straight to the database from untrusted input: length and type validation
 * alone does NOT make a string storable.
 */
export function IsStorableText(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isStorableText',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return typeof value === 'string' && !UNSTORABLE_TEXT.test(value);
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must not contain null bytes or control characters`;
        },
      },
    });
  };
}
