import { ArgumentsHost, BadRequestException, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { PoolClient } from 'pg';
import { z, ZodError, ZodTypeAny } from 'zod';
import type { AuthContext } from './auth';
import { MonitorService } from './monitor';

/** Validates input with a zod schema; bad input becomes a 400 with readable messages. */
export function parse<S extends ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      code: 'INVALID_INPUT',
      message: result.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
    });
  }
  return result.data;
}

export const uuid = z.string().uuid();
/** YYYY-MM-DD that is also a real calendar day (2026-99-99 and 2026-02-30 are refused here, not by the database as a server error). */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD')
  .refine((d) => {
    const [y, m, day] = d.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, day));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
  }, 'not a real date');

export async function audit(
  client: PoolClient,
  auth: AuthContext,
  action: string,
  entity: string,
  entityId: string | null,
  data: Record<string, unknown> = {},
) {
  await client.query(
    'INSERT INTO audit_log (business_id, user_id, action, entity, entity_id, data) VALUES ($1, $2, $3, $4, $5, $6)',
    [auth.businessId, auth.userId, action, entity, entityId, JSON.stringify(data)],
  );
}

export async function addActivity(
  client: PoolClient,
  auth: AuthContext,
  contactId: string,
  kind: string,
  body: string | null,
  meta: Record<string, unknown> = {},
) {
  await client.query(
    'INSERT INTO activities (business_id, contact_id, user_id, kind, body, meta) VALUES ($1, $2, $3, $4, $5, $6)',
    [auth.businessId, contactId, auth.userId, kind, body, JSON.stringify(meta)],
  );
}

/** Turns unexpected errors into a plain 500 without leaking internals; keeps HttpException bodies. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  constructor(private readonly monitor: MonitorService) {}

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (err instanceof HttpException) {
      const body = err.getResponse();
      res.status(err.getStatus()).json(typeof body === 'string' ? { message: body } : body);
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ code: 'INVALID_INPUT', message: err.message });
      return;
    }
    const pgCode = (err as { code?: string }).code;
    if (pgCode === '23505') {
      res.status(409).json({ code: 'ALREADY_EXISTS', message: 'This already exists' });
      return;
    }
    if (pgCode === '22P02' || pgCode === '23503') {
      res.status(400).json({ code: 'INVALID_REFERENCE', message: 'Invalid or unknown id' });
      return;
    }
    this.logger.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    // Push message for the team: the route and the error text only (never the request body or who made it).
    const req = host.switchToHttp().getRequest<{ method?: string; originalUrl?: string }>();
    const route = `${req.method ?? '?'} ${(req.originalUrl ?? '').split('?')[0].slice(0, 120)}`;
    const reason = err instanceof Error ? err.message.slice(0, 160) : 'unknown error';
    void this.monitor.alert(`server-error:${route}`, `${route} failed with an unexpected error: ${reason}`);
    res.status(500).json({ code: 'SERVER_ERROR', message: 'Something went wrong. Please try again.' });
  }
}
