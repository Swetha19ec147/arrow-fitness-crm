import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, OwnerOnly, Public, RateLimit, Roles } from '../common/auth';
import { dummyHash, hashPassword, passwordProblem, signToken, verifyPassword } from '../common/password';
import { RedisService } from '../common/services';
import { audit, parse, uuid } from '../common/util';
import { config } from '../config';
import { DbService, one, q } from '../db/db.service';

const email = z.string().trim().toLowerCase().email().max(200);
const password = z.string().min(1).max(200);

const FAIL_LIMIT = 5;
const FAIL_WINDOW_SEC = 15 * 60;

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Checks email and password. Five wrong passwords for one email lock that email for 15 minutes (so guessing
   * is not possible even from many addresses), and an unknown email takes as long as a wrong password.
   */
  async login(rawEmail: string, pass: string) {
    const failKey = `login:fail:${rawEmail}`;
    const fails = Number((await this.redis.client.get(failKey)) ?? 0);
    if (fails >= FAIL_LIMIT) {
      throw new UnauthorizedException({ code: 'LOCKED', message: 'Too many wrong passwords. Try again in 15 minutes.' });
    }
    const user = await one<{ id: string; businessId: string; role: string; name: string; email: string; passwordHash: string; tokenVersion: number }>(
      this.db.admin,
      `SELECT id, business_id, role, name, email, password_hash, token_version FROM users
        WHERE lower(email) = $1 AND removed_at IS NULL AND password_hash IS NOT NULL`,
      [rawEmail],
    );
    const ok = await verifyPassword(pass, user?.passwordHash ?? (await dummyHash()));
    if (!user || !ok) {
      const n = await this.redis.client.incr(failKey);
      if (n === 1) await this.redis.client.expire(failKey, FAIL_WINDOW_SEC);
      throw new UnauthorizedException({ code: 'BAD_LOGIN', message: 'Wrong email or password.' });
    }
    await this.redis.client.del(failKey);
    await this.db.admin.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    const ttl = config().SESSION_HOURS * 3600;
    return {
      token: signToken(config().JWT_SECRET, { sub: user.id, tv: user.tokenVersion }, ttl),
      expiresInSeconds: ttl,
      user: { id: user.id, name: user.name, email: user.email, role: user.role === 'member' ? 'reception' : user.role },
    };
  }

  async me(auth: AuthContext) {
    return this.db.withAuth(auth, async (c) => {
      const business = await one<{ settings: unknown }>(c, 'SELECT id, name, phone, city, timezone, settings FROM businesses WHERE id = $1', [auth.businessId]);
      // A member never sees the gym's settings.
      if (business && auth.role === 'client') business.settings = {};
      return { user: { id: auth.userId, name: auth.name, email: auth.email, role: auth.role }, business };
    });
  }

  async changePassword(auth: AuthContext, current: string, next: string) {
    const problem = passwordProblem(next);
    if (problem) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problem });
    const row = await one<{ passwordHash: string }>(this.db.admin, 'SELECT password_hash FROM users WHERE id = $1', [auth.userId]);
    if (!row || !(await verifyPassword(current, row.passwordHash))) {
      throw new BadRequestException({ code: 'BAD_PASSWORD', message: 'Your current password is not right.' });
    }
    // Raising token_version logs this person out on every other device; a fresh token is returned for this one.
    const updated = await one<{ tokenVersion: number }>(
      this.db.admin,
      'UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1 RETURNING token_version',
      [auth.userId, await hashPassword(next)],
    );
    const ttl = config().SESSION_HOURS * 3600;
    return { token: signToken(config().JWT_SECRET, { sub: auth.userId, tv: updated!.tokenVersion }, ttl), expiresInSeconds: ttl };
  }

  listStaff(auth: AuthContext) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT u.id, u.name, u.email, u.role, u.last_login_at, t.phone, t.specialisation, COALESCE(t.active, true) AS active,
                (SELECT count(*)::int FROM trainer_assignments a WHERE a.trainer_user_id = u.id AND a.ended_on IS NULL) AS members
           FROM users u LEFT JOIN trainers t ON t.user_id = u.id
          WHERE u.removed_at IS NULL AND u.role <> 'client'
          ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'reception' THEN 1 ELSE 2 END, u.name`,
      ),
    );
  }

  async createStaff(auth: AuthContext, input: z.infer<typeof staffSchema>) {
    const problem = passwordProblem(input.password);
    if (problem) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problem });
    const hash = await hashPassword(input.password);
    return this.db.withAuth(auth, async (c) => {
      const taken = await one(c, 'SELECT 1 FROM users WHERE lower(email) = $1 AND removed_at IS NULL AND password_hash IS NOT NULL', [input.email]);
      if (taken) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Someone already uses this email.' });
      const user = await one<{ id: string }>(
        c,
        `INSERT INTO users (business_id, email, name, role, password_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [auth.businessId, input.email, input.name, input.role, hash],
      );
      if (input.role === 'trainer') {
        await c.query('INSERT INTO trainers (user_id, business_id, phone, specialisation) VALUES ($1, $2, $3, $4)', [
          user!.id,
          auth.businessId,
          input.phone ?? null,
          input.specialisation ?? null,
        ]);
      }
      await audit(c, auth, 'staff.create', 'user', user!.id, { role: input.role, email: input.email });
      return { id: user!.id };
    });
  }

  async updateStaff(auth: AuthContext, id: string, input: z.infer<typeof staffPatch>) {
    return this.db.withAuth(auth, async (c) => {
      const row = await one<{ role: string }>(c, 'SELECT role FROM users WHERE id = $1 AND removed_at IS NULL', [id]);
      if (!row) throw new NotFoundException();
      if (input.name) await c.query('UPDATE users SET name = $2 WHERE id = $1', [id, input.name]);
      if (row.role === 'trainer') {
        if (input.active === false) {
          const open = await one<{ n: number }>(c, 'SELECT count(*)::int AS n FROM trainer_assignments WHERE trainer_user_id = $1 AND ended_on IS NULL', [id]);
          if (open && open.n > 0) {
            throw new ConflictException({ code: 'HAS_MEMBERS', message: `Reassign this trainer's ${open.n} members first.` });
          }
        }
        await c.query(
          `UPDATE trainers SET phone = COALESCE($2, phone), specialisation = COALESCE($3, specialisation), active = COALESCE($4, active) WHERE user_id = $1`,
          [id, input.phone ?? null, input.specialisation ?? null, input.active ?? null],
        );
      }
      await audit(c, auth, 'staff.update', 'user', id, input);
    });
  }

  async resetPassword(auth: AuthContext, id: string, pass: string) {
    const problem = passwordProblem(pass);
    if (problem) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problem });
    const hash = await hashPassword(pass);
    return this.db.withAuth(auth, async (c) => {
      const res = await c.query(
        'UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1 AND removed_at IS NULL',
        [id, hash],
      );
      if (!res.rowCount) throw new NotFoundException();
      await audit(c, auth, 'staff.reset_password', 'user', id);
    });
  }

  /** The member's own login, if staff gave them one. */
  memberLogin(auth: AuthContext, contactId: string) {
    return this.db.withAuth(auth, async (c) => ({
      login: await one(c, `SELECT u.email, u.created_at, u.last_login_at FROM users u WHERE u.contact_id = $1 AND u.removed_at IS NULL`, [contactId]),
    }));
  }

  /** Gives a member a login (email + password) so they can see their own plan, payments and visits. */
  async createMemberLogin(auth: AuthContext, contactId: string, emailAddr: string, pass: string) {
    const problem = passwordProblem(pass);
    if (problem) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problem });
    const hash = await hashPassword(pass);
    return this.db.withAuth(auth, async (c) => {
      const m = await one<{ name: string }>(c, 'SELECT c.name FROM contacts c JOIN member_profiles p ON p.contact_id = c.id WHERE c.id = $1', [contactId]);
      if (!m) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Member not found.' });
      if (await one(c, 'SELECT 1 FROM users WHERE contact_id = $1 AND removed_at IS NULL', [contactId])) {
        throw new ConflictException({ code: 'HAS_LOGIN', message: 'This member already has a login. Reset the password instead.' });
      }
      if (await one(c, 'SELECT 1 FROM users WHERE lower(email) = $1 AND removed_at IS NULL AND password_hash IS NOT NULL', [emailAddr])) {
        throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Someone already uses this email.' });
      }
      const user = await one<{ id: string }>(
        c,
        `INSERT INTO users (business_id, email, name, role, password_hash, contact_id) VALUES ($1, $2, $3, 'client', $4, $5) RETURNING id`,
        [auth.businessId, emailAddr, m.name, hash, contactId],
      );
      await audit(c, auth, 'member.login_create', 'contact', contactId, { email: emailAddr });
      return { id: user!.id };
    });
  }

  async resetMemberLogin(auth: AuthContext, contactId: string, pass: string) {
    const problem = passwordProblem(pass);
    if (problem) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problem });
    const hash = await hashPassword(pass);
    return this.db.withAuth(auth, async (c) => {
      const res = await c.query(
        'UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE contact_id = $1 AND removed_at IS NULL',
        [contactId, hash],
      );
      if (!res.rowCount) throw new NotFoundException({ code: 'NO_LOGIN', message: 'This member has no login yet.' });
      await audit(c, auth, 'member.login_reset', 'contact', contactId);
    });
  }

  async removeMemberLogin(auth: AuthContext, contactId: string) {
    return this.db.withAuth(auth, async (c) => {
      const res = await c.query('UPDATE users SET removed_at = now(), token_version = token_version + 1 WHERE contact_id = $1 AND removed_at IS NULL', [contactId]);
      if (!res.rowCount) throw new NotFoundException({ code: 'NO_LOGIN', message: 'This member has no login.' });
      await audit(c, auth, 'member.login_remove', 'contact', contactId);
    });
  }

  /** Removes a login. The person's history (payments taken, plans written) stays; they just cannot log in. */
  async removeStaff(auth: AuthContext, id: string) {
    if (id === auth.userId) throw new BadRequestException({ code: 'SELF', message: 'You cannot remove your own login.' });
    return this.db.withAuth(auth, async (c) => {
      const row = await one<{ role: string }>(c, 'SELECT role FROM users WHERE id = $1 AND removed_at IS NULL', [id]);
      if (!row) throw new NotFoundException();
      if (row.role === 'owner') throw new BadRequestException({ code: 'OWNER', message: 'The owner login cannot be removed.' });
      if (row.role === 'trainer') {
        const open = await one<{ n: number }>(c, 'SELECT count(*)::int AS n FROM trainer_assignments WHERE trainer_user_id = $1 AND ended_on IS NULL', [id]);
        if (open && open.n > 0) throw new ConflictException({ code: 'HAS_MEMBERS', message: `Reassign this trainer's ${open.n} members first.` });
        await c.query('UPDATE trainers SET active = false WHERE user_id = $1', [id]);
      }
      await c.query('UPDATE users SET removed_at = now(), token_version = token_version + 1 WHERE id = $1', [id]);
      await audit(c, auth, 'staff.remove', 'user', id);
    });
  }
}

const loginSchema = z.object({ email, password });
const staffSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email,
  role: z.enum(['reception', 'trainer']),
  password: password,
  phone: z.string().trim().max(30).optional(),
  specialisation: z.string().trim().max(100).optional(),
});
const staffPatch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  phone: z.string().trim().max(30).optional(),
  specialisation: z.string().trim().max(100).optional(),
  active: z.boolean().optional(),
});

@Controller()
class AuthController {
  constructor(private readonly svc: AuthService) {}

  @Post('auth/login')
  @Public()
  @RateLimit(20, 60)
  login(@Body() body: unknown) {
    const b = parse(loginSchema, body);
    return this.svc.login(b.email, b.password);
  }

  @Get('me')
  @Roles('owner', 'reception', 'trainer', 'client')
  me(@Auth() auth: AuthContext) {
    return this.svc.me(auth);
  }

  @Get('members/:id/login')
  memberLogin(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.memberLogin(auth, parse(uuid, id));
  }

  @Post('members/:id/login')
  createMemberLogin(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ email, password }), body);
    return this.svc.createMemberLogin(auth, parse(uuid, id), b.email, b.password);
  }

  @Post('members/:id/login/reset')
  resetMemberLogin(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.resetMemberLogin(auth, parse(uuid, id), parse(z.object({ password }), body).password);
  }

  @Delete('members/:id/login')
  removeMemberLogin(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.removeMemberLogin(auth, parse(uuid, id));
  }

  @Post('auth/change-password')
  @Roles('owner', 'reception', 'trainer', 'client')
  @RateLimit(10, 60)
  change(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ current: password, next: password }), body);
    return this.svc.changePassword(auth, b.current, b.next);
  }

  @Get('staff')
  @OwnerOnly()
  list(@Auth() auth: AuthContext) {
    return this.svc.listStaff(auth);
  }

  @Post('staff')
  @OwnerOnly()
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createStaff(auth, parse(staffSchema, body));
  }

  @Patch('staff/:id')
  @OwnerOnly()
  update(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.updateStaff(auth, parse(uuid, id), parse(staffPatch, body));
  }

  @Post('staff/:id/reset-password')
  @OwnerOnly()
  reset(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.resetPassword(auth, parse(uuid, id), parse(z.object({ password }), body).password);
  }

  @Delete('staff/:id')
  @OwnerOnly()
  remove(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.removeStaff(auth, parse(uuid, id));
  }
}

@Module({ controllers: [AuthController], providers: [AuthService], exports: [AuthService] })
export class AuthModule {}
