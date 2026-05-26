import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { CaptchaService } from './captcha.service';

describe('CaptchaService', () => {
  let configValues: Record<string, string | undefined>;
  let fetchMock: jest.Mock;

  const buildService = async (
    cfg: Record<string, string | undefined> = {},
  ): Promise<CaptchaService> => {
    configValues = cfg;
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CaptchaService,
        {
          provide: ConfigService,
          useValue: { get: (key: string) => configValues[key] },
        },
      ],
    }).compile();
    return module.get<CaptchaService>(CaptchaService);
  };

  beforeEach(() => {
    fetchMock = jest.fn();
    (globalThis as { fetch: unknown }).fetch = fetchMock;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('dev parity (no secret configured)', () => {
    it('returns ok: true without calling fetch when TURNSTILE_SECRET is unset', async () => {
      const service = await buildService({});
      const result = await service.verify('any-token');
      expect(result).toEqual({ ok: true });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('returns ok: true even when token is missing in dev', async () => {
      const service = await buildService({});
      const result = await service.verify(null);
      expect(result).toEqual({ ok: true });
    });
  });

  describe('with a configured secret', () => {
    const SECRET = 'turnstile-secret-xyz';

    it('returns ok: false immediately when the client did not send a token', async () => {
      const service = await buildService({ TURNSTILE_SECRET: SECRET });
      const result = await service.verify('');
      expect(result).toEqual({ ok: false });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('returns ok: true when Turnstile responds with success: true', async () => {
      const service = await buildService({ TURNSTILE_SECRET: SECRET });
      fetchMock.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });
      const result = await service.verify('valid-token', '203.0.113.7');
      expect(result).toEqual({ ok: true });

      const fetchCalls = fetchMock.mock.calls as [string, RequestInit][];
      const [url, init] = fetchCalls[0];
      expect(url).toBe(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      );
      expect(init.method).toBe('POST');
      const body = init.body as URLSearchParams;
      expect(body.get('secret')).toBe(SECRET);
      expect(body.get('response')).toBe('valid-token');
      expect(body.get('remoteip')).toBe('203.0.113.7');
    });

    it('omits remoteip when not provided', async () => {
      const service = await buildService({ TURNSTILE_SECRET: SECRET });
      fetchMock.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });
      await service.verify('valid-token');
      const fetchCalls = fetchMock.mock.calls as [string, RequestInit][];
      const body = fetchCalls[0][1].body as URLSearchParams;
      expect(body.has('remoteip')).toBe(false);
    });

    it('returns ok: false when Turnstile responds with success: false', async () => {
      const service = await buildService({ TURNSTILE_SECRET: SECRET });
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            success: false,
            'error-codes': ['invalid-input-response'],
          }),
      });
      const result = await service.verify('bad-token');
      expect(result).toEqual({ ok: false });
    });

    it('returns ok: false on non-2xx HTTP status', async () => {
      const service = await buildService({ TURNSTILE_SECRET: SECRET });
      fetchMock.mockResolvedValue({
        ok: false,
        status: 503,
        json: () => Promise.resolve({}),
      });
      const result = await service.verify('valid-token');
      expect(result).toEqual({ ok: false });
    });

    it('returns ok: false when fetch rejects (network error / timeout)', async () => {
      const service = await buildService({ TURNSTILE_SECRET: SECRET });
      fetchMock.mockRejectedValue(new Error('network down'));
      const result = await service.verify('valid-token');
      expect(result).toEqual({ ok: false });
    });

    it('returns ok: false when the response body is malformed JSON', async () => {
      const service = await buildService({ TURNSTILE_SECRET: SECRET });
      fetchMock.mockResolvedValue({
        ok: true,
        json: () => Promise.reject(new Error('bad json')),
      });
      const result = await service.verify('valid-token');
      expect(result).toEqual({ ok: false });
    });

    it('aborts the fetch after the 5s deadline and returns ok: false', async () => {
      jest.useFakeTimers();
      try {
        const service = await buildService({ TURNSTILE_SECRET: SECRET });
        // Fetch implementation that rejects only when its AbortSignal fires.
        // Mirrors the real fetch's behaviour: holds the promise open until
        // either the response arrives or the signal aborts.
        fetchMock.mockImplementation(
          (_url: string, init: RequestInit) =>
            new Promise((_, reject) => {
              init.signal?.addEventListener('abort', () => {
                reject(new DOMException('Aborted', 'AbortError'));
              });
            }),
        );

        const verifyPromise = service.verify('valid-token');
        // Past the 5s deadline → controller.abort() fires → fetch rejects
        // with AbortError → caught and surfaced as { ok: false }.
        await jest.advanceTimersByTimeAsync(5_001);
        const result = await verifyPromise;
        expect(result).toEqual({ ok: false });
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
