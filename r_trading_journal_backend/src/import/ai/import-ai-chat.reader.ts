import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { ImportPositionMatching } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
// Importing the plugin's types augments FastifyRequest with parts()/isMultipart().
import '@fastify/multipart';
import { detectFileKind, type ImportFileKind } from './file-to-text';
import {
  AI_IMPORT_MAX_COMBINED_BYTES,
  AI_IMPORT_MAX_FILES,
  AI_IMPORT_MAX_INSTRUCTION_CHARS,
  AiImportChatError,
} from './import-ai.constants';

/** One uploaded file, buffered and tagged with its detected kind. */
export interface AiUploadedFile {
  filename: string;
  kind: ImportFileKind;
  buffer: Buffer;
}

/** The fully-parsed, validated AI extraction upload (the first message of a
 * session). History is NOT taken from the client — the server owns it (stored
 * conversation); a follow-up turn goes through the JSON messages endpoint. The
 * timezone (raw IANA, normalised by the service) + position-matching drive the
 * eventual commit, exactly like the CSV upload step. */
export interface AiChatUploadInput {
  files: AiUploadedFile[];
  message: string;
  timezone: string;
  positionMatching: ImportPositionMatching;
}

/** The JSON shape carried in the multipart `payload` text field. */
interface ChatPayload {
  message: unknown;
  timezone: unknown;
  positionMatching: unknown;
}

/**
 * Reads the AI file-chat multipart upload: one or more `files` parts (csv/xlsx)
 * plus a `payload` text field (JSON `{ message, history }`). We override the
 * global single-file multipart limits per-request so multiple files are allowed;
 * the transport `fileSize` limit rejects an oversized single file before it is
 * buffered, and we additionally sum the buffered bytes to enforce the COMBINED
 * cap. Field order is irrelevant — the whole stream is drained.
 *
 * Throws framework exceptions (400 / 413) the controller surfaces directly; the
 * `errorCode` is a machine string the frontend localizes.
 */
export async function readAiChatUpload(
  req: FastifyRequest,
): Promise<AiChatUploadInput> {
  if (!req.isMultipart()) {
    throw new BadRequestException({
      errorCode: AiImportChatError.EXPECTED_MULTIPART,
    });
  }

  const files: AiUploadedFile[] = [];
  let combinedBytes = 0;
  let payloadRaw: string | undefined;

  try {
    // Override the app-wide `files: 1` limit for this route. We read one extra
    // file over the cap so an over-the-cap upload is observed (then rejected)
    // rather than silently truncated by busboy.
    for await (const part of req.parts({
      limits: {
        fileSize: AI_IMPORT_MAX_COMBINED_BYTES,
        files: AI_IMPORT_MAX_FILES + 1,
        fields: 10,
        fieldSize: 2 * 1024 * 1024,
      },
    })) {
      if (part.type === 'file') {
        const kind = detectFileKind(part.filename);
        if (kind === null) {
          // Drain the rejected file so the request can complete, then fail.
          part.file.resume();
          throw new BadRequestException({
            errorCode: AiImportChatError.UNSUPPORTED_FILE_TYPE,
            detail: part.filename,
          });
        }
        // toBuffer() rejects with FST_REQ_FILE_TOO_LARGE past the fileSize limit.
        const buffer = await part.toBuffer();
        combinedBytes += buffer.length;
        if (combinedBytes > AI_IMPORT_MAX_COMBINED_BYTES) {
          throw new PayloadTooLargeException({
            errorCode: AiImportChatError.UPLOAD_TOO_LARGE,
          });
        }
        files.push({ filename: part.filename, kind, buffer });
      } else if (
        part.fieldname === 'payload' &&
        typeof part.value === 'string'
      ) {
        payloadRaw = part.value;
      }
    }
  } catch (error) {
    if (isFileTooLargeError(error)) {
      throw new PayloadTooLargeException({
        errorCode: AiImportChatError.UPLOAD_TOO_LARGE,
      });
    }
    throw error;
  }

  if (files.length === 0) {
    throw new BadRequestException({
      errorCode: AiImportChatError.MISSING_FILES,
    });
  }
  if (files.length > AI_IMPORT_MAX_FILES) {
    throw new BadRequestException({
      errorCode: AiImportChatError.TOO_MANY_FILES,
    });
  }

  return parsePayload(payloadRaw, files);
}

/** Validate + narrow the `payload` JSON: the first instruction + the timezone +
 * position-matching (the server owns the conversation history). Throws 400 with a
 * machine code. */
function parsePayload(
  raw: string | undefined,
  files: AiUploadedFile[],
): AiChatUploadInput {
  if (raw === undefined) {
    throw new BadRequestException({
      errorCode: AiImportChatError.INVALID_PAYLOAD,
      detail: 'payload',
    });
  }

  let parsed: ChatPayload;
  try {
    parsed = JSON.parse(raw) as ChatPayload;
  } catch {
    throw new BadRequestException({
      errorCode: AiImportChatError.INVALID_PAYLOAD,
      detail: 'payload is not valid JSON',
    });
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new BadRequestException({
      errorCode: AiImportChatError.INVALID_PAYLOAD,
    });
  }

  const message =
    typeof parsed.message === 'string' ? parsed.message.trim() : '';
  if (
    message.length === 0 ||
    message.length > AI_IMPORT_MAX_INSTRUCTION_CHARS
  ) {
    throw new BadRequestException({
      errorCode: AiImportChatError.MISSING_INSTRUCTION,
    });
  }

  // Timezone is normalised/validated by the service (INVALID_TIMEZONE); here we
  // only require a non-empty string so a missing field is a clear payload error.
  const timezone =
    typeof parsed.timezone === 'string' ? parsed.timezone.trim() : '';
  if (timezone.length === 0) {
    throw new BadRequestException({
      errorCode: AiImportChatError.INVALID_PAYLOAD,
      detail: 'timezone',
    });
  }

  if (
    parsed.positionMatching !== ImportPositionMatching.MERGE &&
    parsed.positionMatching !== ImportPositionMatching.CREATE_NEW
  ) {
    throw new BadRequestException({
      errorCode: AiImportChatError.INVALID_PAYLOAD,
      detail: 'positionMatching',
    });
  }

  return {
    files,
    message,
    timezone,
    positionMatching: parsed.positionMatching,
  };
}

function isFileTooLargeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE'
  );
}
