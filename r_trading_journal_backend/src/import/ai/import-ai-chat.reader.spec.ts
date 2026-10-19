import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { readAiChatUpload } from './import-ai-chat.reader';
import {
  AI_IMPORT_MAX_COMBINED_BYTES,
  AI_IMPORT_MAX_FILES,
  AI_IMPORT_MAX_INSTRUCTION_CHARS,
  AiImportChatError,
} from './import-ai.constants';

type Part =
  | {
      type: 'file';
      fieldname: string;
      filename: string;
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
    // The real signature is parts(options); the mock ignores the limits arg.
    parts: () =>
      (function* () {
        for (const p of parts) yield p;
      })(),
  } as unknown as FastifyRequest;
}

function filePart(
  filename: string,
  content: string | Buffer,
  fieldname = 'files',
): Part {
  return {
    type: 'file',
    fieldname,
    filename,
    toBuffer: () =>
      Promise.resolve(
        typeof content === 'string' ? Buffer.from(content, 'utf8') : content,
      ),
    file: { resume: jest.fn() },
  };
}

/** Build the multipart `payload` field. An object payload gets valid
 * timezone/positionMatching defaults injected (so a test that only cares about
 * the message/files stays valid); a string is sent raw (for malformed-JSON
 * cases). Pass `null` for a key to omit it. */
function payloadField(payload: unknown): Part {
  let value: string;
  if (typeof payload === 'string') {
    value = payload;
  } else {
    const merged: Record<string, unknown> = {
      timezone: 'Asia/Tokyo',
      positionMatching: 'MERGE',
      ...(payload as Record<string, unknown>),
    };
    for (const key of Object.keys(merged)) {
      if (merged[key] === null) delete merged[key];
    }
    value = JSON.stringify(merged);
  }
  return { type: 'field', fieldname: 'payload', value };
}

/** Pull the machine `errorCode` off a thrown Nest exception. */
async function errorCodeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (e) {
    const res = (e as { getResponse?: () => unknown }).getResponse?.();
    return (res as { errorCode?: string })?.errorCode ?? '';
  }
  throw new Error('expected the promise to reject');
}

describe('readAiChatUpload', () => {
  it('reads files + the payload message/timezone/matching regardless of field order', async () => {
    const req = makeReq([
      payloadField({ message: 'import my trades' }),
      filePart('trades.csv', 'date,symbol\n2024-01-01,AAPL'),
    ]);
    const out = await readAiChatUpload(req);
    expect(out.message).toBe('import my trades');
    expect(out.timezone).toBe('Asia/Tokyo');
    expect(out.positionMatching).toBe('MERGE');
    expect(out.files).toHaveLength(1);
    expect(out.files[0]).toMatchObject({ filename: 'trades.csv', kind: 'csv' });
    expect(out.files[0].buffer.toString('utf8')).toBe(
      'date,symbol\n2024-01-01,AAPL',
    );
  });

  it('rejects a missing timezone (INVALID_PAYLOAD)', async () => {
    const code = await errorCodeOf(
      readAiChatUpload(
        makeReq([
          filePart('a.csv', 'x'),
          payloadField({ message: 'hi', timezone: null }),
        ]),
      ),
    );
    expect(code).toBe(AiImportChatError.INVALID_PAYLOAD);
  });

  it('rejects a missing/invalid positionMatching (INVALID_PAYLOAD)', async () => {
    const missing = await errorCodeOf(
      readAiChatUpload(
        makeReq([
          filePart('a.csv', 'x'),
          payloadField({ message: 'hi', positionMatching: null }),
        ]),
      ),
    );
    expect(missing).toBe(AiImportChatError.INVALID_PAYLOAD);

    const bad = await errorCodeOf(
      readAiChatUpload(
        makeReq([
          filePart('a.csv', 'x'),
          payloadField({ message: 'hi', positionMatching: 'SOMETHING' }),
        ]),
      ),
    );
    expect(bad).toBe(AiImportChatError.INVALID_PAYLOAD);
  });

  it('accepts multiple files of mixed supported kinds', async () => {
    const req = makeReq([
      filePart('a.csv', 'x'),
      filePart('b.xlsx', Buffer.from('binary-ish')),
      payloadField({ message: 'compare them' }),
    ]);
    const out = await readAiChatUpload(req);
    expect(out.files.map((f) => f.kind)).toEqual(['csv', 'xlsx']);
    expect(out.message).toBe('compare them');
  });

  it('rejects a non-multipart request', async () => {
    await expect(readAiChatUpload(makeReq([], false))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects when no file part is present (MISSING_FILES)', async () => {
    const code = await errorCodeOf(
      readAiChatUpload(makeReq([payloadField({ message: 'hi' })])),
    );
    expect(code).toBe(AiImportChatError.MISSING_FILES);
  });

  it('rejects an unsupported file extension and drains it (UNSUPPORTED_FILE_TYPE)', async () => {
    const bad = filePart('notes.txt', 'hello');
    const resume = (bad as Extract<Part, { type: 'file' }>).file.resume;
    const code = await errorCodeOf(
      readAiChatUpload(makeReq([bad, payloadField({ message: 'hi' })])),
    );
    expect(code).toBe(AiImportChatError.UNSUPPORTED_FILE_TYPE);
    expect(resume).toHaveBeenCalled();
  });

  it('maps a transport file-too-large error to 413 (UPLOAD_TOO_LARGE)', async () => {
    const req = makeReq([
      {
        type: 'file',
        fieldname: 'files',
        filename: 'big.csv',
        toBuffer: () => Promise.reject(fileTooLargeError()),
        file: { resume: jest.fn() },
      },
      payloadField({ message: 'hi' }),
    ]);
    await expect(readAiChatUpload(req)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
  });

  it('rejects when the SUMMED file bytes exceed the combined cap', async () => {
    const half = Buffer.alloc(Math.ceil(AI_IMPORT_MAX_COMBINED_BYTES * 0.75));
    const req = makeReq([
      filePart('a.csv', half),
      filePart('b.csv', half),
      payloadField({ message: 'hi' }),
    ]);
    await expect(readAiChatUpload(req)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
  });

  it('rejects more files than the cap (TOO_MANY_FILES)', async () => {
    const parts: Part[] = [];
    for (let i = 0; i <= AI_IMPORT_MAX_FILES; i++) {
      parts.push(filePart(`f${i}.csv`, 'x'));
    }
    parts.push(payloadField({ message: 'hi' }));
    const code = await errorCodeOf(readAiChatUpload(makeReq(parts)));
    expect(code).toBe(AiImportChatError.TOO_MANY_FILES);
  });

  it('rejects a missing payload field (INVALID_PAYLOAD)', async () => {
    const code = await errorCodeOf(
      readAiChatUpload(makeReq([filePart('a.csv', 'x')])),
    );
    expect(code).toBe(AiImportChatError.INVALID_PAYLOAD);
  });

  it('rejects payload that is not valid JSON (INVALID_PAYLOAD)', async () => {
    const code = await errorCodeOf(
      readAiChatUpload(
        makeReq([filePart('a.csv', 'x'), payloadField('{not json')]),
      ),
    );
    expect(code).toBe(AiImportChatError.INVALID_PAYLOAD);
  });

  it('rejects an empty instruction (MISSING_INSTRUCTION)', async () => {
    const code = await errorCodeOf(
      readAiChatUpload(
        makeReq([filePart('a.csv', 'x'), payloadField({ message: '   ' })]),
      ),
    );
    expect(code).toBe(AiImportChatError.MISSING_INSTRUCTION);
  });

  it('rejects an over-long instruction (MISSING_INSTRUCTION)', async () => {
    const code = await errorCodeOf(
      readAiChatUpload(
        makeReq([
          filePart('a.csv', 'x'),
          payloadField({
            message: 'a'.repeat(AI_IMPORT_MAX_INSTRUCTION_CHARS + 1),
          }),
        ]),
      ),
    );
    expect(code).toBe(AiImportChatError.MISSING_INSTRUCTION);
  });

  it('trims the instruction', async () => {
    const out = await readAiChatUpload(
      makeReq([filePart('a.csv', 'x'), payloadField({ message: '  hi  ' })]),
    );
    expect(out.message).toBe('hi');
  });
});
