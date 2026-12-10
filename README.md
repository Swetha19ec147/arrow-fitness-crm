# Arrow Fitness CRM

A gym management system built once for Arrow Fitness: members, memberships, payments and receipts, trainers, attendance,
products and billing, workout and diet plans, inquiries, one-click WhatsApp renewal reminders to members (sent by hand, never automatically), reports and staff. One gym,
no sign-up, no billing, no other customers.

**Three logins, one app.** After signing in, the sidebar and the top bar always say which account is open: **Owner account**,
**Reception account** or **Trainer account**. Each sees only its own menu:

| | Sees |
|---|---|
| Owner | Everything: dashboard with money, payments, products, staff, reports, settings. |
| Reception | Front desk: register members, take payments, sell products, inquiries. No revenue. |
| Member | Optional. The owner or front desk presses **Give login** on a member's profile. The member then sees two pages: **My gym** (plan and end date, payments, visits) and **My trainer** (who their trainer is, with their workout, diet and progress). Read-only; no other screen opens (enforced in the API and the database). |
| Trainer | Only the members assigned to them (enforced in the API and the database, not just hidden): plans, goals, progress, attendance. No money. |

## What it is built with

| Part | Tool |
|---|---|
| Screens | Next.js 15 + React 19, hand-written CSS (black and yellow), Big Shoulders and Public Sans fonts |
| Server | NestJS (Node 22, TypeScript) |
| Database | PostgreSQL 16 with Row-Level Security |
| Rate limits, lockouts | Redis |
| Login | Email + password (scrypt hash, signed token). No third-party login service. |
| WhatsApp | WhatsApp Business Cloud API (needs the gym's own Meta account; see `docs/DEPLOYMENT.md`) |
| Packaging | Docker Compose with Caddy (automatic HTTPS) |

```
apps/api      the server and all rules          apps/web     the screens
packages/core shared helpers                    infra/       Docker, Caddy, backup scripts
docs/         wireframes, design, ER diagram, API, tests, deployment
```

## Run it on your computer

1. Install Node 22 and Docker Desktop.
2. `copy apps\api\.env.example apps\api\.env` and `copy apps\web\.env.example apps\web\.env.local`.
3. From this folder:

```powershell
npm install
npm run db:up                  # PostgreSQL + Redis in Docker
npm run migrate
# once: create the gym and the owner login
$env:OWNER_EMAIL='owner@example.test'; $env:OWNER_NAME='Owner'; $env:OWNER_PASSWORD='Choose-A-Password-1'; $env:GYM_NAME='Arrow Fitness'
npm run build -w @arrow/api; npm run create-owner -w @arrow/api
npm run dev:api                # http://localhost:4102
npm run dev:web                # http://localhost:3102
```

## Documents

| File | What |
|---|---|
| [docs/wireframes.html](docs/wireframes.html) | The approved screens |
| [docs/DESIGN.md](docs/DESIGN.md) | Colours, type, components |
| [docs/ER-DIAGRAM.md](docs/ER-DIAGRAM.md) | Database diagram and how history is kept |
| [docs/API.md](docs/API.md) | Every API route, role and request |
| [docs/TEST-CASES.md](docs/TEST-CASES.md) | Automated checks, a manual walk-through, and what is **not** tested |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Putting it on a server, backups, WhatsApp setup |
| [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md) | Zero-cost setup: Neon, Render, Upstash |
| [docs/GAP-ANALYSIS.md](docs/GAP-ANALYSIS.md) | Requirements against what exists |

## Checks

`npm test` (unit tests), `npm run typecheck`, and with the API running `npm run test:integration -w @arrow/api`.

## Known limits

- The real WhatsApp send and a real biometric machine are **untested**: they need the gym's Meta account and a chosen device. Until then the Send button opens WhatsApp with the message written, and the test device stands in. See `docs/TEST-CASES.md`.
- Reports export to CSV and print from the browser; there is no server-made PDF.
- The production Docker setup was rewritten for one gym and has not yet run on a real server.
- Early migrations (`001`–`013`) come from a general CRM template and leave a few unused empty tables; the gym's tables start at `014_gym_core.sql`.
