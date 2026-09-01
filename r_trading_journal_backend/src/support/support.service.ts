import { Injectable } from '@nestjs/common';
import type { SupportRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSupportRequestDto } from './dto';
import { SUPPORT_USER_AGENT_MAX } from './support.constants';

export interface CreateSupportRequestInput {
  dto: CreateSupportRequestDto;
  /** Raw User-Agent header, or null when the client sent none. */
  userAgent: string | null;
}

@Injectable()
export class SupportService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stores one Help & Feedback submission (DECISIONS.md ADR-73).
   *
   * Write-once: the user gets no history and no status, so nothing ever
   * updates the row. A failure propagates to the caller — a user must never be
   * told their report was received when it was not.
   */
  create(
    userId: string,
    { dto, userAgent }: CreateSupportRequestInput,
  ): Promise<SupportRequest> {
    return this.prisma.supportRequest.create({
      data: {
        userId,
        type: dto.type,
        category: dto.category,
        title: dto.title,
        content: dto.content,
        appVersion: dto.appVersion ?? null,
        userAgent: sanitizeUserAgent(userAgent),
      },
    });
  }
}

/**
 * The User-Agent header is attacker-controlled and unbounded, while the column
 * is VARCHAR(512) — an over-long value would abort the insert.
 *
 * Unlike the DTO fields, this value never passes through a validator, so it
 * is cleaned here rather than rejected: it is a diagnostic hint that is never
 * parsed, so a clipped or stripped UA still identifies the browser, whereas
 * losing the user's whole report over it would be absurd. Control characters
 * are removed for the same reason `IsStorableText` rejects them on the DTO —
 * relying on Node's header parser to have excluded them would make this
 * correct only by accident. Null stays null (no header sent), never "".
 */
function sanitizeUserAgent(userAgent: string | null): string | null {
  if (userAgent === null) return null;
  const cleaned = userAgent
    .replace(CONTROL_CHARACTERS, '')
    .trim()
    .slice(0, SUPPORT_USER_AGENT_MAX);
  return cleaned === '' ? null : cleaned;
}

// eslint-disable-next-line no-control-regex -- matching control characters is the entire point
const CONTROL_CHARACTERS = new RegExp('[\\u0000-\\u001F\\u007F-\\u009F]', 'g');
