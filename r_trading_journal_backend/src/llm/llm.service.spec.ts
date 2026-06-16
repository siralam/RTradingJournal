import { Test, TestingModule } from '@nestjs/testing';
import { ServiceUnavailableException } from '@nestjs/common';
import { LlmService } from './llm.service';
import { LLM_PROVIDER } from './llm-provider.interface';
import type { LlmChatRequest } from './llm.types';

describe('LlmService', () => {
  let service: LlmService;
  const provider = {
    isConfigured: jest.fn(),
    chat: jest.fn(),
    listFreeModels: jest.fn(),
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

    it('delegates chat and forwards an opaque, stable userTag (never the raw userId)', async () => {
      provider.chat.mockResolvedValue({
        model: 'm:free',
        content: 'hi',
        finishReason: 'stop',
        usage: null,
      });

      const res = await service.chat('user-123', {
        model: 'm:free',
        messages: [{ role: 'user', content: 'yo' }],
      });
      expect(res.content).toBe('hi');

      const [first] = provider.chat.mock.calls[0] as [LlmChatRequest];
      expect(first.userTag).toBeDefined();
      expect(first.userTag).not.toBe('user-123');
      expect(first.userTag).toHaveLength(32);

      // Stable: the same userId hashes to the same tag across calls.
      await service.chat('user-123', {
        model: 'm:free',
        messages: [{ role: 'user', content: 'again' }],
      });
      const [second] = provider.chat.mock.calls[1] as [LlmChatRequest];
      expect(second.userTag).toBe(first.userTag);
    });

    it('lists models via the provider', async () => {
      provider.listFreeModels.mockResolvedValue([
        { id: 'a:free', label: 'A', contextLength: 1 },
      ]);
      const models = await service.listModels();
      expect(models).toHaveLength(1);
      expect(provider.listFreeModels).toHaveBeenCalledTimes(1);
    });
  });

  describe('when not configured (unset key) — fails closed with 503', () => {
    beforeEach(() => provider.isConfigured.mockReturnValue(false));

    it('chat throws ServiceUnavailable and never calls the provider', async () => {
      await expect(
        service.chat('u', {
          model: 'm',
          messages: [{ role: 'user', content: 'x' }],
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(provider.chat).not.toHaveBeenCalled();
    });

    it('listModels throws ServiceUnavailable', async () => {
      await expect(service.listModels()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(provider.listFreeModels).not.toHaveBeenCalled();
    });
  });
});
