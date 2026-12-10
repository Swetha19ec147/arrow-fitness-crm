import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { normalizePhone } from '@arrow/core';
import { Auth, AuthContext, OwnerOnly, Roles } from '../common/auth';
import { audit, isoDate, parse, uuid } from '../common/util';
import { config } from '../config';
import { DbService, one, q } from '../db/db.service';

/** "Today" in the gym's own time zone as YYYY-MM-DD, so a 1 a.m. sign-up lands on the right day. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: config().GYM_TIMEZONE }).format(new Date());

const pad = (n: number, width = 4) => String(n).padStart(width, '0');
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const phone = z.string().trim().max(30).optional().or(z.literal('').transform(() => undefined));
const money = z.number().int().min(0).max(100_000_000);
const method = z.enum(['cash', 'upi', 'card', 'bank_transfer']);

const memberInput = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  gender: z.enum(['female', 'male', 'other']).optional(),
  dateOfBirth: isoDate.optional().or(z.literal('').transform(() => undefined)),
  phone: z.string().trim().min(5, 'Phone is required').max(30),
  whatsapp: phone,
  email: z.string().trim().email().max(200).optional().or(z.literal('').transform(() => undefined)),
  address: z.string().trim().max(500).optional(),
  emergencyName: z.string().trim().max(120).optional(),
  emergencyPhone: phone,
  medicalNotes: z.string().trim().max(2000).optional(),
});

const membershipInput = z
  .object({
    packageId: uuid.optional(),
    custom: z
      .object({ name: z.string().trim().min(1).max(80), months: z.number().int().min(1).max(60).optional(), days: z.number().int().min(1).max(1830).optional(), amountPaise: money })
      .refine((v) => v.months || v.days, 'Give months or days')
      .optional(),
    startDate: isoDate.optional(),
    discountPaise: money.default(0),
  })
  .refine((v) => Boolean(v.packageId) !== Boolean(v.custom), 'Choose a package or enter a custom one');

const paymentInput = z.object({
  membershipId: uuid.optional(),
  invoiceId: uuid.optional(),
  amountPaise: z.number().int().min(100, 'Enter an amount').max(100_000_000),
  method,
  reference: z.string().trim().max(100).optional(),
  receivedOn: isoDate.optional(),
});

@Injectable()
export class GymService {
  constructor(private readonly db: DbService) {}

  // ---------- helpers that run inside a transaction ----------

  async nextCode(c: PoolClient, businessId: string, key: string): Promise<number> {
    return (await one<{ nextCounter: number }>(c, 'SELECT next_counter($1, $2)', [businessId, key]))!.nextCounter;
  }

  /** Adds a membership row. Never edits an old one: a renewal is a new row. */
  async addMembership(c: PoolClient, auth: AuthContext, contactId: string, input: z.infer<typeof membershipInput>) {
    let name: string;
    let months: number | null;
    let days: number | null;
    let amount: number;
    let packageId: string | null = null;
    if (input.packageId) {
      const p = await one<{ name: string; months: number | null; days: number | null; pricePaise: number; active: boolean }>(
        c,
        'SELECT name, months, days, price_paise FROM membership_packages WHERE id = $1 AND active',
        [input.packageId],
      );
      if (!p) throw new BadRequestException({ code: 'NO_PACKAGE', message: 'That package is not available.' });
      ({ name, months, days } = p);
      amount = p.pricePaise;
      packageId = input.packageId;
    } else {
      const cu = input.custom!;
      name = cu.name;
      months = cu.months ?? null;
      days = cu.months ? null : (cu.days ?? null);
      amount = cu.amountPaise;
    }
    if (input.discountPaise > amount) throw new BadRequestException({ code: 'DISCOUNT', message: 'The discount cannot be more than the package price.' });

    let start = input.startDate;
    if (!start) {
      // Renewal: continue the day after the current membership ends; otherwise start today.
      const last = await one<{ expiryDate: string }>(
        c,
        `SELECT max(expiry_date) AS expiry_date FROM memberships WHERE contact_id = $1 AND status = 'active' AND expiry_date >= $2`,
        [contactId, today()],
      );
      start = last?.expiryDate ? (await one<{ d: string }>(c, `SELECT ($1::date + 1)::text AS d`, [last.expiryDate]))!.d : today();
    }
    const expiry = (
      await one<{ d: string }>(
        c,
        months
          ? `SELECT (($1::date + make_interval(months => $2))::date - 1)::text AS d`
          : `SELECT ($1::date + $2::int - 1)::text AS d`,
        [start, months ?? days],
      )
    )!.d;
    const overlap = await one(
      c,
      `SELECT 1 FROM memberships WHERE contact_id = $1 AND status = 'active' AND start_date <= $3::date AND expiry_date >= $2::date`,
      [contactId, start, expiry],
    );
    if (overlap) {
      throw new ConflictException({ code: 'OVERLAP', message: 'This member already has a membership running on those dates. Choose a start date after it ends.' });
    }
    const row = await one<{ id: string }>(
      c,
      `INSERT INTO memberships (business_id, contact_id, package_id, package_name, start_date, expiry_date,
                                package_amount_paise, discount_paise, final_amount_paise, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [auth.businessId, contactId, packageId, name, start, expiry, amount, input.discountPaise, amount - input.discountPaise, auth.userId],
    );
    await audit(c, auth, 'membership.create', 'membership', row!.id, { contactId, name, start, expiry, final: amount - input.discountPaise });
    return { id: row!.id, startDate: start, expiryDate: expiry, finalPaise: amount - input.discountPaise };
  }

  /** Records money received. A membership can be paid in parts but never beyond what is pending. */
  async addPayment(c: PoolClient, auth: AuthContext, input: z.infer<typeof paymentInput>) {
    if (Boolean(input.membershipId) === Boolean(input.invoiceId)) {
      throw new BadRequestException({ code: 'TARGET', message: 'A payment is for one membership or one bill.' });
    }
    let contactId: string | null = null;
    if (input.membershipId) {
      // Lock the membership so two people taking a payment at once cannot both fit inside the same pending amount.
      const m = await one<{ contactId: string; final: number; status: string; paid: number }>(
        c,
        `SELECT m.contact_id, m.final_amount_paise AS final, m.status,
                COALESCE((SELECT sum(amount_paise) FROM payment_transactions p WHERE p.membership_id = m.id AND p.voided_at IS NULL), 0)::int AS paid
           FROM memberships m WHERE m.id = $1 FOR UPDATE`,
        [input.membershipId],
      );
      if (!m) throw new NotFoundException({ code: 'NO_MEMBERSHIP', message: 'Membership not found.' });
      if (m.status !== 'active') throw new BadRequestException({ code: 'CANCELLED', message: 'This membership is cancelled.' });
      const pending = m.final - m.paid;
      if (input.amountPaise > pending) {
        throw new BadRequestException({ code: 'OVERPAY', message: pending === 0 ? 'This membership is already fully paid.' : `The amount cannot be more than the pending ${rupees(pending)}.` });
      }
      contactId = m.contactId;
    } else {
      const inv = await one<{ contactId: string | null; total: number; status: string; paid: number }>(
        c,
        `SELECT i.contact_id, i.total_paise AS total, i.status,
                COALESCE((SELECT sum(amount_paise) FROM payment_transactions p WHERE p.invoice_id = i.id AND p.voided_at IS NULL), 0)::int AS paid
           FROM invoices i WHERE i.id = $1 FOR UPDATE`,
        [input.invoiceId],
      );
      if (!inv) throw new NotFoundException({ code: 'NO_INVOICE', message: 'Bill not found.' });
      if (inv.status !== 'open') throw new BadRequestException({ code: 'VOID', message: 'This bill is cancelled.' });
      if (input.amountPaise > inv.total - inv.paid) throw new BadRequestException({ code: 'OVERPAY', message: `The amount cannot be more than the pending ${rupees(inv.total - inv.paid)}.` });
      contactId = inv.contactId;
    }
    const receiptNo = `R-${pad(await this.nextCode(c, auth.businessId, 'receipt'))}`;
    const row = await one<{ id: string }>(
      c,
      `INSERT INTO payment_transactions (business_id, contact_id, membership_id, invoice_id, amount_paise, method, reference, receipt_no, received_on, received_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [auth.businessId, contactId, input.membershipId ?? null, input.invoiceId ?? null, input.amountPaise, input.method, input.reference ?? null, receiptNo, input.receivedOn ?? today(), auth.userId],
    );
    await audit(c, auth, 'payment.create', 'payment', row!.id, { receiptNo, amount: input.amountPaise, method: input.method });
    return { id: row!.id, receiptNo };
  }

  /** Closes the current trainer row and opens a new one, so the history is kept. */
  async assign(c: PoolClient, auth: AuthContext, contactId: string, trainerUserId: string, note?: string) {
    const t = await one<{ active: boolean }>(c, 'SELECT active FROM trainers WHERE user_id = $1', [trainerUserId]);
    if (!t || !t.active) throw new BadRequestException({ code: 'NO_TRAINER', message: 'That trainer is not available.' });
    const cur = await one<{ id: string; trainerUserId: string }>(c, 'SELECT id, trainer_user_id FROM trainer_assignments WHERE contact_id = $1 AND ended_on IS NULL', [contactId]);
    if (cur?.trainerUserId === trainerUserId) throw new ConflictException({ code: 'SAME', message: 'This trainer already has this member.' });
    if (cur) await c.query('UPDATE trainer_assignments SET ended_on = $2 WHERE id = $1', [cur.id, today()]);
    await c.query(
      'INSERT INTO trainer_assignments (business_id, contact_id, trainer_user_id, assigned_on, assigned_by, note) VALUES ($1, $2, $3, $4, $5, $6)',
      [auth.businessId, contactId, trainerUserId, today(), auth.userId, note ?? null],
    );
    await audit(c, auth, 'trainer.assign', 'contact', contactId, { trainerUserId, previous: cur?.trainerUserId ?? null });
  }

  private async createMemberRows(c: PoolClient, auth: AuthContext, input: z.infer<typeof memberInput>) {
    const normalized = normalizePhone(input.phone);
    if (!normalized) throw new BadRequestException({ code: 'PHONE', message: 'Enter a valid phone number.' });
    const dup = await one<{ name: string; memberCode: string }>(
      c,
      `SELECT c.name, mp.member_code FROM contacts c JOIN member_profiles mp ON mp.contact_id = c.id
        WHERE c.phone_normalized = $1 AND c.deleted_at IS NULL`,
      [normalized],
    );
    if (dup) throw new ConflictException({ code: 'DUPLICATE', message: `${dup.name} (${dup.memberCode}) already has this phone number.` });
    // An enquiry with the same number becomes the member, so their history is kept and nobody is listed twice.
    const lead = await one<{ id: string }>(c, 'SELECT id FROM contacts WHERE phone_normalized = $1 AND deleted_at IS NULL', [normalized]);
    let contactId: string;
    if (lead) {
      contactId = lead.id;
      await c.query('UPDATE contacts SET name = $2, phone = $3, email = COALESCE($4, email), updated_at = now() WHERE id = $1', [contactId, input.name, input.phone, input.email ?? null]);
    } else {
      contactId = (
        await one<{ id: string }>(
          c,
          `INSERT INTO contacts (business_id, name, phone, phone_normalized, email, created_by, source) VALUES ($1, $2, $3, $4, $5, $6, 'walk_in') RETURNING id`,
          [auth.businessId, input.name, input.phone, normalized, input.email ?? null, auth.userId],
        )
      )!.id;
    }
    await c.query(`UPDATE contacts SET stage_id = (SELECT id FROM pipeline_stages WHERE key = 'joined' AND business_id = $2) WHERE id = $1`, [contactId, auth.businessId]);
    const code = `GYM${pad(await this.nextCode(c, auth.businessId, 'member'))}`;
    await c.query(
      `INSERT INTO member_profiles (contact_id, business_id, member_code, gender, date_of_birth, whatsapp, address, emergency_name, emergency_phone, medical_notes, registered_on)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [contactId, auth.businessId, code, input.gender ?? null, input.dateOfBirth ?? null, input.whatsapp ?? null, input.address ?? null, input.emergencyName ?? null, input.emergencyPhone ?? null, input.medicalNotes ?? null, today()],
    );
    await audit(c, auth, 'member.create', 'contact', contactId, { code });
    return { contactId, code };
  }

  // ---------- packages ----------

  packages(auth: AuthContext, all: boolean) {
    return this.db.withAuth(auth, (c) =>
      q(c, `SELECT id, name, months, days, price_paise, active, sort FROM membership_packages ${all ? '' : 'WHERE active'} ORDER BY sort, months NULLS LAST, days`),
    );
  }

  savePackage(auth: AuthContext, id: string | null, v: z.infer<typeof packageInput>) {
    return this.db.withAuth(auth, async (c) => {
      if (id) {
        const r = await c.query(
          'UPDATE membership_packages SET name = $2, months = $3, days = $4, price_paise = $5, active = $6 WHERE id = $1',
          [id, v.name, v.months ?? null, v.months ? null : (v.days ?? null), v.pricePaise, v.active],
        );
        if (!r.rowCount) throw new NotFoundException();
        await audit(c, auth, 'package.update', 'package', id, v);
        return { id };
      }
      const row = await one<{ id: string }>(
        c,
        'INSERT INTO membership_packages (business_id, name, months, days, price_paise, active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [auth.businessId, v.name, v.months ?? null, v.months ? null : (v.days ?? null), v.pricePaise, v.active],
      );
      await audit(c, auth, 'package.create', 'package', row!.id, v);
      return { id: row!.id };
    });
  }

  // ---------- members ----------

  private readonly memberSelect = `
    SELECT c.id, mp.member_code, c.name, c.phone, c.email, mp.status AS profile_status, mp.registered_on,
           lm.id AS membership_id, lm.package_name, lm.expiry_date, lm.final_amount_paise,
           (lm.final_amount_paise - COALESCE(paid.p, 0))::int AS pending_paise,
           tr.id AS trainer_id, tr.name AS trainer_name,
           g.goal,
           EXISTS (SELECT 1 FROM workout_plans w WHERE w.contact_id = c.id AND w.active) AS has_workout,
           EXISTS (SELECT 1 FROM diet_plans d WHERE d.contact_id = c.id AND d.active) AS has_diet,
           (SELECT max(a.attended_on) FROM attendance a WHERE a.contact_id = c.id) AS last_visit,
           CASE WHEN mp.status = 'inactive' THEN 'inactive'
                WHEN lm.id IS NULL THEN 'new'
                WHEN lm.expiry_date >= $1::date THEN 'active'
                ELSE 'expired' END AS state
      FROM contacts c
      JOIN member_profiles mp ON mp.contact_id = c.id
      LEFT JOIN LATERAL (SELECT * FROM memberships m WHERE m.contact_id = c.id AND m.status = 'active' ORDER BY m.expiry_date DESC LIMIT 1) lm ON true
      LEFT JOIN LATERAL (SELECT sum(amount_paise) AS p FROM payment_transactions pt WHERE pt.membership_id = lm.id AND pt.voided_at IS NULL) paid ON true
      LEFT JOIN LATERAL (SELECT u.id, u.name FROM trainer_assignments a JOIN users u ON u.id = a.trainer_user_id WHERE a.contact_id = c.id AND a.ended_on IS NULL) tr ON true
      LEFT JOIN LATERAL (SELECT goal FROM fitness_goals fg WHERE fg.contact_id = c.id AND fg.status = 'active' ORDER BY fg.created_at DESC LIMIT 1) g ON true
     WHERE c.deleted_at IS NULL`;

  /** A trainer never gets money fields, even though the database already hides the payment rows from them. */
  private strip<T extends Record<string, unknown>>(auth: AuthContext, row: T): T {
    if (auth.role !== 'trainer') return row;
    const out: Record<string, unknown> = { ...row };
    for (const k of ['pendingPaise', 'finalAmountPaise', 'email', 'phone']) delete out[k];
    return out as T;
  }

  async listMembers(auth: AuthContext, f: { search?: string; state?: string; trainerId?: string; unassigned?: string; limit: number; offset: number }) {
    const params: unknown[] = [today()];
    let where = '';
    if (f.search) {
      params.push(`%${f.search.replace(/[%_\\]/g, '\\$&')}%`);
      const digits = f.search.replace(/\D/g, '');
      params.push(digits ? `%${digits}%` : null);
      where += ` AND (c.name ILIKE $${params.length - 1} OR mp.member_code ILIKE $${params.length - 1} OR ($${params.length}::text IS NOT NULL AND c.phone_normalized LIKE $${params.length}))`;
    }
    if (f.trainerId) {
      params.push(f.trainerId);
      where += ` AND tr.id = $${params.length}`;
    }
    if (f.unassigned) where += ' AND tr.id IS NULL';
    params.push(f.state ?? null, f.limit, f.offset);
    const n = params.length;
    const sql = `SELECT * FROM (${this.memberSelect}${where}) x WHERE ($${n - 2}::text IS NULL OR state = $${n - 2}) ORDER BY member_code DESC LIMIT $${n - 1} OFFSET $${n}`;
    return this.db.withAuth(auth, async (c) => {
      const rows = await q<Record<string, unknown>>(c, sql, params);
      return rows.map((r) => this.strip(auth, r));
    });
  }

  async member(auth: AuthContext, id: string) {
    return this.db.withAuth(auth, async (c) => {
      const base = await one<Record<string, unknown>>(c, `${this.memberSelect} AND c.id = $2`, [today(), id]);
      if (!base) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Member not found.' });
      const personal = await one(
        c,
        `SELECT mp.gender, mp.date_of_birth, mp.whatsapp, mp.address, mp.emergency_name, mp.emergency_phone, mp.medical_notes, mp.biometric_ref
           FROM member_profiles mp WHERE mp.contact_id = $1`,
        [id],
      );
      const trainerHistory = await q(
        c,
        `SELECT a.id, u.name AS trainer, a.assigned_on, a.ended_on, a.note FROM trainer_assignments a JOIN users u ON u.id = a.trainer_user_id
          WHERE a.contact_id = $1 ORDER BY a.assigned_on DESC, a.ended_on NULLS FIRST`,
        [id],
      );
      const attendance = await q(c, `SELECT id, attended_on, entry_at, exit_at, source FROM attendance WHERE contact_id = $1 ORDER BY entry_at DESC LIMIT 60`, [id]);
      const workouts = await q(c, `SELECT id, title, goal, active, created_at, replaced_at FROM workout_plans WHERE contact_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]);
      const diets = await q(c, `SELECT id, calorie_target, restrictions, active, created_at, replaced_at FROM diet_plans WHERE contact_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]);
      const progress = await q(c, `SELECT * FROM member_progress WHERE contact_id = $1 ORDER BY measured_on DESC, created_at DESC LIMIT 60`, [id]);
      const goals = await q(c, `SELECT id, goal, target_weight_kg, target_date, status, created_at FROM fitness_goals WHERE contact_id = $1 ORDER BY created_at DESC`, [id]);
      const result: Record<string, unknown> = { ...this.strip(auth, base), personal, trainerHistory, attendance, workouts, diets, progress, goals };
      if (auth.role !== 'trainer') {
        result.memberships = await q(
          c,
          `SELECT m.id, m.package_name, m.start_date, m.expiry_date, m.package_amount_paise, m.discount_paise, m.final_amount_paise, m.status,
                  COALESCE(sum(p.amount_paise) FILTER (WHERE p.voided_at IS NULL), 0)::int AS paid_paise,
                  (m.final_amount_paise - COALESCE(sum(p.amount_paise) FILTER (WHERE p.voided_at IS NULL), 0))::int AS pending_paise
             FROM memberships m LEFT JOIN payment_transactions p ON p.membership_id = m.id
            WHERE m.contact_id = $1 GROUP BY m.id ORDER BY m.start_date DESC`,
          [id],
        );
        result.payments = await q(
          c,
          `SELECT p.id, p.receipt_no, p.amount_paise, p.method, p.reference, p.received_on, p.voided_at, m.package_name, u.name AS received_by
             FROM payment_transactions p LEFT JOIN memberships m ON m.id = p.membership_id LEFT JOIN users u ON u.id = p.received_by
            WHERE p.contact_id = $1 ORDER BY p.created_at DESC LIMIT 100`,
          [id],
        );
      }
      return result;
    });
  }

  /** Registration, first package, first payment and trainer in one transaction, so nothing is left half-done. */
  async register(auth: AuthContext, body: { member: z.infer<typeof memberInput>; membership?: z.infer<typeof membershipInput>; payment?: { amountPaise: number; method: z.infer<typeof method>; reference?: string }; trainerUserId?: string }) {
    return this.db.withAuth(auth, async (c) => {
      const { contactId, code } = await this.createMemberRows(c, auth, body.member);
      let membership: { id: string; finalPaise: number; expiryDate: string } | null = null;
      let receiptNo: string | null = null;
      if (body.membership) {
        membership = await this.addMembership(c, auth, contactId, body.membership);
        if (body.payment && body.payment.amountPaise > 0) {
          receiptNo = (await this.addPayment(c, auth, { ...body.payment, membershipId: membership.id })).receiptNo;
        }
      }
      if (body.trainerUserId) {
        if (auth.role === 'reception' && !(await this.receptionCanAssign(c))) {
          throw new ForbiddenException({ code: 'NO_ASSIGN', message: 'Only the owner can assign a trainer.' });
        }
        await this.assign(c, auth, contactId, body.trainerUserId);
      }
      return { id: contactId, code, membership, receiptNo };
    });
  }

  async receptionCanAssign(c: PoolClient) {
    const b = await one<{ settings: { receptionCanAssign?: boolean } }>(c, 'SELECT settings FROM businesses LIMIT 1');
    return Boolean(b?.settings?.receptionCanAssign);
  }

  updateMember(auth: AuthContext, id: string, v: Partial<z.infer<typeof memberInput>>) {
    return this.db.withAuth(auth, async (c) => {
      const cur = await one(c, 'SELECT 1 FROM member_profiles WHERE contact_id = $1', [id]);
      if (!cur) throw new NotFoundException();
      if (v.name || v.phone || v.email !== undefined) {
        const normalized = v.phone ? normalizePhone(v.phone) : undefined;
        if (v.phone && !normalized) throw new BadRequestException({ code: 'PHONE', message: 'Enter a valid phone number.' });
        if (normalized) {
          const dup = await one(c, 'SELECT 1 FROM contacts WHERE phone_normalized = $1 AND id <> $2 AND deleted_at IS NULL', [normalized, id]);
          if (dup) throw new ConflictException({ code: 'DUPLICATE', message: 'Another person already has this phone number.' });
        }
        await c.query(
          'UPDATE contacts SET name = COALESCE($2, name), phone = COALESCE($3, phone), phone_normalized = COALESCE($4, phone_normalized), email = COALESCE($5, email), updated_at = now() WHERE id = $1',
          [id, v.name ?? null, v.phone ?? null, normalized ?? null, v.email ?? null],
        );
      }
      await c.query(
        `UPDATE member_profiles SET gender = COALESCE($2, gender), date_of_birth = COALESCE($3, date_of_birth), whatsapp = COALESCE($4, whatsapp),
                address = COALESCE($5, address), emergency_name = COALESCE($6, emergency_name), emergency_phone = COALESCE($7, emergency_phone),
                medical_notes = COALESCE($8, medical_notes), updated_at = now() WHERE contact_id = $1`,
        [id, v.gender ?? null, v.dateOfBirth ?? null, v.whatsapp ?? null, v.address ?? null, v.emergencyName ?? null, v.emergencyPhone ?? null, v.medicalNotes ?? null],
      );
      await audit(c, auth, 'member.update', 'contact', id, {});
    });
  }

  setStatus(auth: AuthContext, id: string, status: 'active' | 'inactive') {
    return this.db.withAuth(auth, async (c) => {
      const r = await c.query('UPDATE member_profiles SET status = $2, updated_at = now() WHERE contact_id = $1', [id, status]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(c, auth, `member.${status === 'active' ? 'activate' : 'deactivate'}`, 'contact', id, {});
    });
  }

  // ---------- membership, payment, receipt ----------

  newMembership(auth: AuthContext, contactId: string, v: z.infer<typeof membershipInput>, payment?: { amountPaise: number; method: z.infer<typeof method>; reference?: string }) {
    return this.db.withAuth(auth, async (c) => {
      const m = await one(c, 'SELECT 1 FROM member_profiles WHERE contact_id = $1', [contactId]);
      if (!m) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Member not found.' });
      const created = await this.addMembership(c, auth, contactId, v);
      let receiptNo: string | null = null;
      if (payment && payment.amountPaise > 0) receiptNo = (await this.addPayment(c, auth, { ...payment, membershipId: created.id })).receiptNo;
      return { ...created, receiptNo };
    });
  }

  cancelMembership(auth: AuthContext, id: string) {
    return this.db.withAuth(auth, async (c) => {
      const paid = await one<{ n: number }>(c, 'SELECT count(*)::int AS n FROM payment_transactions WHERE membership_id = $1 AND voided_at IS NULL', [id]);
      if (paid && paid.n > 0) throw new ConflictException({ code: 'HAS_PAYMENTS', message: 'This membership has payments. Cancel the payments first.' });
      const r = await c.query(`UPDATE memberships SET status = 'cancelled' WHERE id = $1 AND status = 'active'`, [id]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(c, auth, 'membership.cancel', 'membership', id, {});
    });
  }

  pay(auth: AuthContext, v: z.infer<typeof paymentInput>) {
    return this.db.withAuth(auth, (c) => this.addPayment(c, auth, v));
  }

  voidPayment(auth: AuthContext, id: string, reason: string) {
    return this.db.withAuth(auth, async (c) => {
      const r = await c.query('UPDATE payment_transactions SET voided_at = now() WHERE id = $1 AND voided_at IS NULL', [id]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(c, auth, 'payment.void', 'payment', id, { reason });
    });
  }

  listPayments(auth: AuthContext, f: { from?: string; to?: string; method?: string; limit: number }) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT p.id, p.receipt_no, p.amount_paise, p.method, p.reference, p.received_on, p.voided_at,
                c.name AS member_name, mp.member_code, COALESCE(m.package_name, 'Product bill ' || i.invoice_no) AS item, u.name AS received_by
           FROM payment_transactions p
           LEFT JOIN contacts c ON c.id = p.contact_id LEFT JOIN member_profiles mp ON mp.contact_id = c.id
           LEFT JOIN memberships m ON m.id = p.membership_id LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN users u ON u.id = p.received_by
          WHERE ($1::date IS NULL OR p.received_on >= $1) AND ($2::date IS NULL OR p.received_on <= $2) AND ($3::text IS NULL OR p.method = $3)
          ORDER BY p.received_on DESC, p.created_at DESC LIMIT $4`,
        [f.from ?? null, f.to ?? null, f.method ?? null, f.limit],
      ),
    );
  }

  receipt(auth: AuthContext, id: string) {
    return this.db.withAuth(auth, async (c) => {
      const p = await one<Record<string, unknown> & { membershipId: string | null; invoiceId: string | null }>(
        c,
        `SELECT p.id, p.receipt_no, p.amount_paise, p.method, p.reference, p.received_on, p.voided_at, p.membership_id, p.invoice_id,
                c.name AS member_name, mp.member_code, u.name AS received_by
           FROM payment_transactions p LEFT JOIN contacts c ON c.id = p.contact_id LEFT JOIN member_profiles mp ON mp.contact_id = c.id LEFT JOIN users u ON u.id = p.received_by
          WHERE p.id = $1`,
        [id],
      );
      if (!p) throw new NotFoundException();
      const gym = await one(c, 'SELECT name, phone, city FROM businesses LIMIT 1');
      let lines: { item: string; amountPaise: number }[] = [];
      let totalPaise = 0;
      let paidPaise = 0;
      if (p.membershipId) {
        const m = await one<{ packageName: string; final: number; paid: number }>(
          c,
          `SELECT m.package_name, m.final_amount_paise AS final,
                  COALESCE((SELECT sum(amount_paise) FROM payment_transactions x WHERE x.membership_id = m.id AND x.voided_at IS NULL AND x.created_at <= (SELECT created_at FROM payment_transactions WHERE id = $2)), 0)::int AS paid
             FROM memberships m WHERE m.id = $1`,
          [p.membershipId, id],
        );
        lines = [{ item: `${m!.packageName} package`, amountPaise: m!.final }];
        totalPaise = m!.final;
        paidPaise = m!.paid;
      } else if (p.invoiceId) {
        lines = await q(c, `SELECT description AS item, (quantity * unit_price_paise)::int AS amount_paise FROM invoice_items WHERE invoice_id = $1`, [p.invoiceId]);
        const inv = await one<{ total: number; paid: number }>(
          c,
          `SELECT i.total_paise AS total, COALESCE((SELECT sum(amount_paise) FROM payment_transactions x WHERE x.invoice_id = i.id AND x.voided_at IS NULL AND x.created_at <= (SELECT created_at FROM payment_transactions WHERE id = $2)), 0)::int AS paid FROM invoices i WHERE i.id = $1`,
          [p.invoiceId, id],
        );
        totalPaise = inv!.total;
        paidPaise = inv!.paid;
      }
      return { ...p, gym, lines, totalPaise, paidSoFarPaise: paidPaise, pendingPaise: totalPaise - paidPaise };
    });
  }

  // ---------- trainer assignment ----------

  assignTrainer(auth: AuthContext, contactId: string, trainerUserId: string, note?: string) {
    return this.db.withAuth(auth, async (c) => {
      if (auth.role === 'reception' && !(await this.receptionCanAssign(c))) {
        throw new ForbiddenException({ code: 'NO_ASSIGN', message: 'Only the owner can assign a trainer.' });
      }
      const m = await one(c, 'SELECT 1 FROM member_profiles WHERE contact_id = $1', [contactId]);
      if (!m) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Member not found.' });
      await this.assign(c, auth, contactId, trainerUserId, note);
    });
  }

  /** Moves many members at once. With several trainers the members are dealt out in turn, so each gets an equal share. All or nothing. */
  assignMany(auth: AuthContext, contactIds: string[], trainerUserIds: string[], note?: string) {
    return this.db.withAuth(auth, async (c) => {
      if (auth.role === 'reception' && !(await this.receptionCanAssign(c))) {
        throw new ForbiddenException({ code: 'NO_ASSIGN', message: 'Only the owner can assign a trainer.' });
      }
      const ids = [...new Set(contactIds)];
      const trainers = [...new Set(trainerUserIds)];
      let moved = 0;
      let skipped = 0;
      let turn = 0;
      for (const id of ids) {
        const cur = await one<{ trainerUserId: string }>(c, 'SELECT trainer_user_id FROM trainer_assignments WHERE contact_id = $1 AND ended_on IS NULL', [id]);
        const target = trainers[turn++ % trainers.length]!;
        if (cur?.trainerUserId === target) { skipped++; continue; }
        const m = await one(c, 'SELECT 1 FROM member_profiles WHERE contact_id = $1', [id]);
        if (!m) throw new NotFoundException({ code: 'NO_MEMBER', message: 'One of the members was not found.' });
        await this.assign(c, auth, id, target, note);
        moved++;
      }
      return { moved, skipped };
    });
  }

  trainersWithCounts(auth: AuthContext) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT u.id, u.name, t.phone, t.specialisation, t.active,
                (SELECT count(*)::int FROM trainer_assignments a WHERE a.trainer_user_id = u.id AND a.ended_on IS NULL) AS members
           FROM trainers t JOIN users u ON u.id = t.user_id WHERE u.removed_at IS NULL ORDER BY u.name`,
      ),
    );
  }

  // ---------- dashboards ----------

  async dashboard(auth: AuthContext) {
    const t = today();
    return this.db.withAuth(auth, async (c) => {
      const stats = await one<Record<string, number>>(
        c,
        `WITH s AS (SELECT * FROM (${this.memberSelect}) x)
         SELECT (SELECT count(*) FROM s)::int AS total,
                (SELECT count(*) FROM s WHERE state = 'active')::int AS active,
                (SELECT count(*) FROM s WHERE state = 'expired')::int AS expired,
                (SELECT count(*) FROM s WHERE state = 'active' AND expiry_date <= $1::date + 7)::int AS expiring7,
                (SELECT count(DISTINCT contact_id) FROM attendance WHERE attended_on = $1)::int AS today_attendance,
                (SELECT count(*) FROM s WHERE registered_on = $1)::int AS today_registrations,
                COALESCE((SELECT sum(amount_paise) FROM payment_transactions WHERE voided_at IS NULL AND received_on >= date_trunc('month', $1::date) AND received_on < date_trunc('month', $1::date) + interval '1 month'), 0)::bigint AS month_revenue,
                COALESCE((SELECT sum(pending_paise) FROM s WHERE state IN ('active','expired') AND pending_paise > 0), 0)::bigint AS pending_total,
                (SELECT count(*) FROM contacts ct WHERE ct.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.contact_id = ct.id) AND ct.created_at >= now() - interval '7 days')::int AS new_inquiries,
                (SELECT count(*) FROM trainers tt JOIN users uu ON uu.id = tt.user_id WHERE tt.active AND uu.removed_at IS NULL)::int AS trainers`,
        [t],
      );
      const revenue = await q(
        c,
        `SELECT to_char(m, 'Mon') AS label, COALESCE(sum(p.amount_paise), 0)::bigint AS amount_paise
           FROM generate_series(date_trunc('month', $1::date) - interval '5 months', date_trunc('month', $1::date), interval '1 month') m
           LEFT JOIN payment_transactions p ON p.voided_at IS NULL AND p.received_on >= m AND p.received_on < m + interval '1 month'
          GROUP BY m ORDER BY m`,
        [t],
      );
      const attendance = await q(
        c,
        `SELECT to_char(d, 'DD Mon') AS label, count(DISTINCT a.contact_id)::int AS visits
           FROM generate_series($1::date - 13, $1::date, interval '1 day') d LEFT JOIN attendance a ON a.attended_on = d::date GROUP BY d ORDER BY d`,
        [t],
      );
      const split = await q(
        c,
        `SELECT package_name AS label, count(*)::int AS members FROM memberships WHERE status = 'active' AND expiry_date >= $1::date AND start_date <= $1::date GROUP BY package_name ORDER BY members DESC`,
        [t],
      );
      const renewals = await q(
        c,
        `SELECT * FROM (${this.memberSelect}) x WHERE state = 'active' AND expiry_date <= $1::date + 7 ORDER BY expiry_date LIMIT 8`,
        [t],
      );
      const recent = await q(
        c,
        `SELECT * FROM (
           SELECT p.created_at AS at, 'Payment ' || p.receipt_no || ' · ' || COALESCE(c.name, 'Walk-in') AS what, p.amount_paise FROM payment_transactions p LEFT JOIN contacts c ON c.id = p.contact_id WHERE p.voided_at IS NULL
           UNION ALL
           SELECT mp.created_at, 'New member ' || mp.member_code || ' · ' || c.name, NULL FROM member_profiles mp JOIN contacts c ON c.id = mp.contact_id
         ) z ORDER BY at DESC LIMIT 8`,
      );
      const lowStock = await one<{ n: number }>(
        c,
        `SELECT count(*)::int AS n FROM products p WHERE p.active AND p.reorder_level > 0 AND COALESCE((SELECT sum(quantity) FROM stock_movements s WHERE s.product_id = p.id), 0) <= p.reorder_level`,
      );
      return { stats, revenue, attendance, split, renewals, recent, lowStock: lowStock?.n ?? 0, today: t };
    });
  }

  async frontDesk(auth: AuthContext) {
    const t = today();
    return this.db.withAuth(auth, async (c) => {
      const inside = await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM attendance WHERE attended_on = $1 AND exit_at IS NULL`, [t]);
      const expiringToday = await q(c, `SELECT * FROM (${this.memberSelect}) x WHERE state = 'active' AND expiry_date = $1::date ORDER BY name LIMIT 20`, [t]);
      const withPending = await q(c, `SELECT * FROM (${this.memberSelect}) x WHERE pending_paise > 0 AND state IN ('active','expired') ORDER BY pending_paise DESC LIMIT 8`, [t]);
      const settings = await one<{ settings: { receptionCanAssign?: boolean } }>(c, 'SELECT settings FROM businesses LIMIT 1');
      return { insideNow: inside?.n ?? 0, expiringToday, withPending, receptionCanAssign: Boolean(settings?.settings?.receptionCanAssign), today: t };
    });
  }

  async trainerDashboard(auth: AuthContext) {
    const t = today();
    return this.db.withAuth(auth, async (c) => {
      const stats = await one(
        c,
        `WITH s AS (SELECT * FROM (${this.memberSelect}) x)
         SELECT (SELECT count(*) FROM s)::int AS assigned, (SELECT count(*) FROM s WHERE state = 'active')::int AS active,
                (SELECT count(DISTINCT contact_id) FROM attendance WHERE attended_on = $1)::int AS present_today,
                (SELECT count(*) FROM s WHERE NOT EXISTS (SELECT 1 FROM member_progress mpr WHERE mpr.contact_id = s.id AND mpr.measured_on > $1::date - 30))::int AS followups_due`,
        [t],
      );
      const followups = await q(
        c,
        `SELECT s.id, s.name, s.member_code, 'No assessment in 30 days' AS why FROM (${this.memberSelect}) s
          WHERE s.state = 'active' AND NOT EXISTS (SELECT 1 FROM member_progress mpr WHERE mpr.contact_id = s.id AND mpr.measured_on > $1::date - 30) ORDER BY s.name LIMIT 10`,
        [t],
      );
      return { stats, followups, today: t };
    });
  }
}

const packageInput = z.object({
  name: z.string().trim().min(1).max(80),
  months: z.number().int().min(1).max(60).optional(),
  days: z.number().int().min(1).max(1830).optional(),
  pricePaise: money,
  active: z.boolean().default(true),
}).refine((v) => v.months || v.days, 'Give months or days');

const memberQuery = z.object({
  search: z.string().trim().max(100).optional(),
  state: z.enum(['active', 'expired', 'inactive', 'new']).optional(),
  trainerId: uuid.optional(),
  unassigned: z.enum(['1']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const registerSchema = z.object({
  member: memberInput,
  membership: membershipInput.optional(),
  payment: z.object({ amountPaise: money, method, reference: z.string().trim().max(100).optional() }).optional(),
  trainerUserId: uuid.optional(),
});

@Controller()
class GymController {
  constructor(private readonly svc: GymService) {}

  @Get('packages')
  packages(@Auth() a: AuthContext, @Query('all') all?: string) {
    return this.svc.packages(a, all === '1' && a.role === 'owner');
  }
  @Post('packages')
  @OwnerOnly()
  addPackage(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.savePackage(a, null, parse(packageInput, b));
  }
  @Patch('packages/:id')
  @OwnerOnly()
  editPackage(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.savePackage(a, parse(uuid, id), parse(packageInput, b));
  }

  @Get('members')
  @Roles('owner', 'reception', 'trainer')
  members(@Auth() a: AuthContext, @Query() qs: unknown) {
    return this.svc.listMembers(a, parse(memberQuery, qs));
  }
  @Post('members')
  register(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.register(a, parse(registerSchema, b));
  }
  @Get('members/:id')
  @Roles('owner', 'reception', 'trainer')
  member(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.member(a, parse(uuid, id));
  }
  @Patch('members/:id')
  updateMember(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.updateMember(a, parse(uuid, id), parse(memberInput.partial(), b));
  }
  @Post('members/:id/status')
  @OwnerOnly()
  status(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.setStatus(a, parse(uuid, id), parse(z.object({ status: z.enum(['active', 'inactive']) }), b).status);
  }
  @Post('members/:id/memberships')
  renew(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    const v = parse(z.object({ membership: membershipInput, payment: registerSchema.shape.payment }), b);
    return this.svc.newMembership(a, parse(uuid, id), v.membership, v.payment);
  }
  @Post('memberships/:id/cancel')
  @OwnerOnly()
  cancel(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.cancelMembership(a, parse(uuid, id));
  }
  @Post('members/assign-trainers')
  assignMany(@Auth() a: AuthContext, @Body() b: unknown) {
    const v = parse(z.object({ contactIds: z.array(uuid).min(1).max(500), trainerUserIds: z.array(uuid).min(1).max(20), note: z.string().trim().max(300).optional() }), b);
    return this.svc.assignMany(a, v.contactIds, v.trainerUserIds, v.note);
  }
  @Post('members/:id/trainer')
  assign(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    const v = parse(z.object({ trainerUserId: uuid, note: z.string().trim().max(300).optional() }), b);
    return this.svc.assignTrainer(a, parse(uuid, id), v.trainerUserId, v.note);
  }

  @Get('trainers')
  trainers(@Auth() a: AuthContext) {
    return this.svc.trainersWithCounts(a);
  }

  @Post('payments')
  pay(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.pay(a, parse(paymentInput, b));
  }
  @Get('payments')
  payments(@Auth() a: AuthContext, @Query() qs: unknown) {
    return this.svc.listPayments(
      a,
      parse(z.object({ from: isoDate.optional(), to: isoDate.optional(), method: method.optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }), qs),
    );
  }
  @Get('payments/:id/receipt')
  receipt(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.receipt(a, parse(uuid, id));
  }
  @Post('payments/:id/void')
  @OwnerOnly()
  voidPayment(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.voidPayment(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(200) }), b).reason);
  }

  @Get('dashboard')
  @OwnerOnly()
  dashboard(@Auth() a: AuthContext) {
    return this.svc.dashboard(a);
  }
  @Get('front-desk')
  frontDesk(@Auth() a: AuthContext) {
    return this.svc.frontDesk(a);
  }
  @Get('trainer/dashboard')
  @Roles('trainer')
  trainerDashboard(@Auth() a: AuthContext) {
    return this.svc.trainerDashboard(a);
  }
}

@Module({ controllers: [GymController], providers: [GymService], exports: [GymService] })
export class GymModule {}
