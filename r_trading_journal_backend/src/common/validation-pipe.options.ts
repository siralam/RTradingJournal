import { ValidationPipeOptions } from '@nestjs/common';

/**
 * The global `ValidationPipe` configuration, in ONE place so a DTO spec can
 * validate under the same rules the application actually runs.
 *
 * This is not tidiness. A spec that calls bare `validate(plainToInstance(...))`
 * reproduces neither `whitelist` nor `enableImplicitConversion`, so it tests a
 * configuration that does not exist — and both of the defects this file was
 * extracted for were invisible to exactly such a spec:
 *
 *   - `enableImplicitConversion` coerces BEFORE validation, so the string
 *     "false" reaches an `@IsBoolean()` field as `true`. On a publish flag,
 *     that turns "unpublish" into "publish".
 *   - `@ValidateNested()` on an ARRAY value validates the elements, so `[]`
 *     satisfies it vacuously and the object-shaped field reaches the service
 *     as an array.
 *
 * Specs should import these options rather than restating them; restating is
 * how the two drift apart again.
 */
export const VALIDATION_PIPE_OPTIONS: ValidationPipeOptions = {
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: {
    enableImplicitConversion: true,
  },
};
