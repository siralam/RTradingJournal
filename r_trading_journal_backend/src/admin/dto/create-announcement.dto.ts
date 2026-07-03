import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  NOTIFICATION_BODY_MAX,
  NOTIFICATION_TITLE_MAX,
  NOTIFICATION_URL_MAX,
  NOTIFICATION_URL_PATTERN,
} from '../../notifications/dto/create-notification.dto';

export const ANNOUNCEMENT_AUDIENCES = ['all', 'user'] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

/**
 * One language variant of an announcement. Field constraints ARE the
 * Notification create contract (shared NOTIFICATION_* constants — never
 * re-hardcode them here).
 */
export class AnnouncementContentDto {
  @ApiProperty({
    description: 'Optional headline shown above the body.',
    example: 'Scheduled maintenance',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NOTIFICATION_TITLE_MAX)
  title?: string;

  @ApiProperty({
    description: 'Notification text.',
    example: 'The service will be briefly unavailable on Sunday 02:00 UTC.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(NOTIFICATION_BODY_MAX)
  body: string;
}

/**
 * Body of `POST /admin/announcements`. Notification content is raw strings
 * rendered in the recipient's language at creation time (ADR-40), so the
 * composer supplies BOTH variants: `en` required, `zhTW` optional (a zh-TW
 * recipient falls back to `en` when it is omitted).
 */
export class CreateAnnouncementDto {
  @ApiProperty({
    enum: ANNOUNCEMENT_AUDIENCES,
    description: '"all" = every user; "user" = the single user in `userId`.',
  })
  @IsIn(ANNOUNCEMENT_AUDIENCES)
  audience: AnnouncementAudience;

  @ApiProperty({
    description: 'Target user id — required when audience is "user".',
    required: false,
  })
  @ValidateIf((o: CreateAnnouncementDto) => o.audience === 'user')
  @IsString()
  @IsNotEmpty()
  userId?: string;

  @ApiProperty({ type: AnnouncementContentDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => AnnouncementContentDto)
  en: AnnouncementContentDto;

  @ApiProperty({ type: AnnouncementContentDto, required: false })
  @IsOptional()
  @ValidateNested()
  @Type(() => AnnouncementContentDto)
  zhTW?: AnnouncementContentDto;

  @ApiProperty({
    description:
      'Optional click-through target, shared by both language variants: ' +
      'app-internal route path or absolute http(s) URL.',
    example: '/settings',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NOTIFICATION_URL_MAX)
  @Matches(NOTIFICATION_URL_PATTERN, {
    message:
      'url must be an app-internal route path (starting with "/") or an absolute http(s) URL',
  })
  url?: string;
}

export class AnnouncementResultDto {
  @ApiProperty({
    description: 'How many users received the announcement.',
    example: 42,
  })
  recipientCount: number;
}
