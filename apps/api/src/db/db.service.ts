import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, types } from 'pg';
import { config } from '../config';

// Keep DATE columns as 'YYYY-MM-DD' strings; turning them into JS Dates shifts the day across time zones.
types.setTypeParser(types.builtins.DATE, (value) => value);

const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

export function camelRow<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[toCamel(k)] = v;
  return out as T;
}

/** Runs a query and returns rows with camelCase keys. */
export async function q<T = Record<string, unknown>>(
  client: PoolClient | Pool,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await client.query(sql, params);
  return res.rows.map((r) => camelRow<T>(r));
}

export async function one<T = Record<string, unknown>>(
  client: PoolClient | Pool,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await q<T>(client, sql, params);
  return rows[0] ?? null;
}

@Injectable()
export class DbService implements OnModuleDestroy {
  /** App role: Row-Level Security applies. */
  readonly app = new Pool({ connectionString: config().DATABASE_URL, max: 20 });
  /** Owner role: bypasses RLS. Only for sign-up, webhooks, auth lookups and background jobs. */
  readonly admin = new Pool({ connectionString: config().DATABASE_ADMIN_URL, max: 5 });

  /** Runs fn in a transaction that can only see rows of one business. */
  async withBusiness<T>(businessId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.app.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.business_id', $1, true)`, [businessId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Like withBusiness, but for a logged-in person. For a trainer it also sets app.trainer_id, which switches on the
   * database's own rule: only members currently assigned to that trainer are visible, and money tables are closed.
   * Use this in every route a trainer can reach, so the limit does not depend on each query remembering a filter.
   */
  async withAuth<T>(auth: { businessId: string; role: string; userId: string; contactId?: string }, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.app.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.business_id', $1, true)`, [auth.businessId]);
      if (auth.role === 'trainer') await client.query(`SELECT set_config('app.trainer_id', $1, true)`, [auth.userId]);
      // A member login sees only its own rows, and no gym-wide tables at all (see migration 017).
      if (auth.role === 'client') {
        if (!auth.contactId) throw new Error('A member login has no member attached.');
        await client.query(`SELECT set_config('app.member_id', $1, true)`, [auth.contactId]);
      }
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** Owner-role transaction (no RLS). */
  async adminTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.admin.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await Promise.all([this.app.end(), this.admin.end()]);
  }
}
