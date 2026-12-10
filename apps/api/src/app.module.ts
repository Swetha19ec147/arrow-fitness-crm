import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, Headers, Module, NotFoundException, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { Response } from 'express';
import { AuthGuard, Public, RateLimitGuard } from './common/auth';
import { CommonModule } from './common/common.module';
import { MonitorService } from './common/monitor';
import { RedisService } from './common/services';
import { ErrorFilter } from './common/util';
import { config } from './config';
import { DbService } from './db/db.service';
import { JobsService, jobsRunInApi, SCHEDULES } from './jobs/jobs.service';
import { AuthModule } from './modules/auth.module';
import { GymModule } from './modules/gym.module';
import { DeskModule } from './modules/desk.module';
import { CareModule } from './modules/care.module';
import { PortalModule } from './modules/portal.module';
import { AdminModule } from './modules/admin.module';

interface CheckResult {
  ok: boolean;
  ms: number;
  error?: string;
  skipped?: string;
  [detail: string]: unknown;
}

/** Runs one check with a time limit, so a stuck service shows up as "failed" instead of hanging the health page. */
async function check(run: () => Promise<Record<string, unknown>>, limitMs = 3000): Promise<CheckResult> {
  const start = Date.now();
  try {
    const detail = await Promise.race([
      run(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no answer in ${limitMs} ms`)), limitMs)),
    ]);
    return { ok: true, ms: Date.now() - start, ...detail };
  } catch (err) {
    return { ok: false, ms: Date.now() - start, error: (err as Error).message.slice(0, 160) };
  }
}

@Controller('health')
class HealthController {
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly monitor: MonitorService,
  ) {}

  /** Is the API up, with its database and Redis? One cheap call: for the uptime monitor (answers 503 when not). */
  @Get()
  @Public()
  async health() {
    try {
      await this.db.admin.query('SELECT 1');
      await this.redis.client.ping();
      return { ok: true };
    } catch {
      throw new ServiceUnavailableException({ ok: false });
    }
  }

  /**
   * The deeper check, for a second monitor: database, Redis and the scheduled jobs, each with its own answer
   * time. Answers 503 if anything is wrong. Shows no customer data.
   */
  @Get('ready')
  @Public()
  async ready(@Res({ passthrough: true }) res: Response) {
    const [database, redis, jobs] = await Promise.all([
      check(async () => {
        await this.db.admin.query('SELECT 1');
        return { pool: { total: this.db.app.totalCount, idle: this.db.app.idleCount, waiting: this.db.app.waitingCount } };
      }),
      check(async () => {
        await this.redis.client.ping();
        const memory = /used_memory:(\d+)/.exec(await this.redis.client.info('memory'))?.[1];
        return { usedMB: memory ? Math.round(Number(memory) / 1_048_576) : undefined };
      }),
      check(async () => {
        const health = await this.monitor.jobsHealth(SCHEDULES);
        if (!health.ok) throw new Error(JSON.stringify({ late: health.late, failedLastHour: health.failedLastHour, lastFailure: health.lastFailure }).slice(0, 400));
        return { ...health };
      }),
    ]);
    const ok = database.ok && redis.ok && jobs.ok;
    if (!ok) {
      res.status(503);
      void this.monitor.alert(
        'not-ready',
        `Health check failing: ${Object.entries({ database, redis, jobs })
          .filter(([, c]) => !c.ok)
          .map(([name, c]) => `${name}: ${c.error}`)
          .join('; ')}`,
      );
    }
    // Public page: only yes/no per part. Details and error text are on /health/metrics (needs the token).
    return { ok, checks: { database: { ok: database.ok }, redis: { ok: redis.ok }, jobs: { ok: jobs.ok } } };
  }

  /**
   * Numbers for a dashboard or a quick look: answer time (p50/p95/p99, in ms) and error rate over the last 5 and 60 minutes,
   * job health, memory. Needs the METRICS_TOKEN secret in the x-metrics-token header; without a token set it does not exist.
   */
  @Get('metrics')
  @Public()
  async metrics(@Headers('x-metrics-token') token: string | undefined) {
    const expected = config().METRICS_TOKEN;
    if (!expected) throw new NotFoundException();
    const given = Buffer.from(token ?? '');
    const want = Buffer.from(expected);
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw new UnauthorizedException();
    const memory = process.memoryUsage();
    return {
      at: new Date().toISOString(),
      uptimeSeconds: Math.round((Date.now() - this.monitor.startedAt) / 1000),
      memoryMB: { rss: Math.round(memory.rss / 1_048_576), heapUsed: Math.round(memory.heapUsed / 1_048_576) },
      requests: this.monitor.requestStats(),
      database: { total: this.db.app.totalCount, idle: this.db.app.idleCount, waiting: this.db.app.waitingCount },
      jobs: await this.monitor.jobsHealth(SCHEDULES),
    };
  }
}

@Module({
  imports: [CommonModule, AuthModule, GymModule, DeskModule, CareModule, PortalModule, AdminModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
    ...(jobsRunInApi() ? [JobsService] : []),
  ],
})
export class AppModule {}
