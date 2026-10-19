import { Test, TestingModule } from '@nestjs/testing';
import { LlmController } from './llm.controller';
import { LlmService } from './llm.service';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import type { ChatRequestDto } from './dto';

describe('LlmController', () => {
  let controller: LlmController;
  const llmService = {
    chat: jest.fn(),
    listModels: jest.fn(),
  };

  const reqFor = (userId: string) =>
    ({ user: { id: userId } }) as AuthenticatedRequest;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [LlmController],
      providers: [{ provide: LlmService, useValue: llmService }],
    }).compile();
    controller = module.get(LlmController);
  });

  describe('chat', () => {
    it('delegates with the authenticated userId and only model+messages', async () => {
      llmService.chat.mockResolvedValue({
        model: 'm:free',
        content: 'hi',
        finishReason: 'stop',
        usage: null,
      });
      const body = {
        model: 'm:free',
        messages: [{ role: 'user', content: 'hello' }],
      } as ChatRequestDto;

      const res = await controller.chat(reqFor('user-42'), body);
      expect(res.content).toBe('hi');
      expect(llmService.chat).toHaveBeenCalledWith('user-42', {
        model: 'm:free',
        messages: [{ role: 'user', content: 'hello' }],
      });
    });

    it('does NOT forward client-supplied fields beyond model+messages (e.g. a smuggled userTag)', async () => {
      llmService.chat.mockResolvedValue({
        model: 'm:free',
        content: 'ok',
        finishReason: 'stop',
        usage: null,
      });
      // A client trying to set its own attribution tag / model-override etc.
      const hostile = {
        model: 'm:free',
        messages: [{ role: 'user', content: 'hi' }],
        userTag: 'spoofed',
        user: 'someone-else',
      } as unknown as ChatRequestDto;

      await controller.chat(reqFor('real-user'), hostile);
      const [, forwarded] = llmService.chat.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(Object.keys(forwarded).sort()).toEqual(['messages', 'model']);
      expect(forwarded).not.toHaveProperty('userTag');
      expect(forwarded).not.toHaveProperty('user');
    });
  });

  describe('listModels', () => {
    it('delegates to the service (synchronously)', () => {
      llmService.listModels.mockReturnValue([
        {
          id: 'deepseek/deepseek-v4-flash',
          label: 'DeepSeek V4 Flash',
          contextLength: 1,
        },
      ]);
      const res = controller.listModels();
      expect(res).toHaveLength(1);
      expect(llmService.listModels).toHaveBeenCalledTimes(1);
    });
  });
});
