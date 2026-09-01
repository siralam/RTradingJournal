import { ApiProperty } from '@nestjs/swagger';
import { SupportRequestCategory, SupportRequestType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsStorableText } from '../../common/validators/is-storable-text.validator';
import {
  SUPPORT_APP_VERSION_MAX,
  SUPPORT_CONTENT_MAX,
  SUPPORT_TITLE_MAX,
} from '../support.constants';

/**
 * Body of `POST /support/requests`.
 *
 * The request is `multipart/form-data`, and `@fastify/multipart` is registered
 * WITHOUT `attachFieldsToBody` (main.ts), so `req.body` is undefined and the
 * global ValidationPipe never sees these fields. This class is therefore
 * applied PROGRAMMATICALLY by the controller, over the object the upload
 * reader assembles from the parts — see `SupportController.create`. Keeping
 * the decorators here (rather than hand-rolling `if` checks in the reader)
 * keeps one source of truth for the field contract.
 *
 * Every value arrives as a string: multipart has no types.
 *
 * Each free-text field is trimmed BEFORE validation, so a whitespace-only
 * submission is rejected by @IsNotEmpty rather than stored as "   ", and is
 * checked by @IsStorableText, because a length-valid string can still contain
 * a NUL byte that Postgres refuses — which would surface as a 500 rather than
 * a 400.
 */
export class CreateSupportRequestDto {
  @ApiProperty({
    enum: SupportRequestType,
    description: 'Whether the user is asking for help or giving feedback.',
  })
  @IsEnum(SupportRequestType)
  type: SupportRequestType;

  @ApiProperty({
    enum: SupportRequestCategory,
    description: 'Triage hint. The same list is offered for both types.',
  })
  @IsEnum(SupportRequestCategory)
  category: SupportRequestCategory;

  @ApiProperty({
    description: 'Short summary line.',
    maxLength: SUPPORT_TITLE_MAX,
    example: 'Dashboard NAV shows -- after I add a position',
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @IsStorableText()
  @MaxLength(SUPPORT_TITLE_MAX)
  title: string;

  @ApiProperty({
    description: 'The full message.',
    maxLength: SUPPORT_CONTENT_MAX,
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @IsStorableText()
  @MaxLength(SUPPORT_CONTENT_MAX)
  content: string;

  @ApiProperty({
    description:
      'Build identity of the client that submitted, for diagnostics. Stored ' +
      'as opaque text and never parsed.',
    maxLength: SUPPORT_APP_VERSION_MAX,
    required: false,
    example: '202608301200',
  })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @IsStorableText()
  @MaxLength(SUPPORT_APP_VERSION_MAX)
  appVersion?: string;
}

/**
 * Trims a string value, leaving anything else untouched so the type
 * validators still see — and reject — the original value.
 */
function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/**
 * Trims, then treats an empty result as ABSENT rather than as a value.
 *
 * Only for the optional diagnostic field. `@IsOptional()` short-circuits on
 * `undefined`/`null`, but a multipart part is always a string, so a client
 * that unconditionally appends `appVersion` — the natural way to send a build
 * stamp — submits `''` whenever the stamp is unavailable. Without this, that
 * empty string fails @IsNotEmpty and the whole submission is rejected, losing
 * the user's 4000 characters because a DIAGNOSTIC field was blank. There is
 * no "clear this field" semantic to protect here (the row is written once and
 * never updated), so empty and absent genuinely mean the same thing.
 */
function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}
