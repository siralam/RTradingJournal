import type Redis from 'ioredis';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { ResilientThrottlerStorage } from './resilient-throttler-storage';
import { RedisService } from './redis.service';

jest.mock('@nest-lab/throttler-storage-redis', () => ({
  ThrottlerStorageRedisService: jest.fn(),
}));

const MockedRedisStorage = ThrottlerStorageRedisService as jest.MockedClass<
  typeof ThrottlerStorageRedisService
>;

const REDIS_RECORD = {
  totalHits: 3,
  timeToExpire: 42,
  isBlocked: false,
  timeToBlockExpire: 0,
};

function makeRedisService(opts: {
  client: Redis | null;
  isAvailable: boolean;
}): RedisService {
  return {
    nativeClient: opts.client,
    isAvailable: opts.isAvailable,
  } as unknown as RedisService;
}

describe('ResilientThrottlerStorage', () => {
  let redisIncrement: jest.Mock;
  let storage: ResilientThrottlerStorage | undefined;

  beforeEach(() => {
    redisIncrement = jest.fn().mockResolvedValue(REDIS_RECORD);
    MockedRedisStorage.mockImplementation(
      () =>
        ({
          increment: redisIncrement,
        }) as unknown as ThrottlerStorageRedisService,
    );
  });

  afterEach(() => {
    // Clears the in-memory storage's pending setTimeout handles.
    storage?.onApplicationShutdown();
    storage = undefined;
    jest.clearAllMocks();
  });

  const increment = () => storage!.increment('user-ip', 60_000, 10, 0, 'short');

  it('uses Redis storage when the client exists and is ready', async () => {
    const client = {} as Redis;
    storage = new ResilientThrottlerStorage(
      makeRedisService({ client, isAvailable: true }),
    );

    const record = await increment();

    expect(MockedRedisStorage).toHaveBeenCalledWith(client);
    // The opaque tracker hash is namespaced so throttler counters are
    // identifiable among the cache keys sharing the Redis DB.
    expect(redisIncrement).toHaveBeenCalledWith(
      'throttle:user-ip',
      60_000,
      10,
      0,
      'short',
    );
    expect(record).toEqual(REDIS_RECORD);
  });

  it('never constructs the Redis storage when REDIS_URL is unset (null client)', async () => {
    storage = new ResilientThrottlerStorage(
      makeRedisService({ client: null, isAvailable: false }),
    );

    const record = await increment();

    expect(MockedRedisStorage).not.toHaveBeenCalled();
    // In-memory storage counted the hit.
    expect(record.totalHits).toBe(1);
    expect(record.isBlocked).toBe(false);
  });

  it('falls back to in-memory while the connection is not ready', async () => {
    storage = new ResilientThrottlerStorage(
      makeRedisService({ client: {} as Redis, isAvailable: false }),
    );

    const record = await increment();

    expect(redisIncrement).not.toHaveBeenCalled();
    expect(record.totalHits).toBe(1);
  });

  it('falls back to in-memory when the Redis increment throws', async () => {
    redisIncrement.mockRejectedValue(new Error('connection reset'));
    storage = new ResilientThrottlerStorage(
      makeRedisService({ client: {} as Redis, isAvailable: true }),
    );

    const first = await increment();
    const second = await increment();

    expect(redisIncrement).toHaveBeenCalledTimes(2);
    // Both hits landed on the SAME in-memory counter — limits still enforced
    // per instance during the outage, and the guard never sees the error.
    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
  });

  it('returns to the Redis path once increments succeed again (per-call recovery)', async () => {
    redisIncrement
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValue(REDIS_RECORD);
    storage = new ResilientThrottlerStorage(
      makeRedisService({ client: {} as Redis, isAvailable: true }),
    );

    const duringOutage = await increment();
    const afterRecovery = await increment();

    // First call fell back to memory; second call reached Redis again —
    // the store decision is re-evaluated on every call, never latched.
    expect(duringOutage.totalHits).toBe(1);
    expect(afterRecovery).toEqual(REDIS_RECORD);
    expect(redisIncrement).toHaveBeenCalledTimes(2);
  });

  it('forwards onApplicationShutdown to the in-memory storage', () => {
    // The memory storage is constructed manually, so Nest never calls its
    // lifecycle hook — the wrapper must forward it to clear per-hit timers.
    const shutdownSpy = jest.spyOn(
      ThrottlerStorageService.prototype,
      'onApplicationShutdown',
    );
    storage = new ResilientThrottlerStorage(
      makeRedisService({ client: null, isAvailable: false }),
    );

    storage.onApplicationShutdown();

    expect(shutdownSpy).toHaveBeenCalledTimes(1);
    shutdownSpy.mockRestore();
  });
});
