import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { readCsvUpload } from './import-upload.reader';

type Part =
  | {
      type: 'file';
      fieldname: string;
      toBuffer: () => Promise<Buffer>;
      file: { resume: () => void };
    }
  | { type: 'field'; fieldname: string; value: unknown };

function fileTooLargeError(): Error {
  return Object.assign(new Error('request file too large'), {
    code: 'FST_REQ_FILE_TOO_LARGE',
  });
}

function makeReq(parts: Part[], isMultipart = true): FastifyRequest {
  return {
    isMultipart: () => isMultipart,
    // `for await` consumes a sync generator fine; no async needed here.
    parts: () =>
      (function* () {
        for (const p of parts) yield p;
      })(),
  } as unknown as FastifyRequest;
}

function filePart(content: string, fieldname = 'file'): Part {
  return {
    type: 'file',
    fieldname,
    toBuffer: () => Promise.resolve(Buffer.from(content, 'utf8')),
    file: { resume: jest.fn() },
  };
}

describe('readCsvUpload', () => {
  it('reads the file + timezone + positionMatching regardless of field order', async () => {
    const req = makeReq([
      { type: 'field', fieldname: 'timezone', value: 'Asia/Tokyo' },
      filePart('date,symbol,quantity,price\n2024-01-15,AAPL,10,150\n'),
      { type: 'field', fieldname: 'positionMatching', value: 'MERGE' },
    ]);
    const out = await readCsvUpload(req);
    expect(out).toEqual({
      csvText: 'date,symbol,quantity,price\n2024-01-15,AAPL,10,150\n',
      timezone: 'Asia/Tokyo',
      positionMatching: 'MERGE',
    });
  });

  it('rejects a non-multipart request', async () => {
    await expect(readCsvUpload(makeReq([], false))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects when the file part is missing', async () => {
    const req = makeReq([
      { type: 'field', fieldname: 'timezone', value: 'UTC' },
      { type: 'field', fieldname: 'positionMatching', value: 'CREATE_NEW' },
    ]);
    await expect(readCsvUpload(req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a missing timezone', async () => {
    const req = makeReq([
      filePart('a,b\n1,2\n'),
      { type: 'field', fieldname: 'positionMatching', value: 'MERGE' },
    ]);
    await expect(readCsvUpload(req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects an invalid positionMatching', async () => {
    const req = makeReq([
      filePart('a,b\n1,2\n'),
      { type: 'field', fieldname: 'timezone', value: 'UTC' },
      { type: 'field', fieldname: 'positionMatching', value: 'NOPE' },
    ]);
    await expect(readCsvUpload(req)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('maps a transport file-too-large error to 413', async () => {
    const req = makeReq([
      {
        type: 'file',
        fieldname: 'file',
        toBuffer: () => Promise.reject(fileTooLargeError()),
        file: { resume: jest.fn() },
      },
      { type: 'field', fieldname: 'timezone', value: 'UTC' },
      { type: 'field', fieldname: 'positionMatching', value: 'MERGE' },
    ]);
    await expect(readCsvUpload(req)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
  });
});
