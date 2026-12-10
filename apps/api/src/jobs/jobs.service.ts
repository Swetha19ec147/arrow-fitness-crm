import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Job, Queue, Worker } from 'bullmq';
import { config } from '../config';
import { pruneAccessLogs } from '../common/access-log';
import { MonitorService } from '../common/monitor';
import { RedisService } from '../common/services';

const QUEUE = 'arrow-jobs';

/** Every scheduled job: name -> when it runs (cron in the gym's time zone, or every N ms). */
export const SCHEDULES: Record<string, { pattern?: string; every?: number }> = {
  /** Pings HEARTBEAT_URL: when these pings stop, the outside service tells us the worker (or Redis) is down. */
  heartbeat: { every: 5 * 60_000 },
  // WhatsApp reminders are never scheduled: staff press Send on each member.
  'prune-access-logs': { pattern: '30 0 * * *' },
};

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly monitor: MonitorService,
  ) {}

  async onApplicationBootstrap() {
    const connection = this.redis.client;
    this.queue = new Queue(QUEUE, { connection });
    for (const [name, schedule] of Object.entries(SCHEDULES)) {
      await this.queue.upsertJobScheduler(
        name,
        schedule.pattern ? { pattern: schedule.pattern, tz: config().GYM_TIMEZONE } : { every: schedule.every! },
        { name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
      );
    }
    // Earlier versions scheduled automatic reminders; remove those from Redis so they stop for good.
    for (const old of ['renewal-alerts', 'send-reminders']) await this.queue.removeJobScheduler(old);
    this.worker = new Worker(
      QUEUE,
      async (job) => {
        const start = Date.now();
        const result = await this.run(job);
        await this.monitor.jobOk(job.name, Date.now() - start);
        return result;
      },
      { connection: connection.duplicate(), concurrency: 2 },
    );
    this.worker.on('failed', (job, err) => {
      this.logger.error(`Job ${job?.name} failed: ${err.message}`);
      if (job) void this.monitor.jobFailed(job.name, err.message);
    });
    this.logger.log(`Worker started with ${Object.keys(SCHEDULES).length} scheduled jobs`);
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
  }

  private async run(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'heartbeat':
        return this.monitor.heartbeat();
      case 'prune-access-logs':
        return pruneAccessLogs();
      default:
        this.logger.warn(`Unknown job ${job.name}`);
        return undefined;
    }
  }
}
