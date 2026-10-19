import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { readSupportUpload } from './support-upload.reader';
import {
  SUPPORT_MAX_ATTACHMENT_BYTES,
  SUPPORT_MAX_FIELD_BYTES,
  SUPPORT_MAX_FIELDS,
  SUPPORT_MAX_REQUEST_BYTES,
  SupportError,
} from './support.constants';

type Part =
  | { type: 'file'; fieldname: string; file: { resume: () => void } }
  | { type: 'field'; fieldname: string; value: unknown };

interface PartsOptions {
  limits?: Record<string, number>;
}

function makeReq(
  parts: Part[] | (() => Iterable<Part>),
  isMultipart = true,
  headers: Record<string, string> = {},
): FastifyRequest & { partsOptions: PartsOptions | undefined } {
  let partsOptions: PartsOptions | undefined;
  const req = {
    headers,
    isMultipart: () => isMultipart,
    parts: (options?: PartsOptions) => {
      partsOptions = options;
      const source = typeof parts === 'function' ? parts() : parts;
      return (function* () {
        for (const p of source) yield p;
      })();
    },
    get partsOptions() {
      return partsOptions;
    },
  };
  return req as unknown as FastifyRequest & {
    partsOptions: PartsOptions | undefined;
  };
}

interface FilePart {
  type: 'file';
  fieldname: string;
  file: { resume: jest.Mock };
  toBuffer: () => Promise<Buffer>;
}

function filePart(fieldname = 'screenshot', content = 'bytes'): FilePart {
  return {
    type: 'file',
    fieldname,
    file: { resume: jest.fn() },
    toBuffer: () => Promise.resolve(Buffer.from(content)),
  };
}

/** An iterable that throws on first read — how a limit error surfaces. */
function throwingIterable(error: Error): Iterable<Part> {
  return {
    [Symbol.iterator]: () => ({
      next: (): IteratorResult<Part> => {
        throw error;
      },
    }),
  };
}

/**
 * Mirrors an @fastify/error instance: a `code` plus the `statusCode` the
 * library declares for it. The status is what the reader classifies on, so a
 * double without one would not exercise the real path.
 */
function multipartError(code: string, statusCode = 400): Error {
  return Object.assign(new Error(code), { code, statusCode });
}

const VALID_FIELDS: Part[] = [
  { type: 'field', fieldname: 'type', value: 'HELP' },
  { type: 'field', fieldname: 'category', value: 'BUG' },
  { type: 'field', fieldname: 'title', value: 'It broke' },
  { type: 'field', fieldname: 'content', value: 'Here is what happened.' },
];

describe('readSupportUpload', () => {
  it('collects the text fields regardless of order', async () => {
    const req = makeReq([...VALID_FIELDS].reverse());
    await expect(readSupportUpload(req)).resolves.toEqual({
      fields: {
        type: 'HELP',
        category: 'BUG',
        title: 'It broke',
        content: 'Here is what happened.',
      },
      screenshot: null,
    });
  });

  // `files: 1` is what makes a second screenshot impossible — the transport
  // raises FST_FILES_LIMIT before the loop sees it, so there is deliberately
  // no duplicate handling in the reader to test. An earlier version of this
  // file asserted a "keeps the first, drains the duplicate" behaviour that the
  // runtime can never produce; it passed only because this hand-rolled
  // iterator does not model the library's limits.
  it('bounds the upload per request instead of inheriting the global limit', async () => {
    // The global @fastify/multipart registration allows a 10 MiB file for the
    // CSV import. Without per-request limits this endpoint would buffer that
    // much before its own 5 MiB check could reject it.
    const req = makeReq(VALID_FIELDS);
    await readSupportUpload(req);
    expect(req.partsOptions?.limits).toEqual({
      fileSize: SUPPORT_MAX_ATTACHMENT_BYTES,
      files: 1,
      fields: SUPPORT_MAX_FIELDS,
      fieldSize: SUPPORT_MAX_FIELD_BYTES,
    });
  });

  it('rejects an over-sized request on Content-Length, before parsing it', async () => {
    // @fastify/multipart does NOT abort on `fileSize`: it records the error
    // and raises it only after busboy reaches the end of the stream, so
    // without this check the whole body is read off the socket first.
    let parsed = false;
    const req = makeReq(
      () => {
        parsed = true;
        return [];
      },
      true,
      { 'content-length': String(SUPPORT_MAX_REQUEST_BYTES + 1) },
    );
    await expect(readSupportUpload(req)).rejects.toMatchObject({
      response: { errorCode: SupportError.UPLOAD_TOO_LARGE },
    });
    expect(parsed).toBe(false);
  });

  it('accepts a request at the declared-size ceiling', async () => {
    const req = makeReq(VALID_FIELDS, true, {
      'content-length': String(SUPPORT_MAX_REQUEST_BYTES),
    });
    await expect(readSupportUpload(req)).resolves.toBeDefined();
  });

  it('parses normally when Content-Length is absent or unparseable', async () => {
    // A chunked or lying client is bounded by the per-part limits and the
    // rate limit, not by this check — it must not become a hard requirement.
    await expect(
      readSupportUpload(makeReq(VALID_FIELDS)),
    ).resolves.toBeDefined();
    await expect(
      readSupportUpload(
        makeReq(VALID_FIELDS, true, { 'content-length': 'nonsense' }),
      ),
    ).resolves.toBeDefined();
  });

  it('rejects a request that is not multipart', async () => {
    await expect(readSupportUpload(makeReq([], false))).rejects.toMatchObject({
      response: { errorCode: SupportError.EXPECTED_MULTIPART },
    });
  });

  it('buffers the screenshot part', async () => {
    const req = makeReq([...VALID_FIELDS, filePart('screenshot', 'PNGDATA')]);
    const { fields, screenshot } = await readSupportUpload(req);
    expect(fields.title).toBe('It broke');
    expect(screenshot?.toString()).toBe('PNGDATA');
  });

  it('drains an unexpected extra file rather than buffering it', async () => {
    const stray = filePart('somethingElse');
    const { screenshot } = await readSupportUpload(
      makeReq([...VALID_FIELDS, stray]),
    );
    expect(stray.file.resume).toHaveBeenCalled();
    expect(screenshot).toBeNull();
  });

  it('treats a zero-byte file part as no attachment, not as a bad image', async () => {
    // `new FormData(form)` includes an untouched <input type="file"> as an
    // empty part. Rejecting that as an unsupported image would cost the user
    // their whole report over a control they never touched.
    const { screenshot } = await readSupportUpload(
      makeReq([...VALID_FIELDS, filePart('screenshot', '')]),
    );
    expect(screenshot).toBeNull();
  });

  it('reports no screenshot as null, never as an empty buffer', async () => {
    // An empty Buffer would sniff as "unsupported type" and turn "the user
    // attached nothing" into a rejected request.
    const { screenshot } = await readSupportUpload(makeReq(VALID_FIELDS));
    expect(screenshot).toBeNull();
  });

  it('reports a non-string field value as malformed, not as missing', async () => {
    // The plugin parses a part declaring `Content-Type: application/json`
    // into an object. Silently dropping it would tell the client the field
    // was absent, which is the wrong diagnosis.
    const req = makeReq([
      ...VALID_FIELDS,
      { type: 'field', fieldname: 'content', value: { nested: true } },
    ]);
    await expect(readSupportUpload(req)).rejects.toMatchObject({
      response: { errorCode: SupportError.MALFORMED_MULTIPART },
    });
  });

  it('keeps its own HttpException intact instead of relabelling it', async () => {
    // The malformed-part exception is thrown INSIDE the parse loop, so it
    // passes through the same catch as a library error.
    const req = makeReq([
      { type: 'field', fieldname: 'title', value: { nested: true } },
    ]);
    const error: unknown = await readSupportUpload(req).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error).toMatchObject({
      response: { errorCode: SupportError.MALFORMED_MULTIPART },
    });
  });

  // Every one of these is an @fastify/error, NOT an HttpException. Anything
  // left unmapped reaches the client as a 500 — which is exactly what a user
  // pasting a huge block of text into the textarea would have seen.
  // Codes taken from @fastify/multipart's own createError declarations, not
  // invented: an earlier version of this list mapped a FIELD_TOO_LARGE code
  // the library never emits, and the fabricated-error test passed anyway.
  it.each([
    [
      'FST_REQ_FILE_TOO_LARGE',
      PayloadTooLargeException,
      SupportError.UPLOAD_TOO_LARGE,
    ],
    ['FST_FIELDS_LIMIT', PayloadTooLargeException, SupportError.TOO_MANY_PARTS],
    ['FST_PARTS_LIMIT', PayloadTooLargeException, SupportError.TOO_MANY_PARTS],
    ['FST_FILES_LIMIT', PayloadTooLargeException, SupportError.TOO_MANY_PARTS],
    [
      'FST_PROTO_VIOLATION',
      BadRequestException,
      SupportError.MALFORMED_MULTIPART,
    ],
    [
      'FST_INVALID_JSON_FIELD_ERROR',
      BadRequestException,
      SupportError.MALFORMED_MULTIPART,
    ],
    [
      'FST_INVALID_MULTIPART_CONTENT_TYPE',
      BadRequestException,
      SupportError.MALFORMED_MULTIPART,
    ],
  ])('maps %s to a typed response', async (code, type, errorCode) => {
    const req = makeReq(() => throwingIterable(multipartError(code)));
    const error: unknown = await readSupportUpload(req).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(type);
    expect(error).toMatchObject({ response: { errorCode } });
  });

  it('maps an unknown 4xx multipart error rather than letting it 500', async () => {
    // The plugin can add codes. One that declares a 4xx is a statement about
    // the request, so it should not reach the client as a server error.
    const req = makeReq(() =>
      throwingIterable(multipartError('FST_SOMETHING_NEW', 400)),
    );
    const error: unknown = await readSupportUpload(req).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error).toMatchObject({
      response: { errorCode: SupportError.MALFORMED_MULTIPART },
    });
  });

  it.each(['FST_FILE_BUFFER_NOT_FOUND', 'FST_NO_FORM_DATA'])(
    'lets %s stay a server error instead of blaming the client',
    async (code) => {
      // The library declares both of these 500. Classifying by the FST_
      // PREFIX would flatten them to 400, reporting an internal defect as the
      // caller's fault and hiding it from 5xx monitoring.
      const boom = multipartError(code, 500);
      const req = makeReq(() => throwingIterable(boom));
      await expect(readSupportUpload(req)).rejects.toBe(boom);
    },
  );

  it('rethrows an unrecognised failure untouched, never as a 400', async () => {
    const boom = new Error('socket hang up');
    const req = makeReq(() => throwingIterable(boom));
    await expect(readSupportUpload(req)).rejects.toBe(boom);
  });
});
