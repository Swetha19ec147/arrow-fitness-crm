import { Controller, Get, Injectable, Module, NotFoundException } from '@nestjs/common';
import { Auth, AuthContext, Roles } from '../common/auth';
import { DbService, one, q } from '../db/db.service';

/*
 * The member's own page. Read-only: a member can look at their plan, payments, visits and the plans their trainer made.
 * Every query here is also fenced by the database (migration 017, app.member_id), so even a mistake in this file
 * cannot show another member's rows.
 */

@Injectable()
export class PortalService {
  constructor(private readonly db: DbService) {}

  async overview(auth: AuthContext) {
    const id = auth.contactId!;
    const data = await this.db.withAuth(auth, async (c) => {
      const profile = await one<{ name: string }>(
        c,
        `SELECT c.name, c.phone, c.email, p.member_code, p.registered_on, p.status
           FROM contacts c JOIN member_profiles p ON p.contact_id = c.id WHERE c.id = $1`,
        [id],
      );
      if (!profile) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Your member record was not found. Please ask the front desk.' });

      const memberships = await q(
        c,
        `SELECT m.id, m.package_name, m.start_date, m.expiry_date, m.final_amount_paise, m.status,
                COALESCE((SELECT sum(t.amount_paise) FROM payment_transactions t WHERE t.membership_id = m.id AND t.voided_at IS NULL), 0)::int AS paid_paise
           FROM memberships m WHERE m.contact_id = $1 ORDER BY m.expiry_date DESC, m.created_at DESC LIMIT 24`,
        [id],
      );
      const payments = await q(
        c,
        `SELECT t.id, t.receipt_no, t.amount_paise, t.method, t.reference, t.received_on, m.package_name
           FROM payment_transactions t LEFT JOIN memberships m ON m.id = t.membership_id
          WHERE t.contact_id = $1 AND t.voided_at IS NULL ORDER BY t.received_on DESC, t.created_at DESC LIMIT 100`,
        [id],
      );
      const visits = await q(c, `SELECT id, attended_on, entry_at, exit_at FROM attendance WHERE contact_id = $1 ORDER BY entry_at DESC LIMIT 60`, [id]);
      const month = await one<{ n: number }>(c, `SELECT count(*)::int AS n FROM attendance WHERE contact_id = $1 AND attended_on >= date_trunc('month', CURRENT_DATE)`, [id]);

      const workout = await one<{ id: string }>(c, `SELECT id, title, goal, notes, created_at FROM workout_plans WHERE contact_id = $1 AND active ORDER BY created_at DESC LIMIT 1`, [id]);
      const exercises = workout
        ? await q(c, 'SELECT weekday, position, exercise, sets, reps, duration_minutes, notes FROM workout_exercises WHERE plan_id = $1 ORDER BY weekday, position', [workout.id])
        : [];
      const diet = await one<{ id: string }>(c, `SELECT id, calorie_target, restrictions, notes, created_at FROM diet_plans WHERE contact_id = $1 AND active ORDER BY created_at DESC LIMIT 1`, [id]);
      const meals = diet ? await q(c, 'SELECT meal, description FROM diet_plan_meals WHERE diet_plan_id = $1', [diet.id]) : [];
      const goals = await q(c, `SELECT id, goal, target_weight_kg, target_date, status FROM fitness_goals WHERE contact_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]);
      const progress = await q(
        c,
        `SELECT id, measured_on, weight_kg, height_cm, chest_cm, waist_cm, hips_cm, arms_cm, thighs_cm, notes
           FROM member_progress WHERE contact_id = $1 ORDER BY measured_on DESC, created_at DESC LIMIT 30`,
        [id],
      );
      return { profile, memberships, payments, visits, visitsThisMonth: month?.n ?? 0, workout: workout ? { ...workout, exercises } : null, diet: diet ? { ...diet, meals } : null, goals, progress };
    });
    // The trainer's name, for this member only (the id comes from the login, never from the request).
    const trainer = await one<{ name: string; specialisation: string | null; assignedOn: string }>(
      this.db.admin,
      `SELECT u.name, t.specialisation, a.assigned_on
         FROM trainer_assignments a JOIN users u ON u.id = a.trainer_user_id LEFT JOIN trainers t ON t.user_id = a.trainer_user_id
        WHERE a.contact_id = $1 AND a.ended_on IS NULL`,
      [id],
    );
    return { ...data, trainer: trainer ?? null };
  }
}

@Controller()
class PortalController {
  constructor(private readonly svc: PortalService) {}

  @Get('portal')
  @Roles('client')
  overview(@Auth() auth: AuthContext) {
    return this.svc.overview(auth);
  }
}

@Module({ controllers: [PortalController], providers: [PortalService] })
export class PortalModule {}
