import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { SupportRequest, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SupportUploadsStorageService } from '../storage/support-uploads-storage.service';
import {
  AdminSupportRequestDetailDto,
  AdminSupportRequestListItemDto,
  AdminSupportRequestsQueryDto,
  PaginatedAdminSupportRequestsDto,
} from './dto/admin-support-requests.dto';

type SupportRequestWithUser = SupportRequest & { user: Pick<User, 'email'> };

export interface SupportAttachment {
  body: Buffer;
  /** The stored, sniffed type — forced onto the response. */
  contentType: string;
  /** Download name, derived from the stored type. Never the uploader's. */
  filename: string;
}

/**
 * Admin triage for Help & Feedback submissions (DECISIONS.md ADR-73).
 *
 * Read-only by design: there is no status to set and no reply to send from
 * here, because the user has no view in which either would appear. Replies go
 * out of band by email.
 */
@Injectable()
export class AdminSupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SupportUploadsStorageService,
  ) {}

  async listRequests(
    query: AdminSupportRequestsQueryDto,
  ): Promise<PaginatedAdminSupportRequestsDto> {
    const where: Prisma.SupportRequestWhereInput = {
      deletedAt: null,
      ...(query.type ? { type: query.type } : {}),
      ...(query.category ? { category: query.category } : {}),
    };

    const [totalItems, requests] = await Promise.all([
      this.prisma.supportRequest.count({ where }),
      this.prisma.supportRequest.findMany({
        where,
        // Newest first: triage works from the top of the pile, and this is
        // the order the createdAt index is built for. `id` breaks ties so two
        // rows sharing a timestamp cannot reorder between page requests —
        // which would show one row twice and skip another.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { user: { select: { email: true } } },
      }),
    ]);

    return {
      data: requests.map((request) => toListItem(request)),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        // Floored at 1, matching every sibling admin list: an empty result is
        // "page 1 of 1", not "page 1 of 0".
        totalPages: Math.max(1, Math.ceil(totalItems / query.pageSize)),
      },
    };
  }

  async getRequest(id: string): Promise<AdminSupportRequestDetailDto> {
    const request = await this.findOrThrow(id);
    return {
      ...toListItem(request),
      content: request.content,
      appVersion: request.appVersion,
      userAgent: request.userAgent,
      attachmentMimeType: request.attachmentMimeType,
      attachmentBytes: request.attachmentBytes,
    };
  }

  /**
   * Reads the screenshot back for the admin console.
   *
   * The bytes are proxied rather than presigned (ADR-74): the console's CSP
   * allows `img-src 'self' data: blob:` and cannot name the bucket's origin,
   * because that origin is runtime configuration while the policy is baked
   * into the nginx image at build time. Proxying also leaves no
   * bearer-capability URL to leak.
   *
   * 404s when there is nothing to read — no attachment, an upload that
   * failed, or storage unconfigured — rather than surfacing a storage error
   * as a 500. The caller already knows from `attachment` whether to ask.
   */
  async getAttachment(id: string): Promise<SupportAttachment> {
    const request = await this.findOrThrow(id);

    if (
      request.attachmentKey === null ||
      request.attachmentMimeType === null ||
      !this.storage.isConfigured
    ) {
      throw new NotFoundException('No readable attachment for this request');
    }

    const body = await this.storage.getObject(request.attachmentKey);
    if (body === null) {
      // The row says STORED but the object is gone. Not an anomaly: a bucket
      // lifecycle rule (DEPLOY.md §7d) or the planned retention cron can
      // outlive the row, so this is the documented 404 rather than a 500.
      throw new NotFoundException('Attachment is no longer stored');
    }

    return {
      body,
      // The STORED type, sniffed at upload. Never anything the uploader sent.
      contentType: request.attachmentMimeType,
      filename: `screenshot-${request.id}${extensionFor(request.attachmentMimeType)}`,
    };
  }

  private async findOrThrow(id: string): Promise<SupportRequestWithUser> {
    const request = await this.prisma.supportRequest.findFirst({
      where: { id, deletedAt: null },
      include: { user: { select: { email: true } } },
    });
    if (!request) {
      throw new NotFoundException(`Support request ${id} not found`);
    }
    return request;
  }
}

function toListItem(
  request: SupportRequestWithUser,
): AdminSupportRequestListItemDto {
  return {
    id: request.id,
    type: request.type,
    category: request.category,
    title: request.title,
    userEmail: request.user.email,
    attachment: request.attachment,
    createdAt: request.createdAt.toISOString(),
  };
}

/**
 * Extension for the DOWNLOAD name only. Derived from the stored, sniffed mime
 * type — never from anything the uploader sent.
 */
function extensionFor(mimeType: string): string {
  switch (mimeType) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    default:
      return '';
  }
}
