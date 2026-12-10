# Gym CRM: what exists, what is new, what is decided

> **Written at the start of the project, kept for the record.** What was built differs in these places: login uses
> **scrypt** (Node's built-in, no extra library) instead of argon2, and Firebase, Razorpay and file storage were **removed**
> entirely; the inquiry statuses are New, Contacted, Follow-up, Trial booked, Joined, Lost; the web screens were rebuilt from
> `wireframes.html`. For the current state see `README.md` and `docs/TEST-CASES.md`.

## 1. Your spec against the software today

| Your spec | Status | What we do |
|---|---|---|
| Members + profile page with tabs | **Partly there** (`contacts`, member page) | Reuse contacts. Add `member_profiles` (member code GYM0001, gender, DOB, WhatsApp, emergency contact, photo, medical notes). Do **not** build a second "members" list. |
| Inquiries with statuses | **Exists** (Leads + pipeline stages) | Reuse. Rename stages to New, Contacted, Interested, Trial Scheduled, Converted, Not Interested. No new table. |
| Follow-ups | **Exists** (tasks, call-backs) | Reuse tasks as follow-ups. Trainer portal shows them filtered. |
| Membership packages, history, expiry | **Missing** (only a generic `renewals` row) | New `membership_packages`, `memberships`. Renewals screen then reads expiries from memberships. |
| Payments, partial payments, receipts | **Missing** (only Razorpay links) | New `payment_transactions` (cash, UPI, card, bank), printable receipts. The "payments" table in your list is the same thing: one row per rupee received, so we keep one table. |
| Trainers, assignment, history | **Missing** | New `trainers`, `trainer_assignments` (history kept, one current trainer per member), new `trainer` login role. |
| Attendance + biometric | **Missing** (appointments are not gym visits) | New `attendance`, `biometric_devices`, adapter with a mock until a device is chosen. |
| Workout plans, diet plans, goals, progress | **Missing** | New tables. Old plans are closed, never overwritten. |
| Product sales, billing, stock | **Dormant** (old retail `sales`, hidden) | New `products`, `stock_movements`, `invoices`, `invoice_items`. Stock is the sum of movements, so it can never drift. |
| Employees and their attendance | **Missing** | New `employees`, `employee_attendance` (trainers use the same table). |
| WhatsApp reminders at 7, 3, 1 days | **Partly** (click-to-chat only) | New `notification_logs` with a unique key per membership and day count, so a duplicate cannot be sent. Retries, manual send, history. |
| Reports, CSV | **Exists** | Extend with the new reports. Add PDF. |
| Offers/campaigns, calendar, import, automations, audit log, API keys, webhooks | **Exists** | Keep. Not in your list, but useful. |
| Settings, notifications settings | **Exists** (`businesses.settings`) | Reuse. No `gym_settings` table. |

## 2. Decisions made
1. **Celery vs the existing job runner.** Celery is Python. This product is Node. Adding Python means a second language to install and maintain. The existing **BullMQ + Redis** scheduler does the same job (scheduled jobs, retries) and is already running. Keep it.
2. **Login.** Today it uses Firebase. You asked for password hashing and JWT. For a single gym that should not depend on Google, I'll add built-in email + password login (hashed with argon2, short-lived JWT) as the main method. Firebase stays optional.
3. **Trainer isolation is in the database, not only the code.** Done and tested in migration 014: with a trainer's login the database itself hides other members, their plans, payments, stock and reminders.
4. **Money in paise** (whole numbers), same as the rest of the code. No decimal rounding errors.
5. **WhatsApp token** is read only from the server's environment. It is never stored in the database or sent to a browser.

## 3. Database (new tables, all with gym-level row security)
```mermaid
erDiagram
  contacts ||--o| member_profiles : has
  contacts ||--o{ memberships : buys
  membership_packages ||--o{ memberships : template
  memberships ||--o{ payment_transactions : paid_by
  invoices ||--o{ payment_transactions : paid_by
  invoices ||--o{ invoice_items : lists
  products ||--o{ invoice_items : sold_as
  products ||--o{ stock_movements : moves
  users ||--o| trainers : is
  trainers ||--o{ trainer_assignments : holds
  contacts ||--o{ trainer_assignments : assigned
  contacts ||--o{ attendance : visits
  biometric_devices ||--o{ attendance : records
  contacts ||--o{ workout_plans : follows
  workout_plans ||--o{ workout_exercises : contains
  contacts ||--o{ diet_plans : follows
  diet_plans ||--o{ diet_plan_meals : contains
  contacts ||--o{ fitness_goals : sets
  contacts ||--o{ member_progress : measured
  memberships ||--o{ notification_logs : reminded
  employees ||--o{ employee_attendance : works
```

## 4. Phases and status
| Phase | Work | Status |
|---|---|---|
| 1 | Schema, trainer role, row security | **Done** (`014_gym_core.sql`, applied and tested on a scratch database) |
| 1 | Local login (argon2 + JWT), trainer accounts | Next |
| 2 | Admin API + screens: members, memberships, payments, products and stock, trainers, assignment | Not started |
| 3 | Trainer portal API + screens | Not started |
| 4 | Biometric adapter (mock first), attendance screens | Not started |
| 5 | WhatsApp Cloud API reminders, retries, history | Not started |
| 6 | Reports (CSV and PDF), charts | Not started |
| 7 | Tests, deployment guide | Not started |

## 5. Needed from the client later
WhatsApp Business Cloud API access (phone number id + token), the biometric device model, GST details for invoices.
