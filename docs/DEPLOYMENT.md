# Deployment guide (one gym, one server)

> **Status:** these files were rewritten for a single gym and the Docker build and compose file have **not yet been run on a
> real server**. Do the steps once on a cheap test server (or a spare PC) before the hand-over day, and fix anything that
> surprises you.

## What you need

- A Linux server (Ubuntu 22.04/24.04), 2 GB RAM or more, with Docker and the Docker Compose plugin.
- Two web addresses pointing at the server's IP, for example `crm.arrowfitness.in` (the app) and `crm-api.arrowfitness.in` (the API). Make two **A records** at the domain provider.
- Ports 80 and 443 open on the server. Nothing else needs to be reachable.

## 1. Put the code on the server

```bash
git clone <the delivered repository> /opt/arrow-fitness
cd /opt/arrow-fitness
```

## 2. Fill in the settings

```bash
cp infra/.env.example infra/.env
nano infra/.env
```

Set `APP_DOMAIN`, `API_DOMAIN`, `ACME_EMAIL`, and make four different secrets with `openssl rand -base64 32`
(`POSTGRES_PASSWORD`, `ARROW_APP_PASSWORD`, `REDIS_PASSWORD`) and `openssl rand -base64 48` (`JWT_SECRET`).
Leave the WhatsApp lines empty for now. **Keep `infra/.env` private and copy it somewhere safe**: without it a restored backup
cannot be used, and changing `JWT_SECRET` signs everyone out.

## 3. Start everything

```bash
docker compose -f infra/docker-compose.yml --env-file infra/.env up -d --build
docker compose -f infra/docker-compose.yml --env-file infra/.env ps
```

This builds the app, creates the database (first start only), applies all migrations, and gets the HTTPS certificates. It
takes a few minutes the first time. When `ps` shows `api`, `web`, `worker`, `postgres`, `redis` and `caddy` running, open
`https://<APP_DOMAIN>`.

## 4. Create the owner's login

The owner account is created from the command line once, because there is no sign-up page.

```bash
docker compose -f infra/docker-compose.yml --env-file infra/.env run --rm \
  -e OWNER_EMAIL=owner@arrowfitness.in -e OWNER_NAME="Owner Name" \
  -e OWNER_PASSWORD='a-strong-password-1' -e GYM_NAME="Arrow Fitness" -e GYM_PHONE="+91 ..." \
  api node dist/db/create-owner.js
```

It creates the gym, the owner's login, four starter packages and the six inquiry statuses. The password needs 10+
characters with a number. It refuses to run if a gym already exists, so it cannot add a second owner by accident.
Then sign in at `https://<APP_DOMAIN>/login`, and from there:

1. **Settings**: gym name, phone (printed on receipts), the owner PIN.
2. **Memberships → Packages**: check the four starter packages and prices.
3. **Staff**: add the reception and trainer logins.
4. Change the owner password under **Settings → Change my password** if it was given by someone else.

## 5. WhatsApp reminders (when the gym is ready)

Reminders are **manual**. Nothing is sent by a timer: on the **WhatsApp reminders** page, staff see who is ending soon or
expired and press **Send** next to each member. Until the steps below are done, **Open WhatsApp** opens WhatsApp with the
message already written for that member, and the person presses send in WhatsApp. This works with no setup.

1. Create a Meta Business account and a **WhatsApp Business Cloud API** app, add the gym's number, and get a permanent access token.
2. Create a message template for renewals (category *Utility*) and wait for Meta to approve it. It is sent to the **member**, so write it to them. The template body must have exactly five variables, in this order: `{{1}}` member name, `{{2}}` member ID, `{{3}}` package name, `{{4}}` expiry date, `{{5}}` days left, which is 0 once the plan has ended (for example: "Hi {{1}}, your {{3}} membership ({{2}}) is due for renewal on {{4}}. Reply or visit the desk to renew.").
3. In `infra/.env` set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE` (and `WHATSAPP_TEMPLATE_LANG`).
4. `docker compose -f infra/docker-compose.yml --env-file infra/.env up -d` to apply.
5. In the app: **WhatsApp reminders**. The note at the top should now say *The message goes straight to the member* and the
   buttons read **Send**.

Each press sends one message to that member and writes it to the history. A second press on the same member within two
minutes is refused, so a double click cannot send twice.

## 6. Backups (do not skip)

```bash
chmod +x infra/scripts/*.sh
crontab -e
# add this line: a backup every night at 02:30
30 2 * * *  /opt/arrow-fitness/infra/scripts/backup.sh
```

Backups go to `infra/backups/` (the last 30 are kept). **Also copy that folder off the server** (another computer, a
cloud drive or `rclone`) or a dead server takes its backups with it. Test the restore once:

```bash
infra/scripts/restore.sh infra/backups/arrow-YYYYMMDD-HHMM.sql.gz     # asks you to type YES
```

## Updating later

```bash
cd /opt/arrow-fitness && git pull
docker compose -f infra/docker-compose.yml --env-file infra/.env up -d --build
```

Migrations run by themselves. There is a short pause while the API restarts. Take a backup first.

## If something is wrong

| Problem | Check |
|---|---|
| The site does not open | `docker compose … ps`; `docker compose … logs caddy` (a certificate needs both A records to be correct and ports 80/443 open). |
| Login says "Could not reach the server" | `API_DOMAIN` is wrong, or the web image was built with another API address: the address is fixed at build time, so rebuild with `--build` after changing it. |
| API will not start | `docker compose … logs api`. It prints which setting is wrong (for example `JWT_SECRET must be at least 32 characters`). |
| Health | `https://<API_DOMAIN>/api/v1/health` answers `{"ok":true}`. Point a free uptime monitor (UptimeRobot, healthchecks.io) at it. |
| Someone forgot their password | Staff: the owner uses **Staff → Reset password**. The owner's own: on the server run `docker compose -f infra/docker-compose.yml --env-file infra/.env run --rm -e OWNER_EMAIL=… -e OWNER_PASSWORD=… api node dist/db/reset-owner-password.js`. |

## Security checklist before go-live

- [ ] `infra/.env` has real, different secrets and is not in git.
- [ ] Only ports 80 and 443 are open (`ufw allow 80,443/tcp`, `ufw allow OpenSSH`, `ufw enable`).
- [ ] SSH uses keys only; the root password login is off.
- [ ] The development test accounts (`owner@arrowfitness.test` etc.) do not exist in the live database (the live database starts empty).
- [ ] The nightly backup is running and a copy leaves the server.
- [ ] The owner has set the owner PIN and knows not to share it.
