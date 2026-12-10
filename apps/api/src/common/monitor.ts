import { Injectable, Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { RedisService } from './services';

/*
 * Production monitoring without any paid service or extra library:
 *  - request speed and error rate over the last 5 and 60 minutes, for a dashboard or a quick look
 *  - which scheduled jobs ran lately and which failed
 *  - a push message (ALERT_WEBHOOK_URL) when something breaks, and a "still alive" ping (HEARTBEAT_URL) from the worker
 *
 * Nothing here records request bodies, query strings, names, phone numbers or e-mail addresses.
 */

const HOUR = 3_600_000;
/** Keeps at most this many recent requests in memory (about 5 MB). */
const MAX_SAMPLES = 100_000;
/** The same kind of alert is sent at most once in this time, and at most MAX_ALERTS_PER_HOUR in all. */
const ALERT_COOLDOWN_MS = 10 * 60_000;
const MAX_ALERTS_PER_HOUR = 30;

export interface Sample {
  t: number;
  status: number;
  ms: number;
}

export interface RequestWindow {
  requests: number;
  /** Answers with status 500 or higher: our fault. */
  serverErrors: number;
  /** serverErrors / requests, 0 to 1. */
  errorRate: number;
  /** Answers with status 400 to 499: usually the caller's fault (wrong input, not allowed, not found). */
  clientErrors: number;
  p50: number;
  p95: number;
  p99: number;
}

/** The value below which p (0 to 1) of the numbers fall. `sorted` must be in ascending order. */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

/** Summary of the requests in the last `windowMs` before `now`. */
export function summarize(samples: Sample[], now: number, windowMs: number): RequestWindow {
  const inWindow = samples.filter((s) => s.t > now - windowMs);
  const times = inWindow.map((s) => s.ms).sort((a, b) => a - b);
  const serverErrors = inWindow.filter((s) => s.status >= 500).length;
  return {
    requests: inWindow.length,
    serverErrors,
    errorRate: inWindow.length ? Math.round((serverErrors / inWindow.length) * 10_000) / 10_000 : 0,
    clientErrors: inWindow.filter((s) => s.status >= 400 && s.status < 500).length,
    p50: Math.round(percentile(times, 0.5)),
    p95: Math.round(percentile(times, 0.95)),
    p99: Math.round(percentile(times, 0.99)),
  };
}

export interface JobRun {
  at: number;
  ok: boolean;
  ms?: number;
  /** Short reason, cut to 200 characters. */
  error?: string;
}

export interface JobsHealth {
  ok: boolean;
  /** Repeating jobs that have not finished lately (the worker may be stopped or stuck). */
  late: { job: string; minutesSinceLastRun: number | null }[];
  failedLastHour: number;
  lastFailure: { job: string; at: string; error: string } | null;
}

/**
 * A job that repeats every `every` ms is late when it has not finished for three times that long (at least 5 minutes).
 * Daily jobs (cron patterns) are not checked here: a missed night is caught by the "still alive" ping instead.
 * Right after a start or deploy a job that has never run yet is fine (`neverRanIsFine`): the first runs come within minutes.
 */
export function lateJobs(schedules: Record<string, { pattern?: string; every?: number }>, runs: Record<string, JobRun>, now: number, neverRanIsFine = false) {
  const late: JobsHealth['late'] = [];
  for (const [job, schedule] of Object.entries(schedules)) {
    if (!schedule.every) continue;
    const limit = Math.max(3 * schedule.every, 5 * 60_000);
    const last = runs[job]?.at;
    if (last === undefined ? !neverRanIsFine : now - last > limit) {
      late.push({ job, minutesSinceLastRun: last === undefined ? null : Math.round((now - last) / 60_000) });
    }
  }
  return late;
}

@Injectable()
export class MonitorService {
  private readonly logger = new Logger('Monitor');
  private samples: Sample[] = [];
  private readonly lastAlertAt = new Map<string, number>();
  private alertHour = 0;
  private alertsThisHour = 0;
  readonly startedAt = Date.now();

  constructor(private readonly redis: RedisService) {}

  /** Express middleware: remembers how long each request took and how it ended. The health checks themselves are left out. */
  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const start = process.hrtime.bigint();
      res.on('finish', () => {
        if (req.originalUrl?.startsWith('/api/v1/health')) return;
        this.recordRequest(res.statusCode, Number(process.hrtime.bigint() - start) / 1e6);
      });
      next();
    };
  }

  recordRequest(status: number, ms: number, now = Date.now()) {
    this.samples.push({ t: now, status, ms });
    if (this.samples.length > MAX_SAMPLES) this.samples = this.samples.slice(-MAX_SAMPLES);
    // Drop what is older than the longest window we report, now and then.
    if (this.samples.length % 1000 === 0) this.samples = this.samples.filter((s) => s.t > now - HOUR);
  }

  requestStats(now = Date.now()) {
    return { last5min: summarize(this.samples, now, 5 * 60_000), last60min: summarize(this.samples, now, HOUR) };
  }

  /** Sends a push message to ALERT_WEBHOOK_URL (if set) and always writes it to the log. Never throws. */
  async alert(kind: string, text: string, now = Date.now()): Promise<boolean> {
    const message = `[Arrow Fitness ${config().NODE_ENV}] ${kind}: ${text}`.slice(0, 900);
    this.logger.error(`ALERT ${message}`);
    const url = config().ALERT_WEBHOOK_URL;
    if (!url) return false;
    const last = this.lastAlertAt.get(kind);
    if (last !== undefined && now - last < ALERT_COOLDOWN_MS) return false;
    const hour = Math.floor(now / HOUR);
    if (hour !== this.alertHour) {
      this.alertHour = hour;
      this.alertsThisHour = 0;
    }
    if (this.alertsThisHour >= MAX_ALERTS_PER_HOUR) return false;
    this.lastAlertAt.set(kind, now);
    this.alertsThisHour++;
    try {
      // "text" is read by Slack, Mattermost, Google Chat and ntfy-style hooks, "content" by Discord.
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: message, content: message }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) this.logger.warn(`Alert webhook answered ${res.status}`);
      return res.ok;
    } catch (err) {
      this.logger.warn(`Alert webhook failed: ${(err as Error).message}`);
      return false;
    }
  }

  /** Pings HEARTBEAT_URL (a "dead man's switch" such as healthchecks.io): when the pings stop, that service alerts you. */
  async heartbeat() {
    const url = config().HEARTBEAT_URL;
    if (!url) return { skipped: 'no HEARTBEAT_URL' };
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Heartbeat address answered ${res.status}`);
    return { pinged: true };
  }

  // ---- scheduled jobs (the worker is a separate process, so results go through Redis) ----

  async jobOk(name: string, ms: number) {
    const run: JobRun = { at: Date.now(), ok: true, ms: Math.round(ms) };
    await this.redis.client.hset('monitor:jobs', name, JSON.stringify(run)).catch(() => undefined);
  }

  async jobFailed(name: string, error: string) {
    const short = error.slice(0, 200);
    const run: JobRun = { at: Date.now(), ok: false, error: short };
    await this.redis.client.hset('monitor:jobs', name, JSON.stringify(run)).catch(() => undefined);
    await this.redis.client
      .multi()
      .lpush('monitor:job-failures', JSON.stringify({ job: name, at: Date.now(), error: short }))
      .ltrim('monitor:job-failures', 0, 99)
      .exec()
      .catch(() => undefined);
    await this.alert(`job-failed:${name}`, `Scheduled job "${name}" failed: ${short}`);
  }

  async jobsHealth(schedules: Record<string, { pattern?: string; every?: number }>, now = Date.now()): Promise<JobsHealth> {
    const raw = await this.redis.client.hgetall('monitor:jobs');
    const runs: Record<string, JobRun> = {};
    for (const [name, value] of Object.entries(raw)) {
      try {
        runs[name] = JSON.parse(value) as JobRun;
      } catch {
        // an unreadable entry counts as "never ran"
      }
    }
    // A repeating job that last FAILED is still "late" only if it also stopped running; its failures are reported separately.
    const late = lateJobs(schedules, runs, now, now - this.startedAt < 15 * 60_000);
    const failures = (await this.redis.client.lrange('monitor:job-failures', 0, 99))
      .map((v) => {
        try {
          return JSON.parse(v) as { job: string; at: number; error: string };
        } catch {
          return null;
        }
      })
      .filter((f): f is { job: string; at: number; error: string } => f !== null);
    const recent = failures.filter((f) => f.at > now - HOUR);
    const last = failures[0];
    return {
      ok: late.length === 0 && recent.length === 0,
      late,
      failedLastHour: recent.length,
      lastFailure: last ? { job: last.job, at: new Date(last.at).toISOString(), error: last.error } : null,
    };
  }
}
