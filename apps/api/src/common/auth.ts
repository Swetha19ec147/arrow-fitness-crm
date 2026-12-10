import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { config } from '../config';
import { DbService, one } from '../db/db.service';
import { verifyToken } from './password';
import { RedisService } from './services';

/** owner: the gym owner. reception: front desk. trainer: sees only assigned members. */
export type Role = 'owner' | 'reception' | 'trainer' | 'client';

export interface AuthContext {
  userId: string;
  businessId: string;
  role: Role;
  email: string;
  name: string;
  /** Only for a member login ('client'): the member's own contact row. */
  contactId?: string;
}

export type AuthedRequest = Request & { auth?: AuthContext };

const PUBLIC = 'arrow:public';
const ROLES = 'arrow:roles';
const RATE_LIMIT = 'arrow:rate-limit';

/** No login needed (the login page itself, health checks). */
export const Public = () => SetMetadata(PUBLIC, true);

/**
 * Who may call this route. A route with no @Roles is for the owner and reception only: a trainer is refused
 * everywhere unless a route lists 'trainer' on purpose. This default is what keeps trainers out of money,
 * reports and settings even if a new route is added and someone forgets to restrict it.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
export const OwnerOnly = () => Roles('owner');
export const RateLimit = (limit: number, windowSec: number) => SetMetadata(RATE_LIMIT, { limit, windowSec });

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!auth) throw new UnauthorizedException();
  return auth;
});

interface UserRow {
  id: string;
  businessId: string;
  role: Role;
  email: string;
  name: string;
  tokenVersion: number;
  contactId: string | null;
}

/** Roles a route allows when it says nothing. */
export const DEFAULT_ROLES: Role[] = ['owner', 'reception'];

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
  ) {}

  private meta<T>(ctx: ExecutionContext, key: string): T | undefined {
    return this.reflector.getAllAndOverride<T>(key, [ctx.getHandler(), ctx.getClass()]);
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.meta<boolean>(ctx, PUBLIC)) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new UnauthorizedException({ code: 'NOT_LOGGED_IN', message: 'Please log in' });
    const claims = verifyToken(config().JWT_SECRET, token);
    if (!claims) throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Your session has expired. Please log in again.' });

    // The person is looked up on every request, so removing someone or changing their password takes effect at once.
    const user = await one<UserRow>(
      this.db.admin,
      `SELECT id, business_id, role, email, name, token_version, contact_id FROM users
        WHERE id = $1 AND removed_at IS NULL AND password_hash IS NOT NULL`,
      [claims.sub],
    );
    if (!user || user.tokenVersion !== claims.tv) {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Your session has expired. Please log in again.' });
    }

    // A legacy 'member' value counts as front desk.
    const role: Role = (user.role as string) === 'member' ? 'reception' : user.role;
    const allowed = this.meta<Role[]>(ctx, ROLES) ?? DEFAULT_ROLES;
    if (!allowed.includes(role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Your login does not have access to this.' });
    }
    if (role === 'client' && !user.contactId) {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Your session has expired. Please log in again.' });
    }
    req.auth = { userId: user.id, businessId: user.businessId, role, email: user.email, name: user.name, contactId: user.contactId ?? undefined };
    return true;
  }
}

/** Redis counter per route and per user (or IP when logged out). Default 300 requests a minute. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<{ limit: number; windowSec: number }>(RATE_LIMIT, [
      ctx.getHandler(),
      ctx.getClass(),
    ]) ?? { limit: 300, windowSec: 60 };
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const who = req.auth?.userId ?? req.ip ?? 'unknown';
    const route = `${ctx.getClass().name}.${ctx.getHandler().name}`;
    const key = `rl:${route}:${who}`;
    const [[, count]] = (await this.redis.client.multi().incr(key).expire(key, rule.windowSec, 'NX').exec()) as [
      [Error | null, number],
    ];
    if (count > rule.limit) {
      throw new HttpException({ code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment.' }, 429);
    }
    return true;
  }
}
