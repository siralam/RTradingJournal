import {
  BadRequestException,
  Controller,
  Logger,
  Post,
  Request,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { SupportRequestCategory, SupportRequestType } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { CreateSupportRequestDto, SupportRequestCreatedDto } from './dto';
import { readSupportUpload } from './support-upload.reader';
import { SupportService } from './support.service';
import {
  SUPPORT_CONTENT_MAX,
  SUPPORT_MAX_ATTACHMENT_BYTES,
  SUPPORT_RATE_LIMIT,
  SUPPORT_RATE_WINDOW_SECONDS,
  SUPPORT_TITLE_MAX,
  SupportError,
} from './support.constants';

/**
 * Help & Feedback intake. One write endpoint; the user
 * gets no read path at all — submissions are triaged by the owner through
 * `/admin/support-requests`.
 *
 * Design notes. Submissions are rows in Postgres, not email (a failed send loses
 * the report silently and nothing can be listed); the DB write is the success
 * criterion, so a failure fails the request loudly. The user gets no history,
 * status or ticket id: a visible status is a promise to maintain it, and the
 * owner is one person (replies go out by email, out of band). Nothing notifies
 * the owner either, by the owner's choice; an urgent report can sit unseen (see
 * TODO.md). The rate limit is keyed on the USER (`UserThrottlerGuard`).
 * Accepted residual: guards run before the body is parsed, so a failed or
 * malformed submission still uses the per-hour budget; the web client validates
 * first, so only a client that bypasses the form can hit this. Any change to
 * what a request stores or how long it is kept also changes the privacy policy
 * (`/legal`, privacy.* keys) in the same commit.
 */
@ApiTags('support')
@Controller('support')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class SupportController {
  private readonly logger = new Logger(SupportController.name);

  constructor(private readonly support: SupportService) {}

  @Post('requests')
  // UserThrottlerGuard keys on req.user.id, so it MUST come after
  // JwtAuthGuard. `sustained` is one of the two names registered in
  // AppModule — a @Throttle entry naming an unregistered throttler is
  // silently ignored, which would leave this endpoint with no limit at all.
  // NOTE the registered `short` window (10/60s) applies here too — the guard
  // evaluates every registered throttler, and a route can only override the
  // ones it names. `sustained` is the binding limit in practice.
  @UseGuards(UserThrottlerGuard)
  @Throttle({
    sustained: {
      ttl: seconds(SUPPORT_RATE_WINDOW_SECONDS),
      limit: SUPPORT_RATE_LIMIT,
    },
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['type', 'category', 'title', 'content'],
      properties: {
        type: { type: 'string', enum: Object.values(SupportRequestType) },
        category: {
          type: 'string',
          enum: Object.values(SupportRequestCategory),
        },
        title: { type: 'string', maxLength: SUPPORT_TITLE_MAX },
        content: { type: 'string', maxLength: SUPPORT_CONTENT_MAX },
        appVersion: {
          type: 'string',
          description: 'Client build identity, for diagnostics.',
        },
        screenshot: {
          type: 'string',
          format: 'binary',
          description:
            `Optional PNG / JPEG / WebP, at most ${SUPPORT_MAX_ATTACHMENT_BYTES} ` +
            'bytes. The type is judged by magic bytes, not by file name.',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Submit a help request or a piece of feedback',
    description:
      `Rate-limited to ${SUPPORT_RATE_LIMIT} submissions per user per hour. ` +
      'Returns the stored request id; the user has no way to read it back by ' +
      'design.',
  })
  @ApiResponse({ status: 201, type: SupportRequestCreatedDto })
  @ApiResponse({
    status: 400,
    description:
      'errorCode INVALID_FIELDS (with a `fields` array), EXPECTED_MULTIPART, ' +
      'MALFORMED_MULTIPART, or UNSUPPORTED_IMAGE_TYPE.',
  })
  @ApiResponse({
    status: 413,
    description: 'errorCode UPLOAD_TOO_LARGE or TOO_MANY_PARTS.',
  })
  @ApiResponse({
    status: 429,
    description: `More than ${SUPPORT_RATE_LIMIT} submissions in an hour.`,
  })
  async create(
    @Request() req: AuthenticatedRequest,
  ): Promise<SupportRequestCreatedDto> {
    const { fields, screenshot } = await readSupportUpload(req);

    // @fastify/multipart is registered without `attachFieldsToBody`, so
    // `req.body` is undefined on a multipart request and the GLOBAL
    // ValidationPipe validates nothing. Running the pipe by hand over the
    // parsed fields keeps CreateSupportRequestDto as the single source of
    // truth for the contract — without this, the length caps would only be
    // enforced by Postgres, as a 500.
    const dto = (await SUPPORT_BODY_PIPE.transform(fields, {
      type: 'body',
      metatype: CreateSupportRequestDto,
    }).catch((error: unknown) => {
      // The web client validates before submitting, so reaching this means a
      // client bug or a hand-made request. Log the property and rule names
      // only — never the values, which are the user's own words.
      this.logger.warn(
        `Support submission rejected by validation: ${describeValidationFailure(error)}`,
      );
      throw error;
    })) as CreateSupportRequestDto;

    const { request, attachment } = await this.support.create(req.user.id, {
      dto,
      userAgent: req.headers['user-agent'] ?? null,
      screenshot,
    });

    return { id: request.id, attachment };
  }
}

/**
 * Holds a multipart body to the same standard the global pipe (main.ts)
 * applies to a JSON one — including `forbidNonWhitelisted`, which rejects an
 * unexpected extra field (a client-supplied `userId`, say) rather than
 * ignoring it.
 *
 * `enableImplicitConversion` is deliberately NOT enabled here, unlike the
 * global pipe: every multipart value is already a string and every property of
 * CreateSupportRequestDto is a string or enum, so it would only widen coercion
 * behaviour for no gain.
 */
/**
 * Renders the rejection for the log: `title=maxLength,isNotEmpty`. Values are
 * deliberately excluded — the constraint names say what went wrong, and the
 * field contents are the user's report.
 */
function describeValidationFailure(error: unknown): string {
  const response: unknown =
    error instanceof BadRequestException ? error.getResponse() : null;
  if (typeof response !== 'object' || response === null) return 'unknown';
  const { fields } = response as { fields?: unknown };
  return Array.isArray(fields) ? fields.join(',') : 'unknown';
}

const SUPPORT_BODY_PIPE = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  // Give validation failures the same `errorCode` shape as the multipart
  // failures above, so the client has one thing to switch on. Nest's stock
  // shape carries no code, and these are the commonest failures by far.
  exceptionFactory: (errors: ValidationError[]) =>
    new BadRequestException({
      errorCode: SupportError.INVALID_FIELDS,
      // Property names only. The client localises its own messages, so the
      // server's English constraint text would be unusable to it anyway, and
      // echoing the rejected VALUES back would put the user's report into
      // error payloads and logs.
      fields: errors.map((e) => e.property),
    }),
});
