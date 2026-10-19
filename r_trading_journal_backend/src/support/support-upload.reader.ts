import {
  BadRequestException,
  HttpException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
// Importing the plugin's types augments FastifyRequest with parts()/isMultipart().
import '@fastify/multipart';
import {
  SUPPORT_MAX_ATTACHMENT_BYTES,
  SUPPORT_MAX_FIELD_BYTES,
  SUPPORT_MAX_FIELDS,
  SUPPORT_MAX_REQUEST_BYTES,
  SupportError,
} from './support.constants';

export interface SupportUploadInput {
  /** Raw text fields, validated afterwards against CreateSupportRequestDto. */
  fields: Record<string, string>;
  /**
   * The screenshot's bytes, or null when the client attached none. Null means
   * "none was sent" and nothing else — a file that could not be READ throws
   * rather than arriving here as null.
   */
  screenshot: Buffer | null;
}

/**
 * Reads the `POST /support/requests` multipart body. Field order is
 * irrelevant — the whole stream is drained.
 *
 * The `screenshot` part is buffered; any other file part is drained so the
 * request can complete rather than hang on an unread part. There is no
 * duplicate-screenshot handling here because there cannot be one: `files: 1`
 * makes the transport reject a second file part outright (FST_FILES_LIMIT →
 * TOO_MANY_PARTS), before this loop sees it.
 *
 * Limits are passed PER REQUEST rather than inherited from the global
 * registration in main.ts, whose 10 MiB `fileSize` is the CSV import's budget.
 * Note what `fileSize` does and does not do: it stops an oversized file being
 * BUFFERED, but @fastify/multipart records the violation and only surfaces it
 * once busboy reaches the end of the stream, so the body is still read off the
 * socket in full. The Content-Length pre-check below is what keeps an honest
 * client's oversized request from being read at all.
 *
 * Every @fastify/multipart error is mapped to a typed HTTP response here.
 * They are `@fastify/error` objects, not HttpExceptions, so anything left
 * unmapped reaches the client as a 500 — including client-triggerable ones
 * like an illegal field name (FST_PROTO_VIOLATION).
 */
export async function readSupportUpload(
  req: FastifyRequest,
): Promise<SupportUploadInput> {
  if (!req.isMultipart()) {
    throw new BadRequestException({
      errorCode: SupportError.EXPECTED_MULTIPART,
    });
  }

  // Reject on the DECLARED size before a byte of body is parsed. A client can
  // lie or omit the header, so this is an optimisation for the honest case,
  // not a security boundary — the per-part limits below are.
  const declaredLength = Number(req.headers['content-length']);
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > SUPPORT_MAX_REQUEST_BYTES
  ) {
    throw new PayloadTooLargeException({
      errorCode: SupportError.UPLOAD_TOO_LARGE,
    });
  }

  const fields: Record<string, string> = {};
  let screenshot: Buffer | null = null;

  try {
    const parts = req.parts({
      limits: {
        fileSize: SUPPORT_MAX_ATTACHMENT_BYTES,
        files: 1,
        fields: SUPPORT_MAX_FIELDS,
        fieldSize: SUPPORT_MAX_FIELD_BYTES,
      },
    });

    for await (const part of parts) {
      if (part.type === 'file') {
        if (part.fieldname === 'screenshot') {
          // toBuffer() rejects with FST_REQ_FILE_TOO_LARGE once the part
          // exceeds `fileSize`, so an oversized upload never lands in memory
          // whole — unlike draining it, which reads to the end regardless.
          // This relies on the plugin's `throwFileSizeLimit` default (true);
          // with it off, an oversized part would arrive silently TRUNCATED.
          const buffer = await part.toBuffer();
          // An EMPTY part is "no attachment", not "an unsupported image". A
          // browser submitting `new FormData(form)` includes an untouched
          // <input type="file"> as a zero-byte part, so this is the DEFAULT
          // shape of "the user did not pick a file". Passing it on would sniff
          // as an unsupported type and reject the whole submission, destroying
          // up to 4000 characters of typed text over a control the user never
          // touched.
          screenshot = buffer.byteLength > 0 ? buffer : null;
        } else {
          // Drain an unexpected file so the request can complete. Note it has
          // already spent the single-file budget, so the real screenshot
          // after it would be refused by the transport.
          part.file.resume();
        }
      } else if (typeof part.value === 'string') {
        fields[part.fieldname] = part.value;
      } else {
        // A part sent with `Content-Type: application/json` is parsed by the
        // plugin into an object. Dropping it would make the field look
        // MISSING to the validator, which is a wrong diagnosis for what is
        // really a malformed part.
        throw new BadRequestException({
          errorCode: SupportError.MALFORMED_MULTIPART,
        });
      }
    }
  } catch (error) {
    throw translateMultipartError(error);
  }

  return { fields, screenshot };
}

/**
 * Maps @fastify/multipart's errors onto HTTP responses.
 *
 * The plugin's full error set is declared in its index.js: PARTS_LIMIT,
 * FILES_LIMIT, FIELDS_LIMIT, REQ_FILE_TOO_LARGE, PROTO_VIOLATION,
 * INVALID_MULTIPART_CONTENT_TYPE, INVALID_JSON_FIELD_ERROR,
 * FILE_BUFFER_NOT_FOUND, NO_FORM_DATA. There is deliberately NO
 * field-too-large error: `fieldSize` truncates silently instead, which is why
 * an over-long field surfaces as an ordinary @MaxLength rejection.
 *
 * Unrecognised errors are classified by the status the library itself
 * declares, NOT by their `FST_` prefix. The prefix only says "made by
 * @fastify/error" — it is shared by Fastify core and every other plugin, and
 * two of multipart's own codes (FILE_BUFFER_NOT_FOUND, NO_FORM_DATA) are
 * declared 500. Flattening those to a 400 would report an internal defect as
 * the caller's fault and hide it from 5xx monitoring, so anything not in the
 * 4xx range is rethrown untouched and stays loud.
 */
function translateMultipartError(error: unknown): unknown {
  switch (multipartErrorCode(error)) {
    case 'FST_REQ_FILE_TOO_LARGE':
      return new PayloadTooLargeException({
        errorCode: SupportError.UPLOAD_TOO_LARGE,
      });
    // The library declares all three of these 413, and so do we — the client
    // sent more than the endpoint accepts.
    case 'FST_FIELDS_LIMIT':
    case 'FST_PARTS_LIMIT':
    case 'FST_FILES_LIMIT':
      return new PayloadTooLargeException({
        errorCode: SupportError.TOO_MANY_PARTS,
      });
    default:
      return isClientFault(error)
        ? new BadRequestException({
            errorCode: SupportError.MALFORMED_MULTIPART,
          })
        : error;
  }
}

/**
 * True when the error carries a 4xx status of its own — i.e. the library is
 * saying the REQUEST was wrong, not that we were.
 */
function isClientFault(error: unknown): boolean {
  // An HttpException is ours, already carrying its own errorCode — relabelling
  // it as a malformed body would destroy that. (Today only the non-string
  // field branch above can produce one inside the loop.)
  if (error instanceof HttpException) return false;
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) {
    return false;
  }
  const { statusCode } = error as { statusCode?: unknown };
  return (
    typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
  );
}

function multipartErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return null;
  }
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : null;
}
