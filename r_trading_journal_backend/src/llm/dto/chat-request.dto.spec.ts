import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChatRequestDto } from './chat-request.dto';
import { MAX_CHAT_CONTENT_CHARS, MAX_CHAT_MESSAGES } from '../llm.constants';

async function errorCount(payload: Record<string, unknown>): Promise<number> {
  const dto = plainToInstance(ChatRequestDto, payload);
  return (await validate(dto)).length;
}

const validBase = (): Record<string, unknown> => ({
  model: 'meta-llama/llama-3.3-70b-instruct:free',
  messages: [{ role: 'user', content: 'hello' }],
});

describe('ChatRequestDto validation', () => {
  it('accepts a well-formed request', async () => {
    expect(await errorCount(validBase())).toBe(0);
  });

  it('rejects an out-of-enum role', async () => {
    const p = validBase();
    p.messages = [{ role: 'tool', content: 'x' }];
    expect(await errorCount(p)).toBeGreaterThan(0);
  });

  it('rejects empty messages', async () => {
    const p = validBase();
    p.messages = [];
    expect(await errorCount(p)).toBeGreaterThan(0);
  });

  it('rejects more than the message cap', async () => {
    const p = validBase();
    p.messages = Array.from({ length: MAX_CHAT_MESSAGES + 1 }, () => ({
      role: 'user',
      content: 'x',
    }));
    expect(await errorCount(p)).toBeGreaterThan(0);
  });

  it('rejects empty message content', async () => {
    const p = validBase();
    p.messages = [{ role: 'user', content: '' }];
    expect(await errorCount(p)).toBeGreaterThan(0);
  });

  it('rejects over-long message content', async () => {
    const p = validBase();
    p.messages = [
      { role: 'user', content: 'a'.repeat(MAX_CHAT_CONTENT_CHARS + 1) },
    ];
    expect(await errorCount(p)).toBeGreaterThan(0);
  });

  it('rejects a missing/empty model', async () => {
    const p = validBase();
    p.model = '';
    expect(await errorCount(p)).toBeGreaterThan(0);
    const p2 = validBase();
    delete p2.model;
    expect(await errorCount(p2)).toBeGreaterThan(0);
  });
});
