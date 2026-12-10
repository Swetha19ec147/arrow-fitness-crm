import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { config } from '../config';
import { pruneAccessLogs } from '../common/access-log';
import { MonitorService } from '../common/monitor';

/** Every scheduled job: name -> when it runs (daily at a time in the gym's time zone, or every N ms). */
export const SCHEDULES: Record<string, { pattern?: string; every?: number }> = {
  /** Pings HEARTBEAT_URL: when these pings stop, the outside service tells us the API is down. */
  heartbeat: { every: 5 * 60_000 },
  // WhatsApp reminders are never scheduled: staff press Send on each member.
  'prune-access-logs': { pattern: '30 0 * * *' },
};

/** Set RUN_JOBS_IN_API=true to run the jobs inside the API process (one-service hosting such as Render's free plan). */
export const jobsRunInApi = () => process.env.RUN_JOBS_IN_API === 'true';

const DAILY_AT_MINUTES = 30; // 00:30 gym time

/** The gym-local date (YYYY-MM-DD) and minutes since midnight. */
function gymClock(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Runs the repeating jobs on in-process timers. Results go to Redis through MonitorService, as before. */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private timers: NodeJS.Timeout[] = [];
  private lastPruneDay = '';

  constructor(private readonly monitor: MonitorService) {}

  onApplicationBootstrap() {
    const every = (ms: number, task: () => void) => this.timers.push(setInterval(task, ms).unref());
    every(SCHEDULES.heartbeat.every!, () => void this.track('heartbeat', () => this.monitor.heartbeat()));
    every(5 * 60_000, () => void this.pruneIfDue());
    this.timers.push(setTimeout(() => void this.track('heartbeat', () => this.monitor.heartbeat()), 30_000).unref());
    this.logger.log(`Scheduled jobs started: ${Object.keys(SCHEDULES).join(', ')}`);
  }

  onModuleDestroy() {
    this.timers.forEach((t) => clearTimeout(t));
  }

  /** The nightly cleanup runs once per gym day, at the first check after 00:30. */
  private async pruneIfDue(now = new Date()) {
    const { day, minutes } = gymClock(now, config().GYM_TIMEZONE);
    if (minutes < DAILY_AT_MINUTES || this.lastPruneDay === day) return;
    this.lastPruneDay = day;
    await this.track('prune-access-logs', async () => pruneAccessLogs(now));
  }

  /** Runs one job and records how it went, so the health page can tell when a job fails or stops. */
  private async track(name: string, run: () => Promise<unknown>) {
    const start = Date.now();
    try {
      await run();
      await this.monitor.jobOk(name, Date.now() - start);
    } catch (err) {
      const message = (err as Error).message;
      this.logger.error(`Job ${name} failed: ${message}`);
      await this.monitor.jobFailed(name, message);
    }
  }
}
