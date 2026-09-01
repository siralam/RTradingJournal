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
   * Whether the client sent a file part at all. Kept separate from whether a
   * screenshot was STORED: "none attached" and "attached but not saved" are
   * different outcomes the response must not merge.
   */
  hadFilePart: boolean;
}

/**
 * Reads the `POST /support/requests` multipart body. Field order is
 * irrelevant — the whole stream is drained.
 *
 * File parts are accepted and discarded: screenshot storage does not exist
 * yet, and a request carrying one must still complete rather than hang on an
 * unread part. The caller is told a file WAS present (`hadFilePart`) so the
 * response can say the screenshot was not saved instead of implying none was
 * offered.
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
  let hadFilePart = false;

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
        hadFilePart = true;
        // Drain so the request can complete. The fileSize limit above still
        // applies — an oversized file is rejected, though only once the whole
        // body has been read (see the note above).
        part.file.resume();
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

  return { fields, hadFilePart };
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
