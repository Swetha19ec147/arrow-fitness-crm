import { existsSync } from 'node:fs';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  /** Addresses of the web app that may call this API, comma separated. */
  WEB_ORIGINS: z.string().default('http://localhost:3000'),
  WEB_URL: z.string().url().default('http://localhost:3000'),
  /** Proxies in front of the API whose visitor IP is trusted: a hop count (1) or a list such as "loopback, uniquelocal". */
  TRUST_PROXY: z.string().default('loopback, uniquelocal'),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  /** Signs login tokens. Long and random (at least 32 characters). Changing it logs everyone out. */
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  /** How long a login lasts, in hours. */
  SESSION_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  /** The gym's own time zone, used for "today" in reports and reminders. */
  GYM_TIMEZONE: z.string().default('Asia/Kolkata'),
  /**
   * WhatsApp Business Cloud API. All three are needed to send; with any missing the reminders are still
   * queued and listed, marked "not sent: WhatsApp is not connected". The token stays on the server.
   */
  WHATSAPP_TOKEN: z.string().optional().default(''),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(''),
  /** Name of the approved message template used for renewal alerts (business-initiated messages need one). */
  WHATSAPP_TEMPLATE: z.string().optional().default(''),
  WHATSAPP_TEMPLATE_LANG: z.string().default('en'),
  WHATSAPP_API_VERSION: z.string().default('v21.0'),
  /** Folder for the daily API access log. Empty = none (local development only). */
  ACCESS_LOG_DIR: z.string().optional().default(''),
  /** Push messages go here when something breaks (Slack, Discord, ntfy, ...). Empty = off. */
  ALERT_WEBHOOK_URL: z.union([z.literal(''), z.string().url()]).optional().default(''),
  /** A "dead man's switch" address the worker pings every 5 minutes. Empty = off. */
  HEARTBEAT_URL: z.union([z.literal(''), z.string().url()]).optional().default(''),
  /** Secret for GET /api/v1/health/metrics (header x-metrics-token). Empty = that page does not exist. */
  METRICS_TOKEN: z.union([z.literal(''), z.string().min(16, 'METRICS_TOKEN must be at least 16 characters')]).optional().default(''),
});

export type Config = z.infer<typeof schema>;

let cached: Config | null = null;

export function config(): Config {
  if (cached) return cached;
  // Local development reads apps/api/.env; in production the variables come from Docker.
  if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment variables:\n${problems}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    const d = parsed.data;
    const problems = [
      !d.ACCESS_LOG_DIR && 'ACCESS_LOG_DIR is required in production',
      !d.WEB_URL.startsWith('https://') && 'WEB_URL must use https:// in production',
      d.WEB_ORIGINS.split(',').some((o) => !o.trim().startsWith('https://')) && 'WEB_ORIGINS must all use https:// in production',
      /change-me|example|secret/i.test(d.JWT_SECRET) && 'JWT_SECRET must be a real random value, not the example text',
      !/sslmode=|@(postgres|pgbouncer|localhost|127\.0\.0\.1)[:/]/.test(d.DATABASE_URL) &&
        'DATABASE_URL to a remote host must set sslmode',
    ].filter(Boolean);
    if (problems.length) throw new Error(`Unsafe production settings:\n${problems.join('\n')}`);
  }
  cached = parsed.data;
  return cached;
}
