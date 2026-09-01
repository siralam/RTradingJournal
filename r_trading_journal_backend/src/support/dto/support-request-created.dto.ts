import { ApiProperty } from '@nestjs/swagger';

/**
 * What happened to the screenshot, if any.
 *
 * Three states, deliberately not collapsed into a boolean: "none was sent"
 * and "one was sent and could not be stored" call for completely different
 * copy in the UI, and merging them would make the second unreportable — the
 * "emptiness is not absence" rule (`.agent/rules/frontend_conventions.md`)
 * applied to an enum rather than a number.
 */
export const SupportAttachmentOutcome = {
  /** No screenshot was attached. */
  NONE: 'NONE',
  /** A screenshot was attached and stored. */
  STORED: 'STORED',
  /**
   * A screenshot was attached but could not be stored. The request itself IS
   * saved — the text is the valuable part, and making someone retype 4000
   * characters because a bucket blipped is the worse failure — so the client
   * shows a partial-success notice rather than an error.
   */
  FAILED: 'FAILED',
} as const;

export type SupportAttachmentOutcome =
  (typeof SupportAttachmentOutcome)[keyof typeof SupportAttachmentOutcome];

/** Response of `POST /support/requests`. */
export class SupportRequestCreatedDto {
  @ApiProperty({ description: 'Id of the stored support request.' })
  id: string;

  @ApiProperty({
    enum: Object.values(SupportAttachmentOutcome),
    description:
      'What happened to the attached screenshot. NONE = none was sent.',
  })
  attachment: SupportAttachmentOutcome;
}
