import { BadRequestException, Logger } from '@nestjs/common';
import { SupportRequestCategory, SupportRequestType } from '@prisma/client';
import { SupportService } from './support.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { SupportUploadsStorageService } from '../storage/support-uploads-storage.service';
import { SUPPORT_USER_AGENT_MAX, SupportError } from './support.constants';
import { SupportAttachmentOutcome } from '@prisma/client';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);

describe('SupportService', () => {
  let create: jest.Mock;
  let putObject: jest.Mock;
  let isConfigured: boolean;
  let service: SupportService;

  const dto = {
    type: SupportRequestType.FEEDBACK,
    category: SupportRequestCategory.FEATURE_REQUEST,
    title: 'Add a dark mode toggle to the header',
    content: 'It would save a trip into settings.',
  };

  const submit = (
    over: Partial<Parameters<SupportService['create']>[1]> = {},
  ) =>
    service.create('user-1', {
      dto,
      userAgent: null,
      screenshot: null,
      ...over,
    });

  beforeEach(() => {
    create = jest.fn().mockResolvedValue({ id: 'req-1' });
    putObject = jest.fn().mockResolvedValue(undefined);
    isConfigured = true;
    service = new SupportService(
      { supportRequest: { create } } as unknown as PrismaService,
      {
        putObject,
        get isConfigured() {
          return isConfigured;
        },
      } as unknown as SupportUploadsStorageService,
    );
    // Nest's Logger does not write through console.error, so spying on the
    // console would suppress nothing.
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  function dataOf(): Record<string, unknown> {
    return (create.mock.calls as [{ data: Record<string, unknown> }][])[0][0]
      .data;
  }

  describe('the submission itself', () => {
    it('stores it against the given user', async () => {
      await service.create('user-1', {
        dto,
        userAgent: 'Firefox/1',
        screenshot: null,
      });
      expect(dataOf()).toMatchObject({
        userId: 'user-1',
        type: SupportRequestType.FEEDBACK,
        category: SupportRequestCategory.FEATURE_REQUEST,
        title: dto.title,
        content: dto.content,
        userAgent: 'Firefox/1',
      });
    });

    it('records an absent appVersion as null, never as an empty string', async () => {
      await submit();
      expect(dataOf().appVersion).toBeNull();
    });

    it('records an absent or blank User-Agent as null', async () => {
      await submit({ userAgent: null });
      expect(dataOf().userAgent).toBeNull();
      create.mockClear();
      await submit({ userAgent: '   ' });
      expect(dataOf().userAgent).toBeNull();
    });

    it('truncates an over-long User-Agent instead of losing the whole report', async () => {
      await submit({ userAgent: 'U'.repeat(SUPPORT_USER_AGENT_MAX + 100) });
      expect(dataOf().userAgent).toHaveLength(SUPPORT_USER_AGENT_MAX);
    });

    it('strips control characters from the User-Agent rather than trusting the parser', async () => {
      // This value never passes through a DTO, so IsStorableText does not see
      // it. A NUL here would abort the insert and lose the whole report.
      await submit({ userAgent: 'Mozilla\u00005.0\u001b[31m' });
      expect(dataOf().userAgent).toBe('Mozilla5.0[31m');
    });

    it('propagates a database failure instead of reporting success', async () => {
      create.mockRejectedValueOnce(new Error('pool timeout'));
      await expect(submit()).rejects.toThrow('pool timeout');
    });
  });

  describe('with no screenshot', () => {
    it('reports NONE and writes all three attachment columns as null', async () => {
      const { attachment } = await submit();
      expect(attachment).toBe(SupportAttachmentOutcome.NONE);
      expect(putObject).not.toHaveBeenCalled();
      expect(dataOf()).toMatchObject({
        attachment: SupportAttachmentOutcome.NONE,
        attachmentKey: null,
        attachmentMimeType: null,
        attachmentBytes: null,
      });
      // Never a fabricated 0 for "no attachment" (convention #14).
      expect(dataOf().attachmentBytes).not.toBe(0);
    });
  });

  describe('with a screenshot', () => {
    it('uploads it and records what was stored', async () => {
      const { attachment } = await submit({ screenshot: PNG });
      expect(attachment).toBe(SupportAttachmentOutcome.STORED);
      expect(dataOf()).toMatchObject({
        attachmentMimeType: 'image/png',
        attachmentBytes: PNG.byteLength,
      });
    });

    it('writes exactly one database row — no create-then-update', async () => {
      // The key comes from a fresh UUID rather than the request id precisely
      // so this can be a single write: a failed follow-up UPDATE would leave a
      // stored, billed object that nothing references.
      await submit({ screenshot: PNG });
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('uploads BEFORE writing the row, and stores the key it uploaded', async () => {
      let keyAtUpload: string | undefined;
      putObject.mockImplementation((params: { key: string }) => {
        expect(create).not.toHaveBeenCalled();
        keyAtUpload = params.key;
        return Promise.resolve();
      });
      await submit({ screenshot: PNG });
      expect(dataOf().attachmentKey).toBe(keyAtUpload);
    });

    it('names the object from a UUID under a YYYYMM prefix, never from the client', async () => {
      await submit({ screenshot: PNG });
      const [[params]] = putObject.mock.calls as [{ key: string }][];
      expect(params.key).toMatch(/^support\/\d{6}\/[0-9a-f-]{36}\.png$/);
    });

    it('sends the SNIFFED content type, not anything the client claimed', async () => {
      await submit({ screenshot: PNG });
      const [[params]] = putObject.mock.calls as [{ contentType: string }][];
      expect(params.contentType).toBe('image/png');
    });

    it('rejects a file whose bytes are not a supported image', async () => {
      // A client bug or an attack, not bad luck — unlike a storage failure,
      // this IS worth failing the request over.
      await expect(
        submit({ screenshot: Buffer.from('<svg onload=alert(1)>') }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(putObject).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    it('reports UNSUPPORTED_IMAGE_TYPE so the client can say why', async () => {
      const error: unknown = await submit({
        screenshot: Buffer.from('GIF89a'),
      }).catch((e: unknown) => e);
      expect(error).toMatchObject({
        response: { errorCode: SupportError.UNSUPPORTED_IMAGE_TYPE },
      });
    });

    it('still saves the report when the upload fails', async () => {
      // The text is the valuable part. Making someone retype 4000 characters
      // because a bucket blipped is the worse failure.
      putObject.mockRejectedValueOnce(new Error('R2 unreachable'));
      const { attachment } = await submit({ screenshot: PNG });
      expect(attachment).toBe(SupportAttachmentOutcome.FAILED);
      expect(create).toHaveBeenCalledTimes(1);
      expect(dataOf()).toMatchObject({
        attachmentKey: null,
        attachmentBytes: null,
      });
    });

    it('RECORDS the failure on the row, not just in the response', async () => {
      // The submitter was told their screenshot was not saved, so they may
      // well write "see the attached image". Whoever triages the request has
      // to be able to tell that from a request that never had one — three
      // nulls alone cannot say which happened.
      putObject.mockRejectedValueOnce(new Error('R2 unreachable'));
      await submit({ screenshot: PNG });
      expect(dataOf().attachment).toBe(SupportAttachmentOutcome.FAILED);
    });

    it('records STORED on the row when the upload succeeds', async () => {
      await submit({ screenshot: PNG });
      expect(dataOf().attachment).toBe(SupportAttachmentOutcome.STORED);
    });

    it('still saves the report when storage is not configured at all', async () => {
      isConfigured = false;
      const { attachment } = await submit({ screenshot: PNG });
      expect(attachment).toBe(SupportAttachmentOutcome.FAILED);
      expect(putObject).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('validates the image type even when storage is unavailable', async () => {
      // Otherwise an unconfigured deployment would silently accept junk that a
      // configured one rejects, and the two would disagree about what is valid.
      isConfigured = false;
      await expect(
        submit({ screenshot: Buffer.from('%PDF-1.7') }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
