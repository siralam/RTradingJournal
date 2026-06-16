import { ConfigService } from '@nestjs/config';
import { BadRequestException, HttpException } from '@nestjs/common';
import OpenAI from 'openai';
import { OpenRouterProvider, isFreeModel } from './openrouter.provider';

// Mock the `openai` SDK: a controllable `create` + an APIError class the
// provider's `instanceof OpenAI.APIError` check can match.
const mockCreate = jest.fn();
jest.mock('openai', () => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  const OpenAIMock = jest.fn().mockImplementation(() => ({
    chat: { completions: { create: mockCreate } },
  }));
  (OpenAIMock as unknown as { APIError: typeof MockApiError }).APIError =
    MockApiError;
  return { __esModule: true, default: OpenAIMock };
});

/** Construct an instance of the (mocked) OpenAI.APIError the provider matches. */
const makeApiError = (status: number, message: string): Error => {
  const ErrCls = (
    OpenAI as unknown as {
      APIError: new (status: number, message: string) => Error;
    }
  ).APIError;
  return new ErrCls(status, message);
};

function buildProvider(key: string | undefined): OpenRouterProvider {
  const config = {
    get: (k: string): string | undefined =>
      k === 'OPENROUTER_API_KEY'
        ? key
        : k === 'WEB_BASE_URL'
          ? 'https://app.test'
          : undefined,
  } as unknown as ConfigService;
  return new OpenRouterProvider(config);
}

const okCompletion = (content: string | null) => ({
  model: 'served-model:free',
  choices: [{ message: { content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
});

describe('isFreeModel', () => {
  it('is true only for a :free id with zero prompt+completion price', () => {
    expect(
      isFreeModel({
        id: 'x/y:free',
        name: 'X',
        context_length: 1,
        pricing: { prompt: '0', completion: '0' },
      }),
    ).toBe(true);
  });

  it('is false for a :free id that is no longer zero-priced (drift)', () => {
    expect(
      isFreeModel({
        id: 'x/y:free',
        name: 'X',
        context_length: 1,
        pricing: { prompt: '0.0000004', completion: '0' },
      }),
    ).toBe(false);
  });

  it('is false for a paid id even at zero price (no :free suffix)', () => {
    expect(
      isFreeModel({
        id: 'x/y',
        name: 'X',
        context_length: 1,
        pricing: { prompt: '0', completion: '0' },
      }),
    ).toBe(false);
  });
});

describe('OpenRouterProvider', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('isConfigured', () => {
    it('false when key unset/empty', () => {
      expect(buildProvider('').isConfigured()).toBe(false);
      expect(buildProvider(undefined).isConfigured()).toBe(false);
    });
    it('true when key set', () => {
      expect(buildProvider('sk-test').isConfigured()).toBe(true);
    });
  });

  describe('chat', () => {
    it('maps a successful completion to the neutral result', async () => {
      mockCreate.mockResolvedValueOnce(okCompletion('hello there'));
      const res = await buildProvider('sk-test').chat({
        model: 'm:free',
        messages: [{ role: 'user', content: 'hi' }],
      });
      expect(res).toEqual({
        model: 'served-model:free',
        content: 'hello there',
        finishReason: 'stop',
        usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
      });
    });

    it('forwards the userTag as the upstream `user` field', async () => {
      mockCreate.mockResolvedValueOnce(okCompletion('ok'));
      await buildProvider('sk-test').chat({
        model: 'm:free',
        messages: [{ role: 'user', content: 'hi' }],
        userTag: 'abc123',
      });
      const [arg] = mockCreate.mock.calls[0] as [{ user?: string }];
      expect(arg.user).toBe('abc123');
    });

    it('throws (never fabricates "") when the model returns null content', async () => {
      mockCreate.mockResolvedValueOnce(okCompletion(null));
      await expect(
        buildProvider('sk-test').chat({
          model: 'm:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      ).rejects.toBeInstanceOf(HttpException);
    });

    it('maps a 429 to HTTP 429', async () => {
      mockCreate.mockRejectedValueOnce(makeApiError(429, 'rate limited'));
      await expect(
        buildProvider('sk-test').chat({
          model: 'm:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      ).rejects.toMatchObject({ status: 429 });
    });

    it('maps a 400 (bad model/params) to BadRequest', async () => {
      mockCreate.mockRejectedValueOnce(makeApiError(400, 'no such model'));
      await expect(
        buildProvider('sk-test').chat({
          model: 'nope',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('maps other upstream errors (e.g. 402/500) to 502 Bad Gateway', async () => {
      mockCreate.mockRejectedValueOnce(
        makeApiError(402, 'insufficient credits'),
      );
      await expect(
        buildProvider('sk-test').chat({
          model: 'm:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      ).rejects.toMatchObject({ status: 502 });
    });

    it('maps a non-APIError (e.g. network) to 502 Bad Gateway', async () => {
      mockCreate.mockRejectedValueOnce(new Error('socket hang up'));
      await expect(
        buildProvider('sk-test').chat({
          model: 'm:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      ).rejects.toMatchObject({ status: 502 });
    });
  });

  describe('listFreeModels', () => {
    const catalog = {
      data: [
        {
          id: 'zeta/z:free',
          name: 'Zeta Z',
          context_length: 8192,
          pricing: { prompt: '0', completion: '0' },
        },
        {
          id: 'alpha/a:free',
          name: 'Alpha A',
          context_length: 4096,
          pricing: { prompt: '0', completion: '0' },
        },
        {
          id: 'paid/p',
          name: 'Paid P',
          context_length: 4096,
          pricing: { prompt: '0.001', completion: '0.002' },
        },
        {
          id: 'drifted/d:free',
          name: 'Drifted D',
          context_length: 4096,
          pricing: { prompt: '0.0000004', completion: '0' },
        },
      ],
    };

    let fetchMock: jest.Mock;
    const realFetch = global.fetch;

    beforeEach(() => {
      fetchMock = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(catalog),
      });
      global.fetch = fetchMock as unknown as typeof fetch;
    });
    afterEach(() => {
      global.fetch = realFetch;
    });

    it('returns only the free models, sorted by label', async () => {
      const models = await buildProvider('sk-test').listFreeModels();
      expect(models.map((m) => m.id)).toEqual(['alpha/a:free', 'zeta/z:free']);
      expect(models[0]).toEqual({
        id: 'alpha/a:free',
        label: 'Alpha A',
        contextLength: 4096,
      });
    });

    it('caches the catalog (second call does not refetch)', async () => {
      const provider = buildProvider('sk-test');
      await provider.listFreeModels();
      await provider.listFreeModels();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('throws 502 when the catalog fetch is not ok', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: () => Promise.resolve({}),
      });
      await expect(
        buildProvider('sk-test').listFreeModels(),
      ).rejects.toMatchObject({ status: 502 });
    });
  });
});
