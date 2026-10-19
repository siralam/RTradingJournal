import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LlmService } from './llm.service';
import { LLM_PROVIDER } from './llm-provider.interface';
import { LLM_ALLOWED_MODELS } from './llm.config';
import type { LlmChatRequest } from './llm.types';
import {
  AiUsageService,
  aiUsageCapReachedException,
} from '../entitlements/ai-usage.service';

const ALLOWED_MODEL = LLM_ALLOWED_MODELS[0].id;

describe('LlmService', () => {
  let service: LlmService;
  const provider = {
    isConfigured: jest.fn(),
    chat: jest.fn(),
  };
  const aiUsage = {
    assertWithinCap: jest.fn(),
    recordUsage: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    aiUsage.assertWithinCap.mockResolvedValue(undefined);
    aiUsage.recordUsage.mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LlmService,
        { provide: LLM_PROVIDER, useValue: provider },
        { provide: AiUsageService, useValue: aiUsage },
      ],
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
        costUsd: null,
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

    it('meters the reported USD cost after a successful call', async () => {
      provider.chat.mockResolvedValue({
        model: ALLOWED_MODEL,
        content: 'hi',
        finishReason: 'stop',
        usage: null,
        costUsd: '0.0123',
      });
      await service.chat('user-123', {
        model: ALLOWED_MODEL,
        messages: [{ role: 'user', content: 'yo' }],
      });
      expect(aiUsage.recordUsage).toHaveBeenCalledTimes(1);
      const calls = aiUsage.recordUsage.mock.calls as [
        string,
        Prisma.Decimal,
      ][];
      expect(calls[0][0]).toBe('user-123');
      expect(calls[0][1].toString()).toBe('0.0123');
    });

    it('does not meter when the provider reports no cost', async () => {
      provider.chat.mockResolvedValue({
        model: ALLOWED_MODEL,
        content: 'hi',
        finishReason: 'stop',
        usage: null,
        costUsd: null,
      });
      await service.chat('user-123', {
        model: ALLOWED_MODEL,
        messages: [{ role: 'user', content: 'yo' }],
      });
      expect(aiUsage.recordUsage).not.toHaveBeenCalled();
    });

    it('still returns the reply when metering fails (best-effort — never eats a paid call)', async () => {
      provider.chat.mockResolvedValue({
        model: ALLOWED_MODEL,
        content: 'paid reply',
        finishReason: 'stop',
        usage: null,
        costUsd: '0.01',
      });
      aiUsage.recordUsage.mockRejectedValueOnce(new Error('db down'));
      const res = await service.chat('user-123', {
        model: ALLOWED_MODEL,
        messages: [{ role: 'user', content: 'yo' }],
      });
      expect(res.content).toBe('paid reply');
    });

    it('never leaks costUsd in the returned result (non-transparency)', async () => {
      provider.chat.mockResolvedValue({
        model: ALLOWED_MODEL,
        content: 'hi',
        finishReason: 'stop',
        usage: null,
        costUsd: '0.5',
      });
      const res = await service.chat('user-123', {
        model: ALLOWED_MODEL,
        messages: [{ role: 'user', content: 'yo' }],
      });
      expect(res).not.toHaveProperty('costUsd');
    });

    it('blocks with 429 when the monthly cap is reached, before calling the provider', async () => {
      aiUsage.assertWithinCap.mockRejectedValueOnce(
        aiUsageCapReachedException(),
      );
      await expect(
        service.chat('user-123', {
          model: ALLOWED_MODEL,
          messages: [{ role: 'user', content: 'yo' }],
        }),
      ).rejects.toBeInstanceOf(HttpException);
      expect(provider.chat).not.toHaveBeenCalled();
      expect(aiUsage.recordUsage).not.toHaveBeenCalled();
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
