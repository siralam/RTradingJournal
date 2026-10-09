import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis | null;

  constructor(private configService: ConfigService) {
    const redisUrl = this.configService.get<string>('REDIS_URL');
    if (!redisUrl) {
      this.logger.warn(
        'REDIS_URL not configured - Redis caching will be disabled',
      );
      this.client = null;
      return;
    }

    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      // Reconnect FOREVER with capped backoff. Returning null here would END
      // the connection permanently — observed 2026-07-06: a redis-container
      // restart outlasted the former 3-attempt (~1.2s) budget, leaving the
      // api cache-dead until a manual restart (every GET null → prices
      // frozen, NAV degraded to cash-only; every fetched price's SET no-oped,
      // so each read re-primed upstream and burned the Finnhub live lane).
      // Individual commands still fail fast while down (maxRetriesPerRequest
      // + the isAvailable guard); only the CONNECTION must never give up.
      retryStrategy: (times) => Math.min(times * 200, 5_000),
      lazyConnect: true,
    });

    this.client.on('error', (err) => {
      this.logger.error('Redis connection error:', err.message);
    });

    this.client.on('connect', () => {
      this.logger.log('Connected to Redis');
    });

    this.client
      .connect()
      .catch((err: Error) =>
        this.logger.error('Failed to connect to Redis:', err.message),
      );
  }

  // onApplicationShutdown, NOT onModuleDestroy: destroy hooks run before
  // the HTTP server closes, so quitting there would break in-flight
  // requests during the shutdown drain. This hook runs after the drain.
  async onApplicationShutdown() {
    if (this.client) {
      await this.client.quit();
    }
  }

  get isAvailable(): boolean {
    return this.client !== null && this.client.status === 'ready';
  }

  /**
   * Raw ioredis connection for infrastructure adapters that need direct
   * client access (currently only the throttler's Redis storage). `null`
   * when REDIS_URL is not configured. Callers must handle unavailability
   * themselves — check `isAvailable` before commands and catch command
   * errors — and must never close the connection (this service owns its
   * lifecycle).
   */
  get nativeClient(): Redis | null {
    return this.client;
  }

  async get(key: string): Promise<string | null> {
    if (!this.isAvailable) return null;
    try {
      return await this.client!.get(key);
    } catch (err) {
      this.logger.error(`Redis GET error for key "${key}":`, err);
      return null;
    }
  }

  /**
   * Batched GET. Returns one entry per input key (null for a miss or any
   * error), preserving order. One round-trip instead of N — use this when
   * resolving many keys in a hot read path. Unavailable Redis → all-null.
   */
  async mget(keys: string[]): Promise<(string | null)[]> {
    if (!this.isAvailable || keys.length === 0) return keys.map(() => null);
    try {
      return await this.client!.mget(keys);
    } catch (err) {
      this.logger.error(`Redis MGET error for ${keys.length} keys:`, err);
      return keys.map(() => null);
    }
  }

  /**
   * Batched GET that THROWS when Redis is unavailable or the command fails,
   * instead of answering all-null like `mget`. For a caller that must tell
   * "these keys do not exist" apart from "the read failed" — the stale-price
   * alarm (ADR-82) would otherwise read a failed read as "every price is
   * missing" and email every listing as stale.
   */
  async mgetOrThrow(keys: string[]): Promise<(string | null)[]> {
    if (!this.isAvailable) throw new Error('Redis is not available');
    if (keys.length === 0) return [];
    return this.client!.mget(keys);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.isAvailable) return;
    try {
      if (ttlSeconds) {
        await this.client!.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client!.set(key, value);
      }
    } catch (err) {
      this.logger.error(`Redis SET error for key "${key}":`, err);
    }
  }

  /**
   * Delete keys. Best effort like every other method here: unavailable Redis
   * or a command error deletes nothing and is logged, never thrown.
   */
  async del(keys: string[]): Promise<void> {
    if (!this.isAvailable || keys.length === 0) return;
    try {
      await this.client!.del(...keys);
    } catch (err) {
      this.logger.error(`Redis DEL error for ${keys.length} keys:`, err);
    }
  }

  /**
   * Whether ANY key matching `pattern` currently exists. Uses a non-blocking
   * cursor SCAN, short-circuiting on the first match, so it stays cheap even on a
   * large keyspace (never the blocking `KEYS`). Used for cold-start detection
   * ("is this cache namespace warm?"). Unavailable Redis → false.
   */
  async hasKeyMatching(pattern: string): Promise<boolean> {
    if (!this.isAvailable) return false;
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.client!.scan(
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          100,
        );
        if (keys.length > 0) return true;
        cursor = next;
      } while (cursor !== '0');
      return false;
    } catch (err) {
      this.logger.error(`Redis SCAN error for pattern "${pattern}":`, err);
      return false;
    }
  }

  /**
   * Pipelined multi-SET (one round-trip instead of N) with an optional per-entry
   * TTL. Best-effort: a pipeline-level failure is logged, not thrown. Unavailable
   * Redis → no-op. Use for bulk cache warming, not hot-path single writes.
   *
   * `opts.onlyIfAbsent` adds `NX` — each key is written only if it does not
   * already exist. Use it for cache warming that must never clobber a value
   * written concurrently by the live path.
   */
  async setMany(
    entries: { key: string; value: string; ttlSeconds?: number }[],
    opts?: { onlyIfAbsent?: boolean },
  ): Promise<void> {
    if (!this.isAvailable || entries.length === 0) return;
    const nx = opts?.onlyIfAbsent === true;
    try {
      const pipeline = this.client!.pipeline();
      for (const e of entries) {
        if (e.ttlSeconds) {
          if (nx) pipeline.set(e.key, e.value, 'EX', e.ttlSeconds, 'NX');
          else pipeline.set(e.key, e.value, 'EX', e.ttlSeconds);
        } else {
          if (nx) pipeline.set(e.key, e.value, 'NX');
          else pipeline.set(e.key, e.value);
        }
      }
      await pipeline.exec();
    } catch (err) {
      this.logger.error(
        `Redis pipeline SET error for ${entries.length} keys:`,
        err,
      );
    }
  }
}
