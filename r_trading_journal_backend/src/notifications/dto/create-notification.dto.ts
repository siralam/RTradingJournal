import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  Matches,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

// The documented `url` contract (schema comment, API_CONTRACTS.md, ADR-40):
// an app-internal route path — "/" but NOT protocol-relative "//" — or an
// absolute http(s) URL. Everything else (javascript:, data:, bare hosts) is
// rejected so the click-through never becomes an unvalidated navigation sink.
export const NOTIFICATION_URL_PATTERN = /^(\/(?!\/)|https?:\/\/)/;

/**
 * Body of the DEV-ONLY `POST /notifications` self-create endpoint (the
 * Developer Tools widget). Production producers do not use this — they call
 * `NotificationsService.createForUser` directly (DECISIONS.md ADR-40).
 */
export class CreateNotificationDto {
  @ApiProperty({
    description: 'Optional headline shown above the body',
    example: 'Import finished',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @ApiProperty({
    description: 'Notification text',
    example: '124 transactions added',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  body: string;

  @ApiProperty({
    description:
      'Optional click-through target: app-internal route path (e.g. "/transactions") or absolute http(s) URL',
    example: '/transactions',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  @Matches(NOTIFICATION_URL_PATTERN, {
    message:
      'url must be an app-internal route path (starting with "/") or an absolute http(s) URL',
  })
  url?: string;
}
