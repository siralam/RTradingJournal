import { ApiProperty } from '@nestjs/swagger';
import { SupportAttachmentOutcome } from '@prisma/client';

/**
 * The response's `attachment` field IS the Prisma enum, so the wire contract
 * and the stored column cannot drift apart. Import it from `@prisma/client`;
 * there is deliberately no local alias here to go stale.
 *
 * Three states, deliberately not collapsed into a boolean: "none was sent" and
 * "one was sent and could not be stored" call for completely different copy in
 * the UI, and merging them would make the second unreportable — the
 * "emptiness is not absence" rule (`.agent/rules/frontend_conventions.md`)
 * applied to an enum rather than a number.
 *
 *   NONE   - no screenshot was attached.
 *   STORED - attached and stored.
 *   FAILED - attached but NOT stored (object storage unconfigured or
 *            unreachable). The request itself IS saved: the text is the
 *            valuable part, and making someone retype 4000 characters because
 *            a bucket blipped is the worse failure. The client shows a
 *            partial-success notice rather than an error.
 */
/** Response of `POST /support/requests`. */
export class SupportRequestCreatedDto {
  @ApiProperty({ description: 'Id of the stored support request.' })
  id: string;

  @ApiProperty({
    enum: SupportAttachmentOutcome,
    description:
      'What happened to the attached screenshot. NONE = none was sent; ' +
      'FAILED = one was sent but could not be stored (the request is still ' +
      'saved).',
  })
  attachment: SupportAttachmentOutcome;
}
