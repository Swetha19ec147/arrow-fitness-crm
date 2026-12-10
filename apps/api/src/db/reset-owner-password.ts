import { existsSync } from 'node:fs';
import { Client } from 'pg';
import { hashPassword, passwordProblem } from '../common/password';

/**
 * For an owner who forgot the password (staff passwords are reset by the owner inside the app). Run on the server:
 *   OWNER_EMAIL=... OWNER_PASSWORD=... npm run reset-owner-password
 * Changes only the owner's password and signs the owner out everywhere.
 */
async function main() {
  if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');
  const { DATABASE_ADMIN_URL, OWNER_EMAIL, OWNER_PASSWORD } = process.env;
  if (!DATABASE_ADMIN_URL || !OWNER_EMAIL || !OWNER_PASSWORD) throw new Error('Set DATABASE_ADMIN_URL, OWNER_EMAIL and OWNER_PASSWORD.');
  const problem = passwordProblem(OWNER_PASSWORD);
  if (problem) throw new Error(`OWNER_PASSWORD: ${problem}`);

  const client = new Client({ connectionString: DATABASE_ADMIN_URL });
  await client.connect();
  try {
    const res = await client.query(
      `UPDATE users SET password_hash = $2, token_version = token_version + 1
        WHERE lower(email) = $1 AND role = 'owner' AND removed_at IS NULL`,
      [OWNER_EMAIL.trim().toLowerCase(), await hashPassword(OWNER_PASSWORD)],
    );
    if (!res.rowCount) throw new Error('No owner with that email was found. Nothing was changed.');
    console.log(`Password changed for ${OWNER_EMAIL}. Sign in with the new one and change it in Settings.`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
