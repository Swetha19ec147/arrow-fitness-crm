import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, Roles } from '../common/auth';
import { audit, isoDate, parse, uuid } from '../common/util';
import { DbService, one, q } from '../db/db.service';

/*
 * Workout plans, diet plans, goals and progress.
 * Saving a plan never edits the old one: the old plan is closed (replaced_at) and a new version is added, so the
 * owner can see what changed and when. A trainer can only reach members assigned to them: the database enforces it
 * (see the trainer_scope policies), and a member the trainer cannot see simply is not found.
 */

const exercise = z.object({
  weekday: z.number().int().min(1).max(7),
  exercise: z.string().trim().min(1).max(120),
  sets: z.number().int().min(1).max(50).optional(),
  reps: z.number().int().min(1).max(1000).optional(),
  durationMinutes: z.number().int().min(1).max(600).optional(),
  notes: z.string().trim().max(300).optional(),
});
const workoutInput = z.object({
  title: z.string().trim().min(1).max(120),
  goal: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1000).optional(),
  exercises: z.array(exercise).min(1, 'Add at least one exercise').max(200),
});
const MEALS = ['breakfast', 'mid_morning', 'lunch', 'evening_snack', 'dinner'] as const;
const dietInput = z.object({
  calorieTarget: z.number().int().min(500).max(10_000).optional(),
  restrictions: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(1000).optional(),
  meals: z.array(z.object({ meal: z.enum(MEALS), description: z.string().trim().min(1).max(500) })).min(1, 'Add at least one meal').max(5),
});
const goalInput = z.object({
  goal: z.string().trim().min(1).max(200),
  targetWeightKg: z.number().min(20).max(400).optional(),
  targetDate: isoDate.optional(),
});
const num = (min: number, max: number) => z.number().min(min).max(max).optional();
const progressInput = z
  .object({
    measuredOn: isoDate.optional(),
    weightKg: num(20, 400),
    heightCm: num(80, 260),
    chestCm: num(20, 250),
    waistCm: num(20, 250),
    hipsCm: num(20, 250),
    armsCm: num(5, 100),
    thighsCm: num(10, 150),
    notes: z.string().trim().max(500).optional(),
  })
  .refine((v) => Object.entries(v).some(([k, x]) => k !== 'measuredOn' && k !== 'notes' && x !== undefined), 'Enter at least one measurement');

@Injectable()
export class CareService {
  constructor(private readonly db: DbService) {}

  private async requireMember(c: import('pg').PoolClient, id: string) {
    // For a trainer the row security hides anyone not assigned, so this is also the permission check.
    const m = await one(c, 'SELECT 1 FROM member_profiles WHERE contact_id = $1', [id]);
    if (!m) throw new NotFoundException({ code: 'NO_MEMBER', message: 'Member not found.' });
  }

  saveWorkout(auth: AuthContext, contactId: string, v: z.infer<typeof workoutInput>) {
    return this.db.withAuth(auth, async (c) => {
      await this.requireMember(c, contactId);
      await c.query('UPDATE workout_plans SET active = false, replaced_at = now() WHERE contact_id = $1 AND active', [contactId]);
      const plan = (await one<{ id: string }>(c, 'INSERT INTO workout_plans (business_id, contact_id, trainer_user_id, title, goal, notes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [auth.businessId, contactId, auth.userId, v.title, v.goal ?? null, v.notes ?? null]))!;
      for (const [i, e] of v.exercises.entries()) {
        await c.query('INSERT INTO workout_exercises (business_id, plan_id, weekday, position, exercise, sets, reps, duration_minutes, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [auth.businessId, plan.id, e.weekday, i, e.exercise, e.sets ?? null, e.reps ?? null, e.durationMinutes ?? null, e.notes ?? null]);
      }
      await audit(c, auth, 'workout.save', 'contact', contactId, { planId: plan.id });
      return { id: plan.id };
    });
  }

  workouts(auth: AuthContext, contactId: string) {
    return this.db.withAuth(auth, async (c) => {
      await this.requireMember(c, contactId);
      const plans = await q<{ id: string }>(c, `SELECT w.id, w.title, w.goal, w.notes, w.active, w.created_at, w.replaced_at, u.name AS by FROM workout_plans w LEFT JOIN users u ON u.id = w.trainer_user_id WHERE w.contact_id = $1 ORDER BY w.created_at DESC LIMIT 30`, [contactId]);
      const ids = plans.map((p) => p.id);
      const ex = ids.length ? await q<{ planId: string }>(c, 'SELECT plan_id, weekday, position, exercise, sets, reps, duration_minutes, notes FROM workout_exercises WHERE plan_id = ANY($1) ORDER BY weekday, position', [ids]) : [];
      return plans.map((p) => ({ ...p, exercises: ex.filter((e) => e.planId === p.id) }));
    });
  }

  saveDiet(auth: AuthContext, contactId: string, v: z.infer<typeof dietInput>) {
    if (new Set(v.meals.map((m) => m.meal)).size !== v.meals.length) throw new BadRequestException({ code: 'MEALS', message: 'Each meal can appear once.' });
    return this.db.withAuth(auth, async (c) => {
      await this.requireMember(c, contactId);
      await c.query('UPDATE diet_plans SET active = false, replaced_at = now() WHERE contact_id = $1 AND active', [contactId]);
      const plan = (await one<{ id: string }>(c, 'INSERT INTO diet_plans (business_id, contact_id, trainer_user_id, calorie_target, restrictions, notes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [auth.businessId, contactId, auth.userId, v.calorieTarget ?? null, v.restrictions ?? null, v.notes ?? null]))!;
      for (const m of v.meals) await c.query('INSERT INTO diet_plan_meals (business_id, diet_plan_id, meal, description) VALUES ($1, $2, $3, $4)', [auth.businessId, plan.id, m.meal, m.description]);
      await audit(c, auth, 'diet.save', 'contact', contactId, { planId: plan.id });
      return { id: plan.id };
    });
  }

  diets(auth: AuthContext, contactId: string) {
    return this.db.withAuth(auth, async (c) => {
      await this.requireMember(c, contactId);
      const plans = await q<{ id: string }>(c, `SELECT d.id, d.calorie_target, d.restrictions, d.notes, d.active, d.created_at, d.replaced_at, u.name AS by FROM diet_plans d LEFT JOIN users u ON u.id = d.trainer_user_id WHERE d.contact_id = $1 ORDER BY d.created_at DESC LIMIT 30`, [contactId]);
      const ids = plans.map((p) => p.id);
      const meals = ids.length ? await q<{ dietPlanId: string }>(c, `SELECT diet_plan_id, meal, description FROM diet_plan_meals WHERE diet_plan_id = ANY($1)`, [ids]) : [];
      return plans.map((p) => ({ ...p, meals: meals.filter((m) => m.dietPlanId === p.id) }));
    });
  }

  addGoal(auth: AuthContext, contactId: string, v: z.infer<typeof goalInput>) {
    return this.db.withAuth(auth, async (c) => {
      await this.requireMember(c, contactId);
      const row = await one<{ id: string }>(c, 'INSERT INTO fitness_goals (business_id, contact_id, goal, target_weight_kg, target_date, set_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [auth.businessId, contactId, v.goal, v.targetWeightKg ?? null, v.targetDate ?? null, auth.userId]);
      await audit(c, auth, 'goal.create', 'contact', contactId, {});
      return { id: row!.id };
    });
  }

  setGoalStatus(auth: AuthContext, id: string, status: 'active' | 'achieved' | 'dropped') {
    return this.db.withAuth(auth, async (c) => {
      const r = await c.query('UPDATE fitness_goals SET status = $2 WHERE id = $1', [id, status]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(c, auth, 'goal.status', 'goal', id, { status });
    });
  }

  addProgress(auth: AuthContext, contactId: string, v: z.infer<typeof progressInput>) {
    return this.db.withAuth(auth, async (c) => {
      await this.requireMember(c, contactId);
      const row = await one<{ id: string }>(
        c,
        `INSERT INTO member_progress (business_id, contact_id, measured_on, weight_kg, height_cm, chest_cm, waist_cm, hips_cm, arms_cm, thighs_cm, notes, recorded_by)
         VALUES ($1, $2, COALESCE($3::date, CURRENT_DATE), $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [auth.businessId, contactId, v.measuredOn ?? null, v.weightKg ?? null, v.heightCm ?? null, v.chestCm ?? null, v.waistCm ?? null, v.hipsCm ?? null, v.armsCm ?? null, v.thighsCm ?? null, v.notes ?? null, auth.userId],
      );
      await audit(c, auth, 'progress.add', 'contact', contactId, {});
      return { id: row!.id };
    });
  }
}

@Controller()
class CareController {
  constructor(private readonly svc: CareService) {}

  @Get('members/:id/workouts')
  @Roles('owner', 'reception', 'trainer')
  workouts(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.workouts(a, parse(uuid, id));
  }
  @Post('members/:id/workouts')
  @Roles('owner', 'trainer')
  saveWorkout(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.saveWorkout(a, parse(uuid, id), parse(workoutInput, b));
  }
  @Get('members/:id/diets')
  @Roles('owner', 'reception', 'trainer')
  diets(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.diets(a, parse(uuid, id));
  }
  @Post('members/:id/diets')
  @Roles('owner', 'trainer')
  saveDiet(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.saveDiet(a, parse(uuid, id), parse(dietInput, b));
  }
  @Post('members/:id/goals')
  @Roles('owner', 'trainer')
  addGoal(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.addGoal(a, parse(uuid, id), parse(goalInput, b));
  }
  @Patch('goals/:id')
  @Roles('owner', 'trainer')
  goalStatus(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.setGoalStatus(a, parse(uuid, id), parse(z.object({ status: z.enum(['active', 'achieved', 'dropped']) }), b).status);
  }
  @Post('members/:id/progress')
  @Roles('owner', 'trainer')
  addProgress(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    return this.svc.addProgress(a, parse(uuid, id), parse(progressInput, b));
  }
}

@Module({ controllers: [CareController], providers: [CareService] })
export class CareModule {}
