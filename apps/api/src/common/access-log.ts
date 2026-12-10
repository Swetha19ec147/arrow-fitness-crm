import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import type { AuthedRequest } from './auth';

/**
 * API access log: one JSON line per request in ACCESS_LOG_DIR/access-YYYY-MM-DD.jsonl.
 * Only who, when and what (never request bodies or search words). Files older than a year are deleted.
 */
export interface AccessLogLine {
  t: string;
  ip: string;
  method: string;
  path: string;
  status: number;
  ms: number;
  user: string | null;
}

export const KEEP_DAYS = 365;

export function accessLogLine(req: AuthedRequest, status: number, ms: number, now = new Date()): AccessLogLine {
  return {
    t: now.toISOString(),
    ip: req.ip ?? '',
    method: req.method,
    path: (req.originalUrl ?? req.url).split('?')[0].slice(0, 300),
    status,
    ms: Math.round(ms),
    user: req.auth?.userId ?? null,
  };
}

const fileFor = (dir: string, day: string) => join(dir, `access-${day}.jsonl`);

/** Express middleware that appends one line per finished request. Does nothing when ACCESS_LOG_DIR is empty. */
export function accessLogMiddleware() {
  const dir = config().ACCESS_LOG_DIR;
  if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
  return (req: Request, res: Response, next: NextFunction) => {
    if (!dir) return next();
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const now = new Date();
      try {
        appendFileSync(fileFor(dir, now.toISOString().slice(0, 10)), `${JSON.stringify(accessLogLine(req as AuthedRequest, res.statusCode, ms, now))}\n`);
      } catch {
        // Logging must never break a request.
      }
    });
    next();
  };
}

/** Nightly: delete log files older than a year. */
export function pruneAccessLogs(now = new Date()) {
  const dir = config().ACCESS_LOG_DIR;
  if (!dir || !existsSync(dir)) return { removed: 0 };
  let removed = 0;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (/^access-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && now.getTime() - statSync(full).mtimeMs > KEEP_DAYS * 86_400_000) {
      unlinkSync(full);
      removed++;
    }
  }
  return { removed };
}
