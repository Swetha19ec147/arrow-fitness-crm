import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { normalizePhone } from '@arrow/core';
import { Auth, AuthContext, OwnerOnly } from '../common/auth';
import { hashPassword } from '../common/password';
import { sendWhatsApp, whatsappConfigured } from '../common/reminders';
import { audit, isoDate, parse, uuid } from '../common/util';
import { DbService, one, q } from '../db/db.service';
import { today } from './gym.module';

// ============================================================ settings and reminders

const settingsInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  city: z.string().trim().max(80).optional(),
  receptionCanAssign: z.boolean().optional(),
  reminderPhone: z.string().trim().max(30).optional(),
  ownerPin: z.string().regex(/^\d{4,8}$/, 'The PIN is 4 to 8 digits').optional(),
});

@Injectable()
export class SettingsService {
  constructor(private readonly db: DbService) {}

  get(auth: AuthContext) {
    return this.db.withAuth(auth, async (c) => {
      const b = (await one<{ name: string; phone: string | null; city: string | null; settings: Record<string, unknown> }>(c, 'SELECT name, phone, city, settings FROM businesses LIMIT 1'))!;
      return {
        name: b.name,
        phone: b.phone,
        city: b.city,
        receptionCanAssign: Boolean(b.settings.receptionCanAssign),
        reminderPhone: (b.settings.reminderPhone as string) ?? '',
        ownerPinSet: Boolean(b.settings.ownerPinHash),
        // Only whether it is connected, never the key.
        whatsappConnected: whatsappConfigured(),
      };
    });
  }

  save(auth: AuthContext, v: z.infer<typeof settingsInput>) {
    if (v.reminderPhone && !normalizePhone(v.reminderPhone)) throw new BadRequestException({ code: 'PHONE', message: 'Enter a valid WhatsApp number for the alerts.' });
    return this.db.withAuth(auth, async (c) => {
      if (v.name || v.phone !== undefined || v.city !== undefined) {
        await c.query('UPDATE businesses SET name = COALESCE($1, name), phone = COALESCE($2, phone), city = COALESCE($3, city)', [v.name ?? null, v.phone ?? null, v.city ?? null]);
      }
      const patch: Record<string, unknown> = {};
      if (v.receptionCanAssign !== undefined) patch.receptionCanAssign = v.receptionCanAssign;
      if (v.reminderPhone !== undefined) patch.reminderPhone = v.reminderPhone;
      if (v.ownerPin) patch.ownerPinHash = await hashPassword(v.ownerPin);
      if (Object.keys(patch).length) await c.query('UPDATE businesses SET settings = settings || $1::jsonb', [JSON.stringify(patch)]);
      await audit(c, auth, 'settings.update', 'business', null, { fields: Object.keys(v).filter((k) => k !== 'ownerPin') });
    });
  }

  listReminders(auth: AuthContext) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT n.id, n.kind, n.status, n.attempts, n.error, n.provider_message_id, n.created_at, n.sent_at, n.next_attempt_at, n.membership_id,
                c.name AS member_name, mp.member_code, m.expiry_date
           FROM notification_logs n JOIN memberships m ON m.id = n.membership_id JOIN contacts c ON c.id = m.contact_id JOIN member_profiles mp ON mp.contact_id = c.id
          WHERE n.status <> 'queued'
          ORDER BY n.created_at DESC LIMIT 200`,
      ),
    );
  }

  /** Members whose plan ends soon or has just ended, with when each was last reminded. A renewed member is left out. */
  due(auth: AuthContext, daysAhead: number) {
    const expiredWindow = 30;
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT m.id AS membership_id, c.id AS contact_id, c.name, c.phone, mp.member_code, m.package_name, m.expiry_date,
                (m.expiry_date - $1::date)::int AS days_left,
                (SELECT max(COALESCE(n.sent_at, n.created_at)) FROM notification_logs n WHERE n.membership_id = m.id AND n.status = 'sent') AS last_reminder
           FROM memberships m
           JOIN contacts c ON c.id = m.contact_id
           JOIN member_profiles mp ON mp.contact_id = c.id
          WHERE m.status = 'active' AND mp.status <> 'inactive' AND c.deleted_at IS NULL
            AND m.expiry_date BETWEEN $1::date - $3::int AND $1::date + $2::int
            AND NOT EXISTS (SELECT 1 FROM memberships n WHERE n.contact_id = m.contact_id AND n.status = 'active' AND n.expiry_date > m.expiry_date)
          ORDER BY m.expiry_date, c.name`,
        [today(), daysAhead, expiredWindow],
      ),
    );
  }

  /**
   * One member, one press. With WhatsApp Business connected the message goes straight to the member.
   * Without it the screen gets a WhatsApp link with the message already written, and the person presses send there.
   * Either way it is written to the history. Nothing here runs on a timer.
   */
  async send(auth: AuthContext, membershipId: string) {
    const info = await this.db.withAuth(auth, async (c) => {
      const row = await one<{ name: string; phone: string | null; code: string; pkg: string; expiry: string; daysLeft: number; gym: string }>(
        c,
        `SELECT c.name, c.phone, mp.member_code AS code, m.package_name AS pkg, m.expiry_date::text AS expiry,
                (m.expiry_date - $2::date)::int AS days_left, (SELECT name FROM businesses LIMIT 1) AS gym
           FROM memberships m JOIN contacts c ON c.id = m.contact_id JOIN member_profiles mp ON mp.contact_id = c.id
          WHERE m.id = $1 AND m.status = 'active'`,
        [membershipId, today()],
      );
      if (!row) throw new NotFoundException({ code: 'NO_MEMBERSHIP', message: 'Membership not found.' });
      // A double click must not send two messages.
      const recent = await one(c, `SELECT 1 FROM notification_logs WHERE membership_id = $1 AND created_at > now() - interval '2 minutes'`, [membershipId]);
      if (recent) throw new ConflictException({ code: 'JUST_SENT', message: `${row.name} was reminded a moment ago.` });
      return row;
    });
    const to = info.phone ? normalizePhone(info.phone) : null;
    if (!to) throw new BadRequestException({ code: 'NO_PHONE', message: `${info.name} has no valid phone number. Add one on the member's profile.` });

    const log = (status: 'sent' | 'failed', providerId: string | null, error: string | null) =>
      this.db.withAuth(auth, async (c) => {
        await c.query(
          `INSERT INTO notification_logs (business_id, membership_id, kind, dedupe_key, to_number, status, attempts, provider_message_id, error, sent_at)
           VALUES ($1, $2, 'manual', $3, $4, $5, 1, $6, $7, CASE WHEN $5 = 'sent' THEN now() END)`,
          [auth.businessId, membershipId, `manual:${membershipId}:${Date.now()}`, to, status, providerId, error],
        );
        await audit(c, auth, 'reminder.send', 'membership', membershipId, { status });
      });

    if (!whatsappConfigured()) {
      const date = info.expiry.split('-').reverse().join('-');
      const when = info.daysLeft < 0 ? `ended on ${date}` : info.daysLeft === 0 ? 'ends today' : `ends on ${date}`;
      const text = `Hi ${info.name}, this is ${info.gym}. Your ${info.pkg} membership (${info.code}) ${when}. Please renew to keep training with us.`;
      await log('sent', 'opened-in-whatsapp', null);
      return { connected: false, to, link: `https://wa.me/${to}?text=${encodeURIComponent(text)}` };
    }
    try {
      const id = await sendWhatsApp({ to, memberName: info.name, memberCode: info.code, packageName: info.pkg, expiry: info.expiry, daysLeft: info.daysLeft });
      await log('sent', id, null);
      return { connected: true, to };
    } catch (err) {
      const reason = (err as Error).message.slice(0, 200);
      await log('failed', null, reason);
      throw new BadRequestException({ code: 'WHATSAPP', message: `WhatsApp did not send it: ${reason}` });
    }
  }
}

// ============================================================ employees

const employeeInput = z.object({
  name: z.string().trim().min(1).max(120),
  roleTitle: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email().max(200).optional().or(z.literal('').transform(() => undefined)),
  address: z.string().trim().max(300).optional(),
  joinedOn: isoDate.optional(),
  salaryPaise: z.number().int().min(0).max(100_000_000).optional(),
  active: z.boolean().default(true),
});

@Injectable()
export class EmployeeService {
  constructor(private readonly db: DbService) {}

  list(auth: AuthContext) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT e.id, e.name, e.role_title, e.phone, e.email, e.address, e.joined_on, e.salary_paise, e.active,
                (SELECT status FROM employee_attendance a WHERE a.employee_id = e.id AND a.work_date = $1) AS today_status
           FROM employees e ORDER BY e.active DESC, e.name`,
        [today()],
      ),
    );
  }

  save(auth: AuthContext, id: string | null, v: z.infer<typeof employeeInput>) {
    return this.db.withAuth(auth, async (c) => {
      if (id) {
        const r = await c.query('UPDATE employees SET name = $2, role_title = $3, phone = $4, email = $5, address = $6, joined_on = COALESCE($7, joined_on), salary_paise = $8, active = $9 WHERE id = $1', [id, v.name, v.roleTitle, v.phone ?? null, v.email ?? null, v.address ?? null, v.joinedOn ?? null, v.salaryPaise ?? null, v.active]);
        if (!r.rowCount) throw new NotFoundException();
        await audit(c, auth, 'employee.update', 'employee', id, {});
        return { id };
      }
      const row = await one<{ id: string }>(c, 'INSERT INTO employees (business_id, name, role_title, phone, email, address, joined_on, salary_paise, active) VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, CURRENT_DATE), $8, $9) RETURNING id', [auth.businessId, v.name, v.roleTitle, v.phone ?? null, v.email ?? null, v.address ?? null, v.joinedOn ?? null, v.salaryPaise ?? null, v.active]);
      await audit(c, auth, 'employee.create', 'employee', row!.id, {});
      return { id: row!.id };
    });
  }

  /** One mark per person per day; marking again changes that day's mark. */
  mark(auth: AuthContext, v: { employeeId?: string; trainerUserId?: string; workDate: string; status: string; checkIn?: string; checkOut?: string }) {
    if (Boolean(v.employeeId) === Boolean(v.trainerUserId)) throw new BadRequestException({ code: 'TARGET', message: 'Mark one employee or one trainer.' });
    return this.db.withAuth(auth, async (c) => {
      const conflict = v.employeeId ? '(employee_id, work_date) WHERE employee_id IS NOT NULL' : '(trainer_user_id, work_date) WHERE trainer_user_id IS NOT NULL';
      await c.query(
        `INSERT INTO employee_attendance (business_id, employee_id, trainer_user_id, work_date, status, check_in, check_out) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT ${conflict} DO UPDATE SET status = EXCLUDED.status, check_in = EXCLUDED.check_in, check_out = EXCLUDED.check_out`,
        [auth.businessId, v.employeeId ?? null, v.trainerUserId ?? null, v.workDate, v.status, v.checkIn ?? null, v.checkOut ?? null],
      );
    });
  }

  month(auth: AuthContext, month: string) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT COALESCE(e.name, u.name) AS name, CASE WHEN a.employee_id IS NOT NULL THEN 'Employee' ELSE 'Trainer' END AS kind, a.work_date, a.status, a.check_in, a.check_out
           FROM employee_attendance a LEFT JOIN employees e ON e.id = a.employee_id LEFT JOIN users u ON u.id = a.trainer_user_id
          WHERE to_char(a.work_date, 'YYYY-MM') = $1 ORDER BY a.work_date DESC, name`,
        [month],
      ),
    );
  }
}

// ============================================================ reports

type Report = { title: string; columns: { key: string; label: string; money?: boolean }[]; sql: string };
const REPORTS: Record<string, Report> = {
  'monthly-revenue': {
    title: 'Monthly revenue',
    columns: [{ key: 'month', label: 'Month' }, { key: 'memberships', label: 'Memberships', money: true }, { key: 'products', label: 'Products', money: true }, { key: 'total', label: 'Total', money: true }, { key: 'payments', label: 'Payments' }],
    sql: `SELECT to_char(date_trunc('month', p.received_on), 'YYYY-MM') AS month,
                 COALESCE(sum(p.amount_paise) FILTER (WHERE p.membership_id IS NOT NULL), 0)::bigint AS memberships,
                 COALESCE(sum(p.amount_paise) FILTER (WHERE p.invoice_id IS NOT NULL), 0)::bigint AS products,
                 sum(p.amount_paise)::bigint AS total, count(*)::int AS payments
            FROM payment_transactions p WHERE p.voided_at IS NULL AND p.received_on BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,
  },
  'daily-collections': {
    title: 'Daily collections',
    columns: [{ key: 'day', label: 'Date' }, { key: 'cash', label: 'Cash', money: true }, { key: 'upi', label: 'UPI', money: true }, { key: 'card', label: 'Card', money: true }, { key: 'bank', label: 'Bank transfer', money: true }, { key: 'total', label: 'Total', money: true }],
    sql: `SELECT p.received_on::text AS day,
                 COALESCE(sum(amount_paise) FILTER (WHERE method = 'cash'), 0)::bigint AS cash, COALESCE(sum(amount_paise) FILTER (WHERE method = 'upi'), 0)::bigint AS upi,
                 COALESCE(sum(amount_paise) FILTER (WHERE method = 'card'), 0)::bigint AS card, COALESCE(sum(amount_paise) FILTER (WHERE method = 'bank_transfer'), 0)::bigint AS bank,
                 sum(amount_paise)::bigint AS total
            FROM payment_transactions p WHERE p.voided_at IS NULL AND p.received_on BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,
  },
  'pending-payments': {
    title: 'Pending payments',
    columns: [{ key: 'code', label: 'Member ID' }, { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'package', label: 'Package' }, { key: 'final', label: 'Final', money: true }, { key: 'paid', label: 'Paid', money: true }, { key: 'pending', label: 'Pending', money: true }, { key: 'expiry', label: 'Expires' }],
    sql: `SELECT mp.member_code AS code, c.name, c.phone, m.package_name AS package, m.final_amount_paise AS final,
                 COALESCE(sum(p.amount_paise) FILTER (WHERE p.voided_at IS NULL), 0)::int AS paid,
                 (m.final_amount_paise - COALESCE(sum(p.amount_paise) FILTER (WHERE p.voided_at IS NULL), 0))::int AS pending, m.expiry_date::text AS expiry
            FROM memberships m JOIN contacts c ON c.id = m.contact_id JOIN member_profiles mp ON mp.contact_id = c.id LEFT JOIN payment_transactions p ON p.membership_id = m.id
           WHERE m.status = 'active' AND m.start_date <= $2::date AND $1::date IS NOT NULL GROUP BY m.id, mp.member_code, c.name, c.phone
          HAVING m.final_amount_paise > COALESCE(sum(p.amount_paise) FILTER (WHERE p.voided_at IS NULL), 0) ORDER BY pending DESC`,
  },
  expirations: {
    title: 'Expirations',
    columns: [{ key: 'code', label: 'Member ID' }, { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'package', label: 'Package' }, { key: 'expiry', label: 'Expires' }, { key: 'trainer', label: 'Trainer' }, { key: 'renewed', label: 'Renewed' }],
    sql: `SELECT mp.member_code AS code, c.name, c.phone, m.package_name AS package, m.expiry_date::text AS expiry,
                 (SELECT u.name FROM trainer_assignments a JOIN users u ON u.id = a.trainer_user_id WHERE a.contact_id = c.id AND a.ended_on IS NULL) AS trainer,
                 CASE WHEN EXISTS (SELECT 1 FROM memberships n WHERE n.contact_id = c.id AND n.status = 'active' AND n.expiry_date > m.expiry_date) THEN 'Yes' ELSE 'No' END AS renewed
            FROM memberships m JOIN contacts c ON c.id = m.contact_id JOIN member_profiles mp ON mp.contact_id = c.id
           WHERE m.status = 'active' AND m.expiry_date BETWEEN $1 AND $2 ORDER BY m.expiry_date`,
  },
  attendance: {
    title: 'Attendance',
    columns: [{ key: 'day', label: 'Date' }, { key: 'visits', label: 'Visits' }, { key: 'members', label: 'Different members' }],
    sql: `SELECT attended_on::text AS day, count(*)::int AS visits, count(DISTINCT contact_id)::int AS members FROM attendance WHERE attended_on BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,
  },
  'trainer-performance': {
    title: 'Trainer performance',
    columns: [{ key: 'trainer', label: 'Trainer' }, { key: 'members', label: 'Members now' }, { key: 'visits', label: 'Member visits' }, { key: 'assessments', label: 'Assessments recorded' }, { key: 'plans', label: 'Plans written' }],
    sql: `SELECT u.name AS trainer,
                 (SELECT count(*)::int FROM trainer_assignments a WHERE a.trainer_user_id = u.id AND a.ended_on IS NULL) AS members,
                 (SELECT count(*)::int FROM attendance at JOIN trainer_assignments a ON a.contact_id = at.contact_id AND a.trainer_user_id = u.id AND at.attended_on >= a.assigned_on AND (a.ended_on IS NULL OR at.attended_on <= a.ended_on) WHERE at.attended_on BETWEEN $1 AND $2) AS visits,
                 (SELECT count(*)::int FROM member_progress mpr WHERE mpr.recorded_by = u.id AND mpr.measured_on BETWEEN $1 AND $2) AS assessments,
                 ((SELECT count(*) FROM workout_plans w WHERE w.trainer_user_id = u.id AND w.created_at::date BETWEEN $1 AND $2) + (SELECT count(*) FROM diet_plans d WHERE d.trainer_user_id = u.id AND d.created_at::date BETWEEN $1 AND $2))::int AS plans
            FROM trainers t JOIN users u ON u.id = t.user_id WHERE u.removed_at IS NULL ORDER BY u.name`,
  },
  'member-progress': {
    title: 'Member progress',
    columns: [{ key: 'code', label: 'Member ID' }, { key: 'name', label: 'Name' }, { key: 'assessments', label: 'Assessments' }, { key: 'first', label: 'First weight (kg)' }, { key: 'latest', label: 'Latest weight (kg)' }, { key: 'change', label: 'Change (kg)' }],
    sql: `SELECT mp.member_code AS code, c.name, count(*)::int AS assessments,
                 (array_agg(r.weight_kg ORDER BY r.measured_on, r.created_at) FILTER (WHERE r.weight_kg IS NOT NULL))[1] AS first,
                 (array_agg(r.weight_kg ORDER BY r.measured_on DESC, r.created_at DESC) FILTER (WHERE r.weight_kg IS NOT NULL))[1] AS latest,
                 round(((array_agg(r.weight_kg ORDER BY r.measured_on DESC, r.created_at DESC) FILTER (WHERE r.weight_kg IS NOT NULL))[1] - (array_agg(r.weight_kg ORDER BY r.measured_on, r.created_at) FILTER (WHERE r.weight_kg IS NOT NULL))[1])::numeric, 1) AS change
            FROM member_progress r JOIN contacts c ON c.id = r.contact_id JOIN member_profiles mp ON mp.contact_id = c.id WHERE r.measured_on BETWEEN $1 AND $2 GROUP BY mp.member_code, c.name ORDER BY mp.member_code`,
  },
  'inquiry-conversion': {
    title: 'Inquiry conversion',
    columns: [{ key: 'status', label: 'Status' }, { key: 'count', label: 'Inquiries' }],
    sql: `SELECT s.name AS status, count(c.id)::int AS count FROM pipeline_stages s
            LEFT JOIN contacts c ON c.stage_id = s.id AND c.deleted_at IS NULL AND c.created_at::date BETWEEN $1 AND $2 GROUP BY s.id ORDER BY s.position`,
  },
};

/** A spreadsheet treats a cell that starts with = + - @ as a formula; a leading quote keeps names and notes as text. */
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

@Injectable()
export class ReportService {
  constructor(private readonly db: DbService) {}

  async run(auth: AuthContext, kind: string, from: string, to: string) {
    const def = REPORTS[kind];
    if (!def) throw new NotFoundException({ code: 'NO_REPORT', message: 'Unknown report.' });
    if (from > to) throw new BadRequestException({ code: 'RANGE', message: 'The start date is after the end date.' });
    const rows = await this.db.withAuth(auth, (c) => q<Record<string, unknown>>(c, def.sql, [from, to]));
    return { kind, title: def.title, from, to, columns: def.columns, rows };
  }

  toCsv(r: Awaited<ReturnType<ReportService['run']>>) {
    // Money columns are written in rupees so the sheet adds up without conversion.
    const lines = [r.columns.map((c) => csvCell(c.label)).join(',')];
    for (const row of r.rows) lines.push(r.columns.map((c) => csvCell(c.money ? (Number(row[c.key]) / 100).toFixed(2) : row[c.key])).join(','));
    return `\uFEFF${lines.join('\r\n')}\r\n`;
  }
}

// ============================================================ controllers

@Controller()
@OwnerOnly()
class AdminController {
  constructor(
    private readonly settings: SettingsService,
    private readonly employees: EmployeeService,
    private readonly reports: ReportService,
  ) {}

  @Get('settings')
  getSettings(@Auth() a: AuthContext) {
    return this.settings.get(a);
  }
  @Patch('settings')
  saveSettings(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.settings.save(a, parse(settingsInput, b));
  }

  @Get('reminders')
  reminders(@Auth() a: AuthContext) {
    return this.settings.listReminders(a);
  }
  @Get('reminders/due')
  remindersDue(@Auth() a: AuthContext, @Query('days') days?: string) {
    return this.settings.due(a, parse(z.coerce.number().int().min(0).max(90).default(30), days));
  }
  @Post('reminders/send')
  send(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.settings.send(a, parse(z.object({ membershipId: uuid }), b).membershipId);
  }

  @Get('employees')
  employeeList(@Auth() a: AuthContext) {
    return this.employees.list(a);
  }
  @Post('employees')
  employeeAdd(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.employees.save(a, null, parse(employeeInput, b));
  }
  @Patch('employees/:id')
  employeeEdit(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.employees.save(a, parse(uuid, id), parse(employeeInput, b));
  }
  @Post('employees/attendance')
  mark(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.employees.mark(
      a,
      parse(z.object({ employeeId: uuid.optional(), trainerUserId: uuid.optional(), workDate: isoDate, status: z.enum(['present', 'absent', 'half_day', 'leave']), checkIn: z.string().datetime({ offset: true }).optional(), checkOut: z.string().datetime({ offset: true }).optional() }), b),
    );
  }
  @Get('employees/attendance')
  month(@Auth() a: AuthContext, @Query('month') month?: string) {
    return this.employees.month(a, parse(z.string().regex(/^\d{4}-\d{2}$/), month ?? today().slice(0, 7)));
  }

  @Get('reports/:kind')
  async report(@Auth() a: AuthContext, @Param('kind') kind: string, @Query() qs: unknown, @Res({ passthrough: true }) res: Response) {
    const t = today();
    const first = `${t.slice(0, 8)}01`;
    const v = parse(z.object({ from: isoDate.default(first), to: isoDate.default(t), format: z.enum(['json', 'csv']).default('json') }), qs);
    const r = await this.reports.run(a, kind, v.from, v.to);
    if (v.format === 'csv') {
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', `attachment; filename="${kind}-${v.from}-to-${v.to}.csv"`);
      return this.reports.toCsv(r);
    }
    return r;
  }
}

@Module({ controllers: [AdminController], providers: [SettingsService, EmployeeService, ReportService] })
export class AdminModule {}
