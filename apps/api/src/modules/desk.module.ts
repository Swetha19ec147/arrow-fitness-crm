import { createHash, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import { normalizePhone } from '@arrow/core';
import { Auth, AuthContext, OwnerOnly, Public, RateLimit, Roles } from '../common/auth';
import { randomBytes } from 'node:crypto';
import { verifyPassword } from '../common/password';
import { audit, isoDate, parse, uuid } from '../common/util';
import { DbService, one, q } from '../db/db.service';
import { GymModule, GymService, today } from './gym.module';

const method = z.enum(['cash', 'upi', 'card', 'bank_transfer']);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// ============================================================ inquiries

const inquiryInput = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(5).max(30),
  email: z.string().trim().email().max(200).optional().or(z.literal('').transform(() => undefined)),
  source: z.enum(['walk_in', 'phone', 'website', 'instagram', 'facebook', 'referral', 'other']).default('walk_in'),
  note: z.string().trim().max(1000).optional(),
});

@Injectable()
export class InquiryService {
  constructor(private readonly db: DbService) {}

  stages(auth: AuthContext) {
    return this.db.withAuth(auth, (c) => q(c, 'SELECT id, key, name, position, is_won, is_lost FROM pipeline_stages ORDER BY position'));
  }

  list(auth: AuthContext, status?: string) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT c.id, c.name, c.phone, c.email, c.source, c.fields->>'note' AS note, c.created_at, s.key AS status, s.name AS status_name,
                (SELECT count(*)::int FROM activities a WHERE a.contact_id = c.id) AS touches
           FROM contacts c JOIN pipeline_stages s ON s.id = c.stage_id
          WHERE c.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.contact_id = c.id)
            AND ($1::text IS NULL OR s.key = $1)
          ORDER BY c.created_at DESC LIMIT 300`,
        [status ?? null],
      ),
    );
  }

  create(auth: AuthContext, v: z.infer<typeof inquiryInput>) {
    const normalized = normalizePhone(v.phone);
    if (!normalized) throw new BadRequestException({ code: 'PHONE', message: 'Enter a valid phone number.' });
    return this.db.withAuth(auth, async (c) => {
      const dup = await one<{ name: string }>(c, 'SELECT name FROM contacts WHERE phone_normalized = $1 AND deleted_at IS NULL', [normalized]);
      if (dup) throw new ConflictException({ code: 'DUPLICATE', message: `${dup.name} already has this phone number.` });
      const row = await one<{ id: string }>(
        c,
        `INSERT INTO contacts (business_id, name, phone, phone_normalized, email, source, created_by, fields, stage_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT id FROM pipeline_stages WHERE key = 'new')) RETURNING id`,
        [auth.businessId, v.name, v.phone, normalized, v.email ?? null, v.source, auth.userId, JSON.stringify(v.note ? { note: v.note } : {})],
      );
      await audit(c, auth, 'inquiry.create', 'contact', row!.id, {});
      return { id: row!.id };
    });
  }

  update(auth: AuthContext, id: string, v: { status?: string; note?: string }) {
    return this.db.withAuth(auth, async (c) => {
      const cur = await one<{ memberCode: string | null }>(
        c,
        `SELECT (SELECT member_code FROM member_profiles mp WHERE mp.contact_id = c.id) AS member_code FROM contacts c WHERE c.id = $1 AND c.deleted_at IS NULL`,
        [id],
      );
      if (!cur) throw new NotFoundException();
      if (cur.memberCode) throw new BadRequestException({ code: 'IS_MEMBER', message: 'This person is already a member.' });
      if (v.status) {
        if (v.status === 'joined') {
          throw new BadRequestException({ code: 'USE_REGISTER', message: 'Use "Join as member" to register them. That sets Joined.' });
        }
        const r = await c.query('UPDATE contacts SET stage_id = (SELECT id FROM pipeline_stages WHERE key = $2), updated_at = now() WHERE id = $1', [id, v.status]);
        if (!r.rowCount) throw new NotFoundException();
        await c.query(`INSERT INTO activities (business_id, contact_id, user_id, kind, body) VALUES ($1, $2, $3, 'status', $4)`, [auth.businessId, id, auth.userId, v.status]);
      }
      if (v.note !== undefined) {
        await c.query(`UPDATE contacts SET fields = jsonb_set(fields, '{note}', to_jsonb($2::text)), updated_at = now() WHERE id = $1`, [id, v.note]);
      }
      await audit(c, auth, 'inquiry.update', 'contact', id, v);
    });
  }
}

// ============================================================ attendance and the biometric adapter

/** One punch from a device, whatever the device speaks. */
export interface Punch {
  eventId: string;
  biometricRef: string;
  at: Date;
}

/**
 * Adapters turn a device's own payload into Punch rows. No real device was chosen when this was built, so only two exist:
 *  - mock: generates test punches (used for demos and tests; rows are marked source 'mock')
 *  - generic_http: accepts {events:[{eventId, biometricRef, at}]}. A real device (ZKTeco, eSSL, Hikvision, ...) is added
 *    later by writing one more adapter that maps that vendor's payload to Punch rows; nothing else changes.
 */
export const ADAPTERS: Record<string, { source: 'biometric' | 'mock'; parse: (body: unknown) => Punch[] }> = {
  generic_http: {
    source: 'biometric',
    parse: (body) => {
      const schema = z.object({ events: z.array(z.object({ eventId: z.string().min(1).max(100), biometricRef: z.string().min(1).max(100), at: z.string().datetime({ offset: true }) })).min(1).max(500) });
      return schema.parse(body).events.map((e) => ({ eventId: e.eventId, biometricRef: e.biometricRef, at: new Date(e.at) }));
    },
  },
  mock: {
    source: 'mock',
    parse: (body) => ADAPTERS.generic_http.parse(body),
  },
};

@Injectable()
export class AttendanceService {
  constructor(private readonly db: DbService) {}

  /** Entry if the member is not inside; exit if they are. A repeated device event (same id) does nothing. */
  async record(c: import('pg').PoolClient, businessId: string, contactId: string, at: Date, source: 'manual' | 'biometric' | 'mock', deviceId: string | null, eventId: string | null) {
    if (eventId && deviceId) {
      const seen = await one(c, 'SELECT 1 FROM attendance WHERE device_id = $1 AND (device_event_id = $2 OR exit_device_event_id = $2)', [deviceId, eventId]);
      if (seen) return 'duplicate' as const;
    }
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: (await one<{ timezone: string }>(c, 'SELECT timezone FROM businesses WHERE id = $1', [businessId]))!.timezone }).format(at);
    const open = await one<{ id: string; entryAt: Date }>(c, 'SELECT id, entry_at FROM attendance WHERE contact_id = $1 AND attended_on = $2 AND exit_at IS NULL ORDER BY entry_at DESC LIMIT 1', [contactId, day]);
    if (open && at > open.entryAt && at.getTime() - open.entryAt.getTime() > 60_000) {
      await c.query('UPDATE attendance SET exit_at = $2, exit_device_event_id = $3 WHERE id = $1', [open.id, at, eventId]);
      return 'exit' as const;
    }
    if (open) return 'duplicate' as const;
    await c.query(
      'INSERT INTO attendance (business_id, contact_id, device_id, attended_on, entry_at, source, device_event_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [businessId, contactId, deviceId, day, at, source, eventId],
    );
    return 'entry' as const;
  }

  /** Front-desk check-in. An expired member needs the owner's PIN (or the owner). */
  async checkIn(auth: AuthContext, contactId: string, override?: { pin?: string }) {
    return this.db.withAuth(auth, async (c) => {
      const m = await one<{ state: string; name: string; pending: number | null }>(
        c,
        `SELECT c.name, CASE WHEN mp.status = 'inactive' THEN 'inactive'
                 WHEN NOT EXISTS (SELECT 1 FROM memberships x WHERE x.contact_id = c.id AND x.status = 'active') THEN 'new'
                 WHEN EXISTS (SELECT 1 FROM memberships x WHERE x.contact_id = c.id AND x.status = 'active' AND x.start_date <= $2 AND x.expiry_date >= $2) THEN 'active' ELSE 'expired' END AS state
           FROM contacts c JOIN member_profiles mp ON mp.contact_id = c.id WHERE c.id = $1`,
        [contactId, today()],
      );
      if (!m) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Member not found.' });
      if (m.state !== 'active') {
        let allowed = auth.role === 'owner';
        if (!allowed && override?.pin) {
          const b = await one<{ settings: { ownerPinHash?: string } }>(c, 'SELECT settings FROM businesses LIMIT 1');
          allowed = Boolean(b?.settings?.ownerPinHash) && (await verifyPassword(override.pin, b!.settings.ownerPinHash!));
          if (!allowed) throw new ForbiddenException({ code: 'BAD_PIN', message: 'That owner PIN is not right.' });
        }
        if (!allowed) {
          throw new ConflictException({ code: 'NOT_ACTIVE', message: m.state === 'inactive' ? 'This member is deactivated.' : m.state === 'new' ? 'This member has no membership yet.' : 'This membership has expired.', state: m.state });
        }
        await audit(c, auth, 'attendance.override', 'contact', contactId, { state: m.state });
      }
      const res = await this.record(c, auth.businessId, contactId, new Date(), 'manual', null, null);
      if (res === 'duplicate') throw new ConflictException({ code: 'INSIDE', message: `${m.name} is already inside.` });
      return { result: res, name: m.name };
    });
  }

  checkOut(auth: AuthContext, contactId: string) {
    return this.db.withAuth(auth, async (c) => {
      const open = await one<{ id: string }>(c, 'SELECT id FROM attendance WHERE contact_id = $1 AND exit_at IS NULL AND attended_on = $2 ORDER BY entry_at DESC LIMIT 1', [contactId, today()]);
      if (!open) throw new ConflictException({ code: 'NOT_INSIDE', message: 'This member is not checked in today.' });
      await c.query('UPDATE attendance SET exit_at = now() WHERE id = $1', [open.id]);
    });
  }

  list(auth: AuthContext, f: { from: string; to: string }) {
    return this.db.withAuth(auth, async (c) => {
      const rows = await q(
        c,
        `SELECT a.id, mp.member_code, c.name, a.attended_on, a.entry_at, a.exit_at, a.source,
                CASE WHEN a.exit_at IS NULL THEN NULL ELSE round(extract(epoch FROM a.exit_at - a.entry_at) / 60)::int END AS minutes
           FROM attendance a JOIN contacts c ON c.id = a.contact_id JOIN member_profiles mp ON mp.contact_id = c.id
          WHERE a.attended_on BETWEEN $1 AND $2 ORDER BY a.entry_at DESC LIMIT 1000`,
        [f.from, f.to],
      );
      const perHour = await q(
        c,
        `SELECT extract(hour FROM a.entry_at AT TIME ZONE (SELECT timezone FROM businesses LIMIT 1))::int AS hour, count(*)::int AS visits
           FROM attendance a WHERE a.attended_on BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,
        [f.from, f.to],
      );
      return { rows, perHour };
    });
  }

  devices(auth: AuthContext) {
    return this.db.withAuth(auth, (c) => q(c, 'SELECT id, name, adapter, active, last_seen_at, created_at FROM biometric_devices ORDER BY created_at'));
  }

  async addDevice(auth: AuthContext, name: string, adapter: string) {
    const secret = randomBytes(24).toString('base64url');
    const id = await this.db.withAuth(auth, async (c) => {
      const row = await one<{ id: string }>(c, 'INSERT INTO biometric_devices (business_id, name, adapter, secret_hash) VALUES ($1, $2, $3, $4) RETURNING id', [auth.businessId, name, adapter, sha(secret)]);
      await audit(c, auth, 'device.create', 'device', row!.id, { adapter });
      return row!.id;
    });
    // The secret is shown once; only its hash is stored.
    return { id, secret };
  }

  setBiometricRef(auth: AuthContext, contactId: string, ref: string | null) {
    return this.db.withAuth(auth, async (c) => {
      if (ref) {
        const taken = await one(c, 'SELECT 1 FROM member_profiles WHERE biometric_ref = $1 AND contact_id <> $2', [ref, contactId]);
        if (taken) throw new ConflictException({ code: 'REF_TAKEN', message: 'Another member already has this device number.' });
      }
      const r = await c.query('UPDATE member_profiles SET biometric_ref = $2 WHERE contact_id = $1', [contactId, ref]);
      if (!r.rowCount) throw new NotFoundException();
    });
  }

  /** The device calls this with its secret. Unknown fingerprints are reported back, never guessed. */
  async ingest(deviceId: string, secret: string | undefined, body: unknown) {
    const dev = await one<{ id: string; businessId: string; adapter: string; secretHash: string; active: boolean }>(this.db.admin, 'SELECT id, business_id, adapter, secret_hash, active FROM biometric_devices WHERE id = $1', [deviceId]);
    const given = Buffer.from(sha(secret ?? ''));
    const want = Buffer.from(dev?.secretHash ?? sha('x'));
    if (!dev || !dev.active || given.length !== want.length || !timingSafeEqual(given, want)) throw new UnauthorizedException({ code: 'BAD_DEVICE', message: 'Device not recognised.' });
    const adapter = ADAPTERS[dev.adapter];
    let punches: Punch[];
    try {
      punches = adapter.parse(body);
    } catch {
      throw new BadRequestException({ code: 'BAD_PAYLOAD', message: 'The punch data is not in the expected format.' });
    }
    const out = { entries: 0, exits: 0, duplicates: 0, unmatched: [] as string[] };
    await this.db.adminTx(async (c) => {
      await c.query('UPDATE biometric_devices SET last_seen_at = now() WHERE id = $1', [dev.id]);
      for (const p of punches.sort((a, b) => a.at.getTime() - b.at.getTime())) {
        const m = await one<{ contactId: string }>(c, 'SELECT contact_id FROM member_profiles WHERE business_id = $1 AND biometric_ref = $2', [dev.businessId, p.biometricRef]);
        if (!m) {
          out.unmatched.push(p.biometricRef);
          continue;
        }
        const r = await this.record(c, dev.businessId, m.contactId, p.at, adapter.source, dev.id, p.eventId);
        if (r === 'entry') out.entries++;
        else if (r === 'exit') out.exits++;
        else out.duplicates++;
      }
    });
    return out;
  }

  /** Mock adapter: pretends a device sent punches for some members that have a device number. */
  async mockPunches(auth: AuthContext, deviceId: string, count: number) {
    const dev = await this.db.withAuth(auth, (c) => one<{ adapter: string }>(c, 'SELECT adapter FROM biometric_devices WHERE id = $1', [deviceId]));
    if (!dev) throw new NotFoundException();
    if (dev.adapter !== 'mock') throw new BadRequestException({ code: 'NOT_MOCK', message: 'Only the mock device can make test punches.' });
    const members = await this.db.withAuth(auth, (c) =>
      q<{ biometricRef: string }>(c, `SELECT mp.biometric_ref FROM member_profiles mp WHERE mp.biometric_ref IS NOT NULL AND mp.status = 'active' LIMIT $1`, [count]),
    );
    if (!members.length) throw new BadRequestException({ code: 'NO_REFS', message: 'No member has a device number yet. Set one on a member profile first.' });
    const now = Date.now();
    const events = members.map((m, i) => ({ eventId: `mock-${now}-${i}`, biometricRef: m.biometricRef, at: new Date(now - i * 1000).toISOString() }));
    // Runs through the same parse and record path a real device uses, so the mock exercises the real flow.
    return this.ingestTrusted(deviceId, { events });
  }

  private async ingestTrusted(deviceId: string, body: unknown) {
    const dev = (await one<{ id: string; businessId: string; adapter: string }>(this.db.admin, 'SELECT id, business_id, adapter FROM biometric_devices WHERE id = $1', [deviceId]))!;
    const adapter = ADAPTERS[dev.adapter];
    const punches = adapter.parse(body);
    const out = { entries: 0, exits: 0, duplicates: 0, unmatched: [] as string[] };
    await this.db.adminTx(async (c) => {
      for (const p of punches) {
        const m = await one<{ contactId: string }>(c, 'SELECT contact_id FROM member_profiles WHERE business_id = $1 AND biometric_ref = $2', [dev.businessId, p.biometricRef]);
        if (!m) { out.unmatched.push(p.biometricRef); continue; }
        const r = await this.record(c, dev.businessId, m.contactId, p.at, adapter.source, dev.id, p.eventId);
        if (r === 'entry') out.entries++; else if (r === 'exit') out.exits++; else out.duplicates++;
      }
    });
    return out;
  }
}

// ============================================================ products, stock and bills

const productInput = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(60).optional(),
  sku: z.string().trim().max(60).optional().or(z.literal('').transform(() => undefined)),
  pricePaise: z.number().int().min(0).max(100_000_000),
  costPaise: z.number().int().min(0).max(100_000_000).optional(),
  gstPercent: z.number().min(0).max(40).default(0),
  reorderLevel: z.number().int().min(0).max(100_000).default(0),
  active: z.boolean().default(true),
});

const billInput = z.object({
  contactId: uuid.optional(),
  customerName: z.string().trim().max(120).optional(),
  items: z.array(z.object({ productId: uuid, quantity: z.number().int().min(1).max(1000) })).min(1).max(50),
  discountPaise: z.number().int().min(0).max(100_000_000).default(0),
  payment: z.object({ method, reference: z.string().trim().max(100).optional() }),
});

@Injectable()
export class ProductService {
  constructor(
    private readonly db: DbService,
    private readonly gym: GymService,
  ) {}

  list(auth: AuthContext, all: boolean) {
    return this.db.withAuth(auth, (c) =>
      q(
        c,
        `SELECT p.id, p.name, p.sku, pc.name AS category, p.price_paise, p.cost_paise, p.gst_percent, p.reorder_level, p.active,
                COALESCE((SELECT sum(quantity) FROM stock_movements s WHERE s.product_id = p.id), 0)::int AS in_stock
           FROM products p LEFT JOIN product_categories pc ON pc.id = p.category_id ${all ? '' : 'WHERE p.active'} ORDER BY p.name`,
      ),
    );
  }

  async save(auth: AuthContext, id: string | null, v: z.infer<typeof productInput>) {
    return this.db.withAuth(auth, async (c) => {
      let categoryId: string | null = null;
      if (v.category) {
        categoryId = (await one<{ id: string }>(c, `INSERT INTO product_categories (business_id, name) VALUES ($1, $2) ON CONFLICT (business_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [auth.businessId, v.category]))!.id;
      }
      try {
        if (id) {
          const r = await c.query('UPDATE products SET name = $2, category_id = $3, sku = $4, price_paise = $5, cost_paise = $6, gst_percent = $7, reorder_level = $8, active = $9 WHERE id = $1', [id, v.name, categoryId, v.sku ?? null, v.pricePaise, v.costPaise ?? null, v.gstPercent, v.reorderLevel, v.active]);
          if (!r.rowCount) throw new NotFoundException();
          await audit(c, auth, 'product.update', 'product', id, { price: v.pricePaise });
          return { id };
        }
        const row = await one<{ id: string }>(c, 'INSERT INTO products (business_id, name, category_id, sku, price_paise, cost_paise, gst_percent, reorder_level, active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id', [auth.businessId, v.name, categoryId, v.sku ?? null, v.pricePaise, v.costPaise ?? null, v.gstPercent, v.reorderLevel, v.active]);
        await audit(c, auth, 'product.create', 'product', row!.id, {});
        return { id: row!.id };
      } catch (err) {
        if ((err as { code?: string }).code === '23505') throw new ConflictException({ code: 'SKU', message: 'Another product already uses this code.' });
        throw err;
      }
    });
  }

  /** Stock only changes through a movement: received (+), adjusted or damaged (−/+), sold (−) or returned (+). */
  move(auth: AuthContext, productId: string, quantity: number, reason: 'purchase' | 'adjustment' | 'damaged', note?: string) {
    return this.db.withAuth(auth, async (c) => {
      const p = await one<{ inStock: number }>(c, `SELECT COALESCE((SELECT sum(quantity) FROM stock_movements WHERE product_id = p.id), 0)::int AS in_stock FROM products p WHERE p.id = $1 FOR UPDATE`, [productId]);
      if (!p) throw new NotFoundException({ code: 'NO_PRODUCT', message: 'Product not found.' });
      if (p.inStock + quantity < 0) throw new BadRequestException({ code: 'NEGATIVE', message: `Only ${p.inStock} in stock, so you cannot remove ${-quantity}.` });
      await c.query('INSERT INTO stock_movements (business_id, product_id, quantity, reason, note, created_by) VALUES ($1, $2, $3, $4, $5, $6)', [auth.businessId, productId, quantity, reason, note ?? null, auth.userId]);
      await audit(c, auth, 'stock.move', 'product', productId, { quantity, reason });
    });
  }

  movements(auth: AuthContext, productId: string) {
    return this.db.withAuth(auth, (c) => q(c, `SELECT s.id, s.quantity, s.reason, s.note, s.created_at, u.name AS by FROM stock_movements s LEFT JOIN users u ON u.id = s.created_by WHERE s.product_id = $1 ORDER BY s.created_at DESC LIMIT 100`, [productId]));
  }

  /**
   * A bill. Prices come from the product list on the server (a browser cannot name its own price), stock is checked
   * under a lock, and the sale, stock movements and payment all succeed together or not at all.
   */
  bill(auth: AuthContext, v: z.infer<typeof billInput>) {
    return this.db.withAuth(auth, async (c) => {
      const ids = [...new Set(v.items.map((i) => i.productId))].sort();
      const prods = await q<{ id: string; name: string; pricePaise: number; gstPercent: string; active: boolean; inStock: number }>(
        c,
        `SELECT p.id, p.name, p.price_paise, p.gst_percent, p.active, COALESCE((SELECT sum(quantity) FROM stock_movements s WHERE s.product_id = p.id), 0)::int AS in_stock
           FROM products p WHERE p.id = ANY($1) ORDER BY p.id FOR UPDATE OF p`,
        [ids],
      );
      const byId = new Map(prods.map((p) => [p.id, p]));
      const need = new Map<string, number>();
      for (const i of v.items) need.set(i.productId, (need.get(i.productId) ?? 0) + i.quantity);
      let total = 0;
      let tax = 0;
      for (const [pid, qty] of need) {
        const p = byId.get(pid);
        if (!p || !p.active) throw new BadRequestException({ code: 'NO_PRODUCT', message: 'A product on this bill is not available.' });
        if (p.inStock < qty) throw new ConflictException({ code: 'NO_STOCK', message: `Only ${p.inStock} of ${p.name} in stock.` });
        total += p.pricePaise * qty;
        // Prices include GST; the tax part is shown on the bill.
        tax += Math.round((p.pricePaise * qty * Number(p.gstPercent)) / (100 + Number(p.gstPercent)));
      }
      if (v.discountPaise > total) throw new BadRequestException({ code: 'DISCOUNT', message: 'The discount cannot be more than the bill.' });
      const payable = total - v.discountPaise;
      let customer = v.customerName ?? null;
      if (v.contactId) {
        const m = await one<{ name: string }>(c, 'SELECT name FROM contacts WHERE id = $1 AND deleted_at IS NULL', [v.contactId]);
        if (!m) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Member not found.' });
        customer = m.name;
      }
      const invoiceNo = `B-${String(await this.gym.nextCode(c, auth.businessId, 'invoice')).padStart(4, '0')}`;
      const inv = (await one<{ id: string }>(c, 'INSERT INTO invoices (business_id, invoice_no, contact_id, customer_name, total_paise, discount_paise, tax_paise, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [auth.businessId, invoiceNo, v.contactId ?? null, customer, payable, v.discountPaise, tax, auth.userId]))!;
      for (const i of v.items) {
        const p = byId.get(i.productId)!;
        await c.query('INSERT INTO invoice_items (business_id, invoice_id, product_id, description, quantity, unit_price_paise, gst_percent) VALUES ($1, $2, $3, $4, $5, $6, $7)', [auth.businessId, inv.id, p.id, p.name, i.quantity, p.pricePaise, p.gstPercent]);
      }
      for (const [pid, qty] of need) {
        await c.query(`INSERT INTO stock_movements (business_id, product_id, quantity, reason, invoice_id, created_by) VALUES ($1, $2, $3, 'sale', $4, $5)`, [auth.businessId, pid, -qty, inv.id, auth.userId]);
      }
      let receipt: { id: string; receiptNo: string } | null = null;
      if (payable > 0) receipt = await this.gym.addPayment(c, auth, { invoiceId: inv.id, amountPaise: payable, method: v.payment.method, reference: v.payment.reference });
      await audit(c, auth, 'invoice.create', 'invoice', inv.id, { invoiceNo, total: payable });
      return { id: inv.id, invoiceNo, totalPaise: payable, taxPaise: tax, paymentId: receipt?.id ?? null, receiptNo: receipt?.receiptNo ?? null };
    });
  }

  invoices(auth: AuthContext) {
    return this.db.withAuth(auth, (c) =>
      q(c, `SELECT i.id, i.invoice_no, COALESCE(i.customer_name, 'Walk-in') AS customer, i.total_paise, i.status, i.created_at FROM invoices i ORDER BY i.created_at DESC LIMIT 100`),
    );
  }

  invoice(auth: AuthContext, id: string) {
    return this.db.withAuth(auth, async (c) => {
      const inv = await one(c, `SELECT i.id, i.invoice_no, COALESCE(i.customer_name, 'Walk-in') AS customer, i.total_paise, i.discount_paise, i.tax_paise, i.status, i.created_at FROM invoices i WHERE i.id = $1`, [id]);
      if (!inv) throw new NotFoundException();
      const items = await q(c, `SELECT description, quantity, unit_price_paise, (quantity * unit_price_paise)::int AS line_paise FROM invoice_items WHERE invoice_id = $1`, [id]);
      const payments = await q(c, `SELECT id, receipt_no, amount_paise, method FROM payment_transactions WHERE invoice_id = $1 AND voided_at IS NULL`, [id]);
      const gym = await one(c, 'SELECT name, phone, city FROM businesses LIMIT 1');
      return { ...inv, items, payments, gym };
    });
  }

  /** A returned bill: stock goes back and the payments are voided. The bill and its history stay. */
  voidBill(auth: AuthContext, id: string, reason: string) {
    return this.db.withAuth(auth, async (c) => {
      const inv = await one<{ status: string }>(c, 'SELECT status FROM invoices WHERE id = $1 FOR UPDATE', [id]);
      if (!inv) throw new NotFoundException();
      if (inv.status === 'void') throw new ConflictException({ code: 'ALREADY', message: 'This bill is already cancelled.' });
      await c.query(`UPDATE invoices SET status = 'void' WHERE id = $1`, [id]);
      await c.query(`UPDATE payment_transactions SET voided_at = now() WHERE invoice_id = $1 AND voided_at IS NULL`, [id]);
      await c.query(
        `INSERT INTO stock_movements (business_id, product_id, quantity, reason, invoice_id, note, created_by)
         SELECT business_id, product_id, quantity, 'return', invoice_id, 'Bill cancelled', $2 FROM invoice_items WHERE invoice_id = $1 AND product_id IS NOT NULL`,
        [id, auth.userId],
      );
      await audit(c, auth, 'invoice.void', 'invoice', id, { reason });
    });
  }
}

// ============================================================ controllers

@Controller()
class DeskController {
  constructor(
    private readonly inquiries: InquiryService,
    private readonly attendance: AttendanceService,
    private readonly products: ProductService,
  ) {}

  @Get('inquiries/stages')
  stages(@Auth() a: AuthContext) {
    return this.inquiries.stages(a);
  }
  @Get('inquiries')
  inquiryList(@Auth() a: AuthContext, @Query('status') status?: string) {
    return this.inquiries.list(a, status);
  }
  @Post('inquiries')
  inquiryCreate(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.inquiries.create(a, parse(inquiryInput, b));
  }
  @Patch('inquiries/:id')
  inquiryUpdate(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.inquiries.update(a, parse(uuid, id), parse(z.object({ status: z.enum(['new', 'contacted', 'follow_up', 'trial_booked', 'lost']).optional(), note: z.string().trim().max(1000).optional() }), b));
  }

  @Post('attendance/check-in')
  @RateLimit(60, 60)
  checkIn(@Auth() a: AuthContext, @Body() b: unknown) {
    const v = parse(z.object({ contactId: uuid, pin: z.string().min(4).max(12).optional() }), b);
    return this.attendance.checkIn(a, v.contactId, { pin: v.pin });
  }
  @Post('attendance/check-out')
  checkOut(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.attendance.checkOut(a, parse(z.object({ contactId: uuid }), b).contactId);
  }
  @Get('attendance')
  @Roles('owner', 'reception', 'trainer')
  attendanceList(@Auth() a: AuthContext, @Query() qs: unknown) {
    const t = today();
    const v = parse(z.object({ from: isoDate.optional(), to: isoDate.optional() }), qs);
    return this.attendance.list(a, { from: v.from ?? t, to: v.to ?? v.from ?? t });
  }
  @Get('devices')
  @OwnerOnly()
  devices(@Auth() a: AuthContext) {
    return this.attendance.devices(a);
  }
  @Post('devices')
  @OwnerOnly()
  addDevice(@Auth() a: AuthContext, @Body() b: unknown) {
    const v = parse(z.object({ name: z.string().trim().min(1).max(80), adapter: z.enum(['mock', 'generic_http']) }), b);
    return this.attendance.addDevice(a, v.name, v.adapter);
  }
  @Post('devices/:id/mock-punches')
  @OwnerOnly()
  mock(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.attendance.mockPunches(a, parse(uuid, id), parse(z.object({ count: z.number().int().min(1).max(50).default(5) }), b ?? {}).count);
  }
  @Patch('members/:id/biometric')
  @OwnerOnly()
  biometric(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.attendance.setBiometricRef(a, parse(uuid, id), parse(z.object({ ref: z.string().trim().max(100).nullable() }), b).ref || null);
  }
  /** The device (not a person) calls this with its own secret. */
  @Post('device/:id/punches')
  @Public()
  @RateLimit(120, 60)
  ingest(@Param('id') id: string, @Headers('x-device-secret') secret: string | undefined, @Body() b: unknown) {
    return this.attendance.ingest(parse(uuid, id), secret, b);
  }

  @Get('products')
  productList(@Auth() a: AuthContext, @Query('all') all?: string) {
    return this.products.list(a, all === '1' && a.role === 'owner');
  }
  @Post('products')
  @OwnerOnly()
  productAdd(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.products.save(a, null, parse(productInput, b));
  }
  @Patch('products/:id')
  @OwnerOnly()
  productEdit(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.products.save(a, parse(uuid, id), parse(productInput, b));
  }
  @Post('stock/receive')
  receive(@Auth() a: AuthContext, @Body() b: unknown) {
    const v = parse(z.object({ productId: uuid, quantity: z.number().int().min(1).max(100_000), note: z.string().trim().max(200).optional() }), b);
    return this.products.move(a, v.productId, v.quantity, 'purchase', v.note);
  }
  @Post('stock/adjust')
  @OwnerOnly()
  adjust(@Auth() a: AuthContext, @Body() b: unknown) {
    const v = parse(z.object({ productId: uuid, quantity: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'Enter a quantity'), reason: z.enum(['adjustment', 'damaged']), note: z.string().trim().max(200).optional() }), b);
    return this.products.move(a, v.productId, v.reason === 'damaged' ? -Math.abs(v.quantity) : v.quantity, v.reason, v.note);
  }
  @Get('products/:id/movements')
  @OwnerOnly()
  movements(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.products.movements(a, parse(uuid, id));
  }
  @Post('invoices')
  bill(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.products.bill(a, parse(billInput, b));
  }
  @Get('invoices')
  invoices(@Auth() a: AuthContext) {
    return this.products.invoices(a);
  }
  @Get('invoices/:id')
  invoice(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.products.invoice(a, parse(uuid, id));
  }
  @Post('invoices/:id/void')
  @OwnerOnly()
  voidBill(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.products.voidBill(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(200) }), b).reason);
  }
}

@Module({ imports: [GymModule], controllers: [DeskController], providers: [InquiryService, AttendanceService, ProductService] })
export class DeskModule {}
