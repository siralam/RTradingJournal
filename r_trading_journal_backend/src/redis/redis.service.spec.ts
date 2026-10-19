import { ConfigService } from '@nestjs/config';
import { RedisService } from './redis.service';

describe('RedisService.mgetOrThrow', () => {
  /** A service with no REDIS_URL (no connection is opened), optionally given
   * a fake client that reports itself ready. */
  const build = (client?: { status: string; mget: jest.Mock }) => {
    const svc = new RedisService({
      get: () => undefined,
    } as unknown as ConfigService);
    if (client) (svc as unknown as { client: unknown }).client = client;
    return svc;
  };

  it('throws when Redis is not configured or not connected', async () => {
    await expect(build().mgetOrThrow(['a'])).rejects.toThrow(
      'Redis is not available',
    );
  });

  it('passes a command error through instead of answering all-null', async () => {
    const svc = build({
      status: 'ready',
      mget: jest.fn().mockRejectedValue(new Error('READONLY')),
    });
    await expect(svc.mgetOrThrow(['a'])).rejects.toThrow('READONLY');
    // The lenient variant still swallows it.
    jest
      .spyOn(
        (svc as unknown as { logger: { error: jest.Mock } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
    await expect(svc.mget(['a'])).resolves.toEqual([null]);
  });

  it('returns real misses as null', async () => {
    const svc = build({
      status: 'ready',
      mget: jest.fn().mockResolvedValue(['x', null]),
    });
    await expect(svc.mgetOrThrow(['a', 'b'])).resolves.toEqual(['x', null]);
  });
});
