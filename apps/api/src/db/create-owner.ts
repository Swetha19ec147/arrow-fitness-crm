import { existsSync } from 'node:fs';
import { Client } from 'pg';
import { hashPassword, passwordProblem } from '../common/password';

/**
 * One-time setup for the gym: creates the gym and the owner's login. There is no public sign-up page.
 *   OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... GYM_NAME=... [GYM_PHONE=...] npm run create-owner
 * Refuses to run when the gym already exists, so it cannot be used to add a second owner by accident.
 */
async function main() {
  if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');
  const { DATABASE_ADMIN_URL, OWNER_EMAIL, OWNER_NAME, OWNER_PASSWORD, GYM_NAME, GYM_PHONE } = process.env;
  if (!DATABASE_ADMIN_URL || !OWNER_EMAIL || !OWNER_NAME || !OWNER_PASSWORD || !GYM_NAME) {
    throw new Error('Set DATABASE_ADMIN_URL, OWNER_EMAIL, OWNER_NAME, OWNER_PASSWORD and GYM_NAME.');
  }
  const problem = passwordProblem(OWNER_PASSWORD);
  if (problem) throw new Error(`OWNER_PASSWORD: ${problem}`);

  const client = new Client({ connectionString: DATABASE_ADMIN_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT count(*)::int AS n FROM businesses');
    if (existing.rows[0].n > 0) throw new Error('A gym already exists in this database. Nothing was changed.');
    const b = await client.query(
      // One gym, delivered once: no trial and no billing, so the plan is permanently active.
      `INSERT INTO businesses (name, industry, phone, plan_status, trial_ends_at, setup_completed_at, settings)
       VALUES ($1, 'gym', $2, 'active', now() + interval '100 years', now(), '{"receptionCanAssign": false}') RETURNING id`,
      [GYM_NAME, GYM_PHONE ?? null],
    );
    const id = b.rows[0].id as string;
    await client.query(`INSERT INTO users (business_id, email, name, role, password_hash) VALUES ($1, $2, $3, 'owner', $4)`, [
      id,
      OWNER_EMAIL.trim().toLowerCase(),
      OWNER_NAME,
      await hashPassword(OWNER_PASSWORD),
    ]);
    // Sample packages: the owner edits the names and prices in Settings.
    const packages: [string, number, number][] = [
      ['1 month', 1, 200_000],
      ['3 months', 3, 550_000],
      ['6 months', 6, 1_000_000],
      ['12 months', 12, 1_800_000],
    ];
    for (const [i, [name, months, price]] of packages.entries()) {
      await client.query('INSERT INTO membership_packages (business_id, name, months, price_paise, sort) VALUES ($1, $2, $3, $4, $5)', [id, name, months, price, i]);
    }
    // The six inquiry statuses.
    const stages: [string, string, boolean, boolean][] = [
      ['new', 'New', false, false],
      ['contacted', 'Contacted', false, false],
      ['follow_up', 'Follow-up', false, false],
      ['trial_booked', 'Trial booked', false, false],
      ['joined', 'Joined', true, false],
      ['lost', 'Lost', false, true],
    ];
    for (const [i, [key, name, won, lost]] of stages.entries()) {
      await client.query('INSERT INTO pipeline_stages (business_id, key, name, position, is_won, is_lost) VALUES ($1, $2, $3, $4, $5, $6)', [id, key, name, i, won, lost]);
    }
    await client.query('COMMIT');
    console.log(`Created ${GYM_NAME} with owner ${OWNER_EMAIL}. Log in, then change the password in Settings.`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
