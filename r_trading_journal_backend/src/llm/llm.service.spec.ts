import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { LlmService } from './llm.service';
import { LLM_PROVIDER } from './llm-provider.interface';
import { LLM_ALLOWED_MODELS } from './llm.config';
import type { LlmChatRequest } from './llm.types';

const ALLOWED_MODEL = LLM_ALLOWED_MODELS[0].id;

describe('LlmService', () => {
  let service: LlmService;
  const provider = {
    isConfigured: jest.fn(),
    chat: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [LlmService, { provide: LLM_PROVIDER, useValue: provider }],
    }).compile();
    service = module.get(LlmService);
  });

  describe('when configured', () => {
    beforeEach(() => provider.isConfigured.mockReturnValue(true));

    it('delegates an allowed model and forwards an opaque, stable userTag (never the raw userId)', async () => {
      provider.chat.mockResolvedValue({
        model: ALLOWED_MODEL,
        content: 'hi',
        finishReason: 'stop',
        usage: null,
      });

      const res = await service.chat('user-123', {
        model: ALLOWED_MODEL,
        messages: [{ role: 'user', content: 'yo' }],
      });
      expect(res.content).toBe('hi');

      const [first] = provider.chat.mock.calls[0] as [LlmChatRequest];
      expect(first.userTag).toBeDefined();
      expect(first.userTag).not.toBe('user-123');
      expect(first.userTag).toHaveLength(32);

      // Stable: the same userId hashes to the same tag across calls.
      await service.chat('user-123', {
        model: ALLOWED_MODEL,
        messages: [{ role: 'user', content: 'again' }],
      });
      const [second] = provider.chat.mock.calls[1] as [LlmChatRequest];
      expect(second.userTag).toBe(first.userTag);
    });

    it('rejects a model that is not in the allow-list (cost guard) without calling the provider', async () => {
      await expect(
        service.chat('user-123', {
          model: 'openai/gpt-oss-20b:free',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(provider.chat).not.toHaveBeenCalled();
    });

    it('lists the configured allow-list models (no provider/network call)', () => {
      const models = service.listModels();
      expect(models).toEqual([...LLM_ALLOWED_MODELS]);
    });

    it('returns the first configured model id as the default (single source of truth)', () => {
      expect(service.getDefaultModelId()).toBe(ALLOWED_MODEL);
    });
  });

  describe('when not configured (unset key) — fails closed with 503', () => {
    beforeEach(() => provider.isConfigured.mockReturnValue(false));

    it('chat throws ServiceUnavailable and never calls the provider', async () => {
      await expect(
        service.chat('u', {
          model: ALLOWED_MODEL,
          messages: [{ role: 'user', content: 'x' }],
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(provider.chat).not.toHaveBeenCalled();
    });

    it('listModels throws ServiceUnavailable', () => {
      expect(() => service.listModels()).toThrow(ServiceUnavailableException);
    });

    it('getDefaultModelId throws ServiceUnavailable', () => {
      expect(() => service.getDefaultModelId()).toThrow(
        ServiceUnavailableException,
      );
    });
  });
});
