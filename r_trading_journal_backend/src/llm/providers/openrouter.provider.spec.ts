import { ConfigService } from '@nestjs/config';
import { BadRequestException, HttpException } from '@nestjs/common';
import OpenAI from 'openai';
import { OpenRouterProvider } from './openrouter.provider';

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
    it('maps a successful completion to the neutral result (costUsd null when unreported)', async () => {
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
        costUsd: null,
      });
    });

    it('opts into OpenRouter cost accounting (usage.include=true)', async () => {
      mockCreate.mockResolvedValueOnce(okCompletion('ok'));
      await buildProvider('sk-test').chat({
        model: 'm:free',
        messages: [{ role: 'user', content: 'hi' }],
      });
      const [arg] = mockCreate.mock.calls[0] as [
        { usage?: { include?: boolean } },
      ];
      expect(arg.usage).toEqual({ include: true });
    });

    it('captures the reported USD cost as a decimal string (never a float)', async () => {
      mockCreate.mockResolvedValueOnce({
        ...okCompletion('priced'),
        usage: {
          prompt_tokens: 1,
          completion_tokens: 2,
          total_tokens: 3,
          cost: 0.0123,
        },
      });
      const res = await buildProvider('sk-test').chat({
        model: 'm:free',
        messages: [{ role: 'user', content: 'hi' }],
      });
      expect(res.costUsd).toBe('0.0123');
    });

    it('emits a tiny cost in plain decimal (never scientific notation)', async () => {
      mockCreate.mockResolvedValueOnce({
        ...okCompletion('cheap'),
        usage: {
          prompt_tokens: 1,
          completion_tokens: 2,
          total_tokens: 3,
          cost: 1e-7,
        },
      });
      const res = await buildProvider('sk-test').chat({
        model: 'm:free',
        messages: [{ role: 'user', content: 'hi' }],
      });
      // String(1e-7) === "1e-7" would violate the decimal-string contract.
      expect(res.costUsd).toBe('0.0000001');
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
});
