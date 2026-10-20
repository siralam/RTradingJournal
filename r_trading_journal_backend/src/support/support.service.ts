import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SupportAttachmentOutcome, type SupportRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SupportUploadsStorageService } from '../storage/support-uploads-storage.service';
import { CreateSupportRequestDto } from './dto';
import { sniffImage } from './image-sniff';
import { SUPPORT_USER_AGENT_MAX, SupportError } from './support.constants';

export interface CreateSupportRequestInput {
  dto: CreateSupportRequestDto;
  /** Raw User-Agent header, or null when the client sent none. */
  userAgent: string | null;
  /** Screenshot bytes, or null when none was attached. */
  screenshot: Buffer | null;
}

export interface CreatedSupportRequest {
  request: SupportRequest;
  attachment: SupportAttachmentOutcome;
}

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SupportUploadsStorageService,
  ) {}

  /**
   * Stores one Help & Feedback submission.
   *
   * Write-once: the user gets no history and no status, so nothing ever
   * updates the row. A storage failure does NOT fail the submission (the text is
   * saved with `attachment: FAILED`), but an unsupported file type does: that is a
   * client bug or an attack, and the check runs even when storage is not
   * configured. Not configured is a supported state (boot warning, uploads
   * refused, `attachmentsEnabled: false` on `/user/settings`). The object key is
   * server-generated and never uses the request id, so the write path stays one
   * DB insert (sniff, upload, create) and a failed UPDATE cannot orphan an
   * object. A failure propagates to the caller — a user must never be
   * told their report was received when it was not.
   */
  async create(
    userId: string,
    { dto, userAgent, screenshot }: CreateSupportRequestInput,
  ): Promise<CreatedSupportRequest> {
    const stored = await this.storeScreenshot(screenshot);

    const request = await this.prisma.supportRequest.create({
      data: {
        userId,
        type: dto.type,
        category: dto.category,
        title: dto.title,
        content: dto.content,
        appVersion: dto.appVersion ?? null,
        userAgent: sanitizeUserAgent(userAgent),
        attachment: stored.outcome,
        attachmentKey: stored.object?.key ?? null,
        attachmentMimeType: stored.object?.mimeType ?? null,
        attachmentBytes: stored.object?.bytes ?? null,
      },
    });

    return { request, attachment: stored.outcome };
  }

  /**
   * Uploads the screenshot, if there is one, BEFORE the row is written.
   *
   * Deliberately not row-first-then-update: the object key is derived from a
   * fresh UUID rather than the request id, which means the whole thing is one
   * database write. A row-then-upload-then-update flow would leave a stored,
   * billed object referenced by nothing whenever that final UPDATE failed —
   * unfindable without listing the bucket.
   *
   * A failed upload does NOT fail the submission: the user's words are the
   * valuable part, and making someone retype 4000 characters because a bucket
   * blipped is the worse failure. The outcome is both returned to the user AND
   * stored on the row — a submitter told "we kept your report but not your
   * screenshot" will still write "see the attached image", so whoever triages
   * it has to be able to tell that from a request that never had one.
   */
  private async storeScreenshot(screenshot: Buffer | null): Promise<{
    outcome: SupportAttachmentOutcome;
    object: { key: string; mimeType: string; bytes: number } | null;
  }> {
    if (screenshot === null) {
      return { outcome: SupportAttachmentOutcome.NONE, object: null };
    }

    // Judged by magic bytes: the file name and the declared Content-Type are
    // both attacker-controlled. Unlike a storage failure this IS worth
    // rejecting the request over — it is a client bug or an attack, not bad
    // luck, and the web client checks the type before submitting.
    const sniffed = sniffImage(screenshot);
    if (sniffed === null) {
      throw new BadRequestException({
        errorCode: SupportError.UNSUPPORTED_IMAGE_TYPE,
      });
    }

    if (!this.storage.isConfigured) {
      return { outcome: SupportAttachmentOutcome.FAILED, object: null };
    }

    // Server-generated key. The client's file name never appears in it (or
    // anywhere else): it is untrusted, and a path separator or a traversal
    // sequence inside it would decide where the object lands.
    const key = `support/${objectKeyPrefix()}/${randomUUID()}.${sniffed.extension}`;
    try {
      await this.storage.putObject({
        key,
        body: screenshot,
        contentType: sniffed.mimeType,
        downloadFilename: `screenshot.${sniffed.extension}`,
      });
    } catch (error) {
      // Log the SDK's diagnostic fields, not just the message: this is the
      // path DEPLOY.md §7d asks the operator to verify by hand, and telling a
      // wrong secret from an unreachable bucket without a requestId or status
      // code means reproducing the failure instead of reading the log.
      this.logger.error(
        'Screenshot upload failed; storing the request without it',
        error instanceof Error ? error.stack : String(error),
      );
      return { outcome: SupportAttachmentOutcome.FAILED, object: null };
    }

    return {
      outcome: SupportAttachmentOutcome.STORED,
      object: {
        key,
        mimeType: sniffed.mimeType,
        bytes: screenshot.byteLength,
      },
    };
  }
}

/** `YYYYMM`, so the bucket stays browsable by month rather than one flat list. */
function objectKeyPrefix(): string {
  const now = new Date();
  const month = `${now.getUTCMonth() + 1}`.padStart(2, '0');
  return `${now.getUTCFullYear()}${month}`;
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
