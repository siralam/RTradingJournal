import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { RedisService } from './redis.service';

// Not exported from the @nestjs/throttler package root, so derive it from the
// storage interface instead of deep-importing from dist/.
type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

/**
 * Throttler storage that counts hits in Redis so rate limits survive api
 * restarts (a deploy must not hand an attacker a fresh budget against
 * /auth/login) and stay correct across multiple api instances, each of which
 * would otherwise keep its own in-process counter.
 *
 * Redis-unavailable behavior (owner's explicit choice): fall back to the
 * built-in in-memory storage rather than fail closed (a Redis flap would lock
 * everyone out of login) or fail open (an attacker who can degrade Redis
 * would get an unlimited credential-stuffing window). Degraded mode still
 * enforces per-instance limits — exactly today's single-instance baseline,
 * never worse. Accepted residuals: counters restart when availability flips
 * (Redis and memory don't share state), and multi-instance limits multiply
 * per instance while degraded.
 *
 * The Redis path delegates to @nest-lab/throttler-storage-redis, whose
 * increment() runs one atomic Lua script — race-free across instances. It is
 * handed the shared RedisService connection and never closes it (the adapter
 * only disconnects connections it created itself; RedisService owns this
 * one's lifecycle).
 *
 * Accepted residual: the store is chosen per call and never latched, so an
 * attacker who can push Redis into its timeout envelope gets a fresh counter
 * window on each flip. Accepted, because the alternative on the login surface
 * is a fail-closed lockout; each store still enforces its own limit at all
 * times. Rejected: hand-rolled Lua (the adapter already owns the atomicity
 * and block-window logic); a second Redis connection (nothing gained; the
 * shared one fails fast into the fallback). Counters (`throttle:*`) may be
 * evicted by the Redis maxmemory policy; that only ends one window early.
 */
@Injectable()
export class ResilientThrottlerStorage
  implements ThrottlerStorage, OnApplicationShutdown
{
  private readonly logger = new Logger(ResilientThrottlerStorage.name);
  private readonly redisStorage: ThrottlerStorageRedisService | null;
  private readonly memoryStorage = new ThrottlerStorageService();

  constructor(private readonly redisService: RedisService) {
    const client = redisService.nativeClient;
    this.redisStorage = client
      ? new ThrottlerStorageRedisService(client)
      : null;
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    // Namespace the opaque tracker hash so throttler counters are
    // identifiable among the cache keys sharing the Redis DB (SCAN/ops);
    // no functional effect.
    const namespacedKey = `throttle:${key}`;
    if (this.redisStorage && this.redisService.isAvailable) {
      try {
        return await this.redisStorage.increment(
          namespacedKey,
          ttl,
          limit,
          blockDuration,
          throttlerName,
        );
      } catch (err) {
        this.logger.warn(
          `Redis throttler increment failed, falling back to in-memory: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return this.memoryStorage.increment(
      namespacedKey,
      ttl,
      limit,
      blockDuration,
      throttlerName,
    );
  }

  // The in-memory storage schedules setTimeout callbacks per hit; since we
  // construct it manually Nest won't call its lifecycle hook, so forward the
  // shutdown to clear them. The Redis storage needs no teardown here — the
  // shared connection is quit by RedisService.onApplicationShutdown.
  onApplicationShutdown(): void {
    this.memoryStorage.onApplicationShutdown();
  }
}
