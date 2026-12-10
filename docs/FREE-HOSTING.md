# Free hosting: Neon + Render + Upstash (+ Cloudflare for the website)

| Part | Where | Cost |
|---|---|---|
| Database | Neon (Singapore) | free |
| API | Render free web service (Singapore), built from `render.yaml` | free |
| Rate limits and lockouts (Redis) | Upstash Redis | free |
| "Keep awake" pings | UptimeRobot | free |
| Website | Cloudflare (see the last section) | free |

The free Render service sleeps after 15 minutes without traffic and then needs up to a minute to wake. A ping every 5
minutes keeps it awake. One service running all month fits inside Render's 750 free hours.

## 1. Database (Neon)

Create a project in Neon, then run the migrations once from your computer:

```bash
cd apps/api
# DATABASE_ADMIN_URL = the owner login's direct address
npm run migrate
```

Create the restricted app login the API uses (row-level security applies to it) and grant it the tables, as
`infra/postgres/init/01-roles.sh` does:

```sql
CREATE ROLE arrow_app LOGIN PASSWORD '<a long random password>' NOSUPERUSER NOBYPASSRLS;
GRANT CONNECT ON DATABASE <database> TO arrow_app;
GRANT USAGE ON SCHEMA public TO arrow_app;
ALTER DEFAULT PRIVILEGES FOR ROLE <owner> IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO arrow_app;
ALTER DEFAULT PRIVILEGES FOR ROLE <owner> IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO arrow_app;
```

Create the first owner login (it asks for nothing else and refuses to run twice):

```bash
OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... GYM_NAME=... GYM_PHONE=... node dist/db/create-owner.js
```

Use the pooled address (`...-pooler...`) for `DATABASE_URL` and the direct address for `DATABASE_ADMIN_URL`, both with
`sslmode=verify-full`. Run `npm run migrate` again whenever a new migration file is added; Render's free plan has no
pre-deploy step.

## 2. Redis (Upstash)

Create a free Redis database in the Singapore region and copy its `rediss://...` address. The API uses Redis only for
rate-limit counters, login lockouts and job-health numbers (a few commands per request). The scheduled jobs run on
timers inside the API, so Redis is not polled in the background and the free command allowance lasts.

## 3. The API (Render)

1. In Render choose **New, Blueprint**, connect the GitHub repository and select `render.yaml`.
2. Fill in the secrets Render asks for:
   - `DATABASE_URL`, `DATABASE_ADMIN_URL`: from step 1.
   - `REDIS_URL`: from step 2.
   - `JWT_SECRET`: 48+ random characters (changing it signs everyone out).
   - `WEB_URL` and `WEB_ORIGINS`: the website's `https://` address. Use a placeholder first and update it once the website exists.
   - `METRICS_TOKEN`, `HEARTBEAT_URL`, `ALERT_WEBHOOK_URL`: optional, leave empty to turn off.
3. Deploy. Open `https://<service>.onrender.com/api/v1/health`; it should answer `{"ok":true}`.

## 4. Keep it awake (UptimeRobot)

Add an HTTP monitor for `https://<service>.onrender.com/api/v1/health` every 5 minutes. It also emails you when the API is down.

## Limits to know

- The first request after a deploy or a long quiet period can take up to a minute.
- Render's disk is wiped on every restart, so the 1-year access log written to `ACCESS_LOG_DIR` does not survive there;
  Render's Logs page is the record. A paid server (see `DEPLOYMENT.md`) keeps it on a disk.
- Free plans have no uptime promise and are meant for testing and small sites. Back up the Neon database (its
  point-in-time restore window is short on the free plan): run `pg_dump` from your computer now and then.
