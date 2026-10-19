import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { SupportUploadsStorageService } from './support-uploads-storage.service';

const FULL_ENV: Record<string, string> = {
  SUPPORT_UPLOADS_S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
  SUPPORT_UPLOADS_S3_BUCKET: 'rtj-support-uploads',
  SUPPORT_UPLOADS_S3_ACCESS_KEY: 'key-id',
  SUPPORT_UPLOADS_S3_SECRET_KEY: 'secret',
};

const REQUIRED = Object.keys(FULL_ENV);

function serviceWith(
  env: Record<string, string>,
): SupportUploadsStorageService {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const service = new SupportUploadsStorageService(config);
  service.onModuleInit();
  return service;
}

describe('SupportUploadsStorageService', () => {
  beforeEach(() => {
    // Nest's Logger does not write through console.warn, so spying on the
    // console suppresses nothing — the boot warning has to be silenced here.
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('configuration', () => {
    it('is configured when every required variable is present', () => {
      expect(serviceWith(FULL_ENV).isConfigured).toBe(true);
    });

    // One variable at a time: a service reporting "configured" with a missing
    // secret would fail on the first upload instead of at boot, and the user
    // would be told their screenshot was stored when it was not.
    it.each(REQUIRED)('is NOT configured when %s is missing', (missing) => {
      const env = { ...FULL_ENV };
      delete env[missing];
      expect(serviceWith(env).isConfigured).toBe(false);
    });

    it.each(REQUIRED)('is NOT configured when %s is empty', (blank) => {
      expect(serviceWith({ ...FULL_ENV, [blank]: '' }).isConfigured).toBe(
        false,
      );
    });

    it('warns loudly at boot when uploads are disabled', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn');
      serviceWith({});
      expect(warn).toHaveBeenCalled();
    });

    it('refuses to store anything while unconfigured, loudly', async () => {
      // Never a silent no-op: the caller checks isConfigured and reports the
      // attachment as not stored. Reaching putObject anyway is a bug.
      await expect(
        serviceWith({}).putObject({
          key: 'support/202609/abc.png',
          body: Buffer.from([1, 2, 3]),
          contentType: 'image/png',
          downloadFilename: 'screenshot.png',
        }),
      ).rejects.toThrow('unconfigured');
    });
  });

  describe('client wiring', () => {
    function clientOf(
      service: SupportUploadsStorageService,
    ): S3Client & { config: Record<string, unknown> } {
      return (service as unknown as { client: S3Client }).client as S3Client & {
        config: Record<string, unknown>;
      };
    }

    it('treats an EMPTY region as unset, not as a region', async () => {
      // Docker Compose interpolates an unset variable to '' rather than
      // omitting it, and .env.example ships this one commented out — so ''
      // is the NORMAL production shape. `?? 'auto'` would pass the SDK an
      // empty region and break signing on the droplet only.
      const resolve = async (value: unknown) =>
        typeof value === 'function'
          ? await (value as () => Promise<string>)()
          : value;
      await expect(
        resolve(
          clientOf(serviceWith({ ...FULL_ENV, SUPPORT_UPLOADS_S3_REGION: '' }))
            .config.region,
        ),
      ).resolves.toBe('auto');
    });

    it('defaults the region to auto (R2), and lets it be overridden', async () => {
      const resolve = async (value: unknown) =>
        typeof value === 'function'
          ? await (value as () => Promise<string>)()
          : value;
      await expect(
        resolve(clientOf(serviceWith(FULL_ENV)).config.region),
      ).resolves.toBe('auto');
      await expect(
        resolve(
          clientOf(
            serviceWith({
              ...FULL_ENV,
              SUPPORT_UPLOADS_S3_REGION: 'us-east-1',
            }),
          ).config.region,
        ),
      ).resolves.toBe('us-east-1');
    });

    it('caps how long a stalled bucket can hold a request handler', async () => {
      // The SDK's default leaves a hung TCP connection waiting effectively
      // forever. On a 1-vCPU box that pins a handler rather than failing fast,
      // so a refactor dropping this must not go unnoticed.
      //
      // NodeHttpHandler resolves its options lazily, so the assertion has to
      // go through `configProvider` rather than the `config` field, which is
      // still undefined until the first request.
      const handler = clientOf(serviceWith(FULL_ENV)).config
        .requestHandler as unknown as {
        configProvider: Promise<{
          connectionTimeout?: number;
          requestTimeout?: number;
        }>;
      };
      await expect(handler.configProvider).resolves.toMatchObject({
        connectionTimeout: 3_000,
        requestTimeout: 15_000,
      });
    });

    it('maps every credential and endpoint variable to the right slot', async () => {
      // A five-variable block is exactly where a copy-paste error lands, and
      // transposing two of them passes every isConfigured check while failing
      // only as production uploads reporting FAILED.
      const client = clientOf(serviceWith(FULL_ENV));
      const endpoint = client.config.endpoint as
        | (() => Promise<{ hostname: string }>)
        | undefined;
      await expect(endpoint?.()).resolves.toMatchObject({
        hostname: 'acct.r2.cloudflarestorage.com',
      });
      const credentials = client.config.credentials as () => Promise<{
        accessKeyId: string;
        secretAccessKey: string;
      }>;
      await expect(credentials()).resolves.toMatchObject({
        accessKeyId: 'key-id',
        secretAccessKey: 'secret',
      });
    });

    it('bounds retries', async () => {
      const maxAttempts = clientOf(serviceWith(FULL_ENV)).config.maxAttempts;
      const value =
        typeof maxAttempts === 'function'
          ? await (maxAttempts as () => Promise<number>)()
          : maxAttempts;
      expect(value).toBe(2);
    });
  });

  describe('putObject', () => {
    it('sends the bucket, key and content type it was given', async () => {
      const service = serviceWith(FULL_ENV);
      const send = jest
        .spyOn((service as unknown as { client: S3Client }).client, 'send')
        .mockResolvedValue(undefined as never);

      await service.putObject({
        key: 'support/202609/abc.png',
        body: Buffer.from([1, 2, 3]),
        contentType: 'image/png',
        downloadFilename: 'screenshot.png',
      });

      const [command] = send.mock.calls[0] as unknown as [PutObjectCommand];
      expect(command).toBeInstanceOf(PutObjectCommand);
      expect(command.input).toMatchObject({
        Bucket: 'rtj-support-uploads',
        Key: 'support/202609/abc.png',
        ContentType: 'image/png',
        // Stored on the object so a direct navigation downloads rather than
        // renders, whatever a future read path does with response headers.
        ContentDisposition: 'attachment; filename="screenshot.png"',
      });
    });

    it('propagates a failure so the caller can report FAILED', async () => {
      const service = serviceWith(FULL_ENV);
      jest
        .spyOn((service as unknown as { client: S3Client }).client, 'send')
        .mockRejectedValue(new Error('R2 unreachable') as never);
      await expect(
        service.putObject({
          key: 'k',
          body: Buffer.alloc(1),
          contentType: 'image/png',
          downloadFilename: 'screenshot.png',
        }),
      ).rejects.toThrow('R2 unreachable');
    });
  });

  describe('getObject', () => {
    it('reads the stored bytes back', async () => {
      const service = serviceWith(FULL_ENV);
      jest
        .spyOn((service as unknown as { client: S3Client }).client, 'send')
        .mockResolvedValue({
          Body: {
            transformToByteArray: () =>
              Promise.resolve(new Uint8Array([1, 2, 3])),
          },
        } as never);
      await expect(
        service.getObject('support/202609/abc.png'),
      ).resolves.toEqual(Buffer.from([1, 2, 3]));
    });

    it('returns null when the object is not in the bucket', async () => {
      // A row can outlive its object (lifecycle rule / retention cron), so
      // "not there" is a normal state the caller turns into a 404.
      const service = serviceWith(FULL_ENV);
      jest
        .spyOn((service as unknown as { client: S3Client }).client, 'send')
        .mockRejectedValue(
          new NoSuchKey({ $metadata: {}, message: 'gone' }) as never,
        );
      await expect(service.getObject('k')).resolves.toBeNull();
    });

    it('propagates any OTHER storage failure instead of reporting "not there"', async () => {
      // Bad credentials or an unreachable bucket must not be reported to the
      // admin as "this request has no screenshot".
      const service = serviceWith(FULL_ENV);
      jest
        .spyOn((service as unknown as { client: S3Client }).client, 'send')
        .mockRejectedValue(new Error('connection reset') as never);
      await expect(service.getObject('k')).rejects.toThrow('connection reset');
    });

    it('refuses to read while unconfigured', async () => {
      await expect(serviceWith({}).getObject('k')).rejects.toThrow(
        'unconfigured',
      );
    });

    it('throws rather than returning empty bytes when there is no body', async () => {
      // An empty Buffer would render as a broken image and read as a corrupt
      // upload; a thrown error surfaces as a real failure instead.
      const service = serviceWith(FULL_ENV);
      jest
        .spyOn((service as unknown as { client: S3Client }).client, 'send')
        .mockResolvedValue({} as never);
      await expect(service.getObject('k')).rejects.toThrow('no body');
    });
  });

  it('releases the client on shutdown', () => {
    const service = serviceWith(FULL_ENV);
    const destroy = jest.spyOn(
      (service as unknown as { client: S3Client }).client,
      'destroy',
    );
    service.onModuleDestroy();
    expect(destroy).toHaveBeenCalled();
  });

  it('shuts down cleanly when it was never configured', () => {
    expect(() => serviceWith({}).onModuleDestroy()).not.toThrow();
  });
});
