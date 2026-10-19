import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { ImportPositionMatching } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
// Importing the plugin's types augments FastifyRequest with parts()/isMultipart().
import '@fastify/multipart';
import { MAX_UPLOAD_BYTES } from './import.constants';

export interface CsvUploadInput {
  csvText: string;
  timezone: string;
  positionMatching: ImportPositionMatching;
}

/**
 * Reads the data-import multipart upload: one `file` part (the CSV) plus
 * `timezone` and `positionMatching` text fields. Field order is irrelevant —
 * we drain the whole stream. The transport-level fileSize limit
 * (`@fastify/multipart`, registered in main.ts) rejects an oversized file
 * before it is buffered; we re-check the buffered byte length as belt-and-braces.
 * Throws framework exceptions the controller surfaces directly.
 */
export async function readCsvUpload(
  req: FastifyRequest,
): Promise<CsvUploadInput> {
  if (!req.isMultipart()) {
    throw new BadRequestException({ errorCode: 'EXPECTED_MULTIPART' });
  }

  let csvText: string | undefined;
  const fields: Record<string, string> = {};

  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        if (part.fieldname === 'file' && csvText === undefined) {
          // toBuffer() rejects with FST_REQ_FILE_TOO_LARGE past the fileSize limit.
          const buffer = await part.toBuffer();
          csvText = buffer.toString('utf8');
        } else {
          // Drain any unexpected / extra file so the request can complete.
          part.file.resume();
        }
      } else if (typeof part.value === 'string') {
        fields[part.fieldname] = part.value;
      }
    }
  } catch (error) {
    if (isFileTooLargeError(error)) {
      throw new PayloadTooLargeException({ errorCode: 'UPLOAD_TOO_LARGE' });
    }
    throw error;
  }

  if (csvText === undefined) {
    throw new BadRequestException({
      errorCode: 'MISSING_FILE',
      detail: 'file',
    });
  }
  if (Buffer.byteLength(csvText, 'utf8') > MAX_UPLOAD_BYTES) {
    throw new PayloadTooLargeException({ errorCode: 'UPLOAD_TOO_LARGE' });
  }

  const timezone = fields.timezone;
  if (!timezone) {
    throw new BadRequestException({
      errorCode: 'MISSING_TIMEZONE',
      detail: 'timezone',
    });
  }

  const positionMatching = fields.positionMatching;
  if (
    positionMatching !== ImportPositionMatching.MERGE &&
    positionMatching !== ImportPositionMatching.CREATE_NEW
  ) {
    throw new BadRequestException({
      errorCode: 'INVALID_POSITION_MATCHING',
      detail: 'positionMatching',
    });
  }

  return { csvText, timezone, positionMatching };
}

function isFileTooLargeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE'
  );
}
