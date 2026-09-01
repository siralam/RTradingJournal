import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  SupportAttachmentOutcome,
  SupportRequestCategory,
  SupportRequestType,
} from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { PaginationMetadata } from '../../common/dto/pagination.dto';
import { MAX_ADMIN_SUPPORT_REQUEST_PAGE_SIZE } from '../../common/pagination.constants';

/** Query-string contract for `GET /admin/support-requests`. */
export class AdminSupportRequestsQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_ADMIN_SUPPORT_REQUEST_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ADMIN_SUPPORT_REQUEST_PAGE_SIZE)
  pageSize: number = 50;

  @ApiPropertyOptional({ enum: SupportRequestType })
  @IsOptional()
  @IsEnum(SupportRequestType)
  type?: SupportRequestType;

  @ApiPropertyOptional({ enum: SupportRequestCategory })
  @IsOptional()
  @IsEnum(SupportRequestCategory)
  category?: SupportRequestCategory;
}

/**
 * One row of the triage list. Deliberately WITHOUT `content`: the list is a
 * scanning view, and a 4000-character body per row would dominate the payload
 * for no benefit. The detail endpoint carries it.
 */
export class AdminSupportRequestListItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: SupportRequestType })
  type: SupportRequestType;

  @ApiProperty({ enum: SupportRequestCategory })
  category: SupportRequestCategory;

  @ApiProperty()
  title: string;

  @ApiProperty({
    description: 'Email of the user who submitted it.',
    example: 'friend@example.com',
  })
  userEmail: string;

  @ApiProperty({
    enum: SupportAttachmentOutcome,
    description:
      'Whether a screenshot is attached and readable. STORED means the bytes ' +
      'can be fetched from the /attachment route; FAILED means the user ' +
      'attached one that could not be saved — worth knowing, because their ' +
      'message may still refer to it.',
  })
  attachment: SupportAttachmentOutcome;

  @ApiProperty({ example: '2026-09-01T12:00:00.000Z' })
  createdAt: string;
}

export class PaginatedAdminSupportRequestsDto {
  @ApiProperty({ type: [AdminSupportRequestListItemDto] })
  data: AdminSupportRequestListItemDto[];

  @ApiProperty({ type: PaginationMetadata })
  pagination: PaginationMetadata;
}

/** The full submission, as shown in the triage detail view. */
export class AdminSupportRequestDetailDto extends AdminSupportRequestListItemDto {
  @ApiProperty({ description: "The user's message, in full." })
  content: string;

  @ApiProperty({
    description:
      'Client build identity at submit time, or null. Client-supplied: ' +
      'display only, never parsed.',
    nullable: true,
  })
  appVersion: string | null;

  @ApiProperty({
    description:
      'User-Agent at submit time, or null. Client-supplied: display only.',
    nullable: true,
  })
  userAgent: string | null;

  @ApiProperty({
    description: 'Stored screenshot type, or null when there is no screenshot.',
    nullable: true,
  })
  attachmentMimeType: string | null;

  @ApiProperty({
    description: 'Stored screenshot size in bytes, or null when there is none.',
    nullable: true,
  })
  attachmentBytes: number | null;
}
