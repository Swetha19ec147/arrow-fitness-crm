import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { config } from '../config';

/** Redis keeps rate-limit counters, login lockouts and the job-health numbers. */
@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client = new Redis(config().REDIS_URL, { maxRetriesPerRequest: null });

  async cached<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
    const hit = await this.client.get(key);
    if (hit) return JSON.parse(hit) as T;
    const value = await load();
    await this.client.set(key, JSON.stringify(value), 'EX', ttlSec);
    return value;
  }

  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }
}
