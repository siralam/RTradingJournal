import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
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
      retryStrategy(times) {
        if (times > 3) return null;
        return Math.min(times * 200, 2000);
      },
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

  async onModuleDestroy() {
    if (this.client) {
      await this.client.quit();
    }
  }

  get isAvailable(): boolean {
    return this.client !== null && this.client.status === 'ready';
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
}
