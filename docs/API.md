# API reference

Base address: `https://<API_DOMAIN>/api/v1` (local: `http://localhost:4102/api/v1`). JSON in, JSON out, UTF-8.

**Signing in.** `POST /auth/login` with `{ "email", "password" }` returns `{ "token", "user" }`. Send the token on every other
call as `Authorization: Bearer <token>`. A token lasts `SESSION_HOURS` (12 by default). Changing or resetting a password
signs out every older token. Five wrong passwords for one email lock that email for a few minutes.

**Roles.** `owner` (everything), `reception` (front desk), `trainer` (assigned members only) and `client` (a member's own login: sees only their own data, read-only).

**Member login.** All of these are for owner and reception.

| Method and path | What it does |
|---|---|
| `GET /members/:id/login` | `{ login: { email, createdAt, lastLoginAt } }`, or `{ login: null }` if the member has none. |
| `POST /members/:id/login` | `{ email, password }`. Gives the member a login. Refused if they already have one or the email is used. |
| `POST /members/:id/login/reset` | `{ password }`. Sets a new password and signs the member out everywhere. |
| `DELETE /members/:id/login` | Removes the login at once. The member's history is untouched. |

A member signs in at `POST /auth/login` like everyone else, and can call only `GET /me`, `POST /auth/change-password` and `GET /portal` (their plan, payments, visits, trainer, workout, diet, goals and progress in one answer; the website shows it on two pages, My gym and My trainer).
A route with no role listed below is for **owner + reception**; a trainer gets `403`.

**Money** is always whole paise (₹1,500 = `150000`). **Dates** are `YYYY-MM-DD`; times are ISO 8601.

**Errors** are `{ "code": "SOME_CODE", "message": "Plain sentence for the person." }` with a normal HTTP status:
`400` bad input, `401` not signed in, `403` not allowed, `404` not found (a trainer asking for a member who is not theirs also
gets `404`), `409` conflict (for example a duplicate phone number), `429` too many requests.

Lists accept `limit` and `offset` where noted.

## Sign-in and staff

| Method and path | Who | What it does |
|---|---|---|
| `POST /auth/login` | anyone | Email + password → token. |
| `GET /me` | all | Who is signed in: user, role, gym name, whether reception may assign trainers. |
| `POST /auth/change-password` | all | `{ current, next }`. Returns a fresh token; older ones stop working. |
| `GET /staff` | owner | All logins with role and last sign-in. |
| `POST /staff` | owner | Add a reception or trainer login: `{ name, email, role, password, phone?, specialisation? }`. Password: 10+ characters, letters and a number. |
| `PATCH /staff/:id` | owner | Change name, phone, speciality, active. |
| `POST /staff/:id/reset-password` | owner | `{ password }`. Signs that person out everywhere. |
| `DELETE /staff/:id` | owner | Remove a login (past records stay). The owner cannot be removed. |

## Members and memberships

| Method and path | Who | What it does |
|---|---|---|
| `GET /members?search&state&trainerId&limit&offset` | all (trainer: own members only) | List. `state`: `active`, `expired`, `inactive`, `new` (no plan yet). Search matches name, phone and member ID. |
| `POST /members` | owner, reception | Register: `{ name, phone, gender?, dateOfBirth?, email?, address?, emergencyName?, emergencyPhone?, medicalNotes?, membership?: { packageId }, payment?: { amountPaise, method, reference? }, trainerUserId? }`. Creates the member ID (GYM0001…), the plan and the first payment in one step. A phone number already in use returns `409` with the existing member's name. |
| `GET /members/:id` | all (trainer: own) | The whole profile: details, memberships, payments, trainer history, attendance, workout/diet versions, goals, progress. Trainers do not receive payment amounts. |
| `PATCH /members/:id` | owner, reception | Edit details. |
| `POST /members/:id/status` | owner | `{ status: "active" | "inactive" }`. |
| `POST /members/:id/memberships` | owner, reception | Buy or renew: `{ membership: { packageId, startDate? }, payment? }`. A renewal starts when the current plan ends. |
| `POST /memberships/:id/cancel` | owner | Cancel with a reason. |
| `POST /members/assign-trainers` | owner (reception if the setting allows) | `{ contactIds[], trainerUserIds[], note? }`. Moves many members in one step; with several trainers they are dealt out equally. All or nothing. Reply `{ moved, skipped }`. |
| `POST /members/:id/trainer` | owner (reception if the setting allows) | `{ trainerUserId, note? }`. Closes the old assignment, opens a new one. |
| `GET /packages?all=1` | owner, reception | Packages. `all=1` includes hidden ones. |
| `POST /packages`, `PATCH /packages/:id` | owner | `{ name, months | days, pricePaise, active }`. Old memberships keep their old price. |
| `GET /trainers` | owner, reception | Trainers with how many members each has. |

## Payments

| Method and path | Who | What it does |
|---|---|---|
| `POST /payments` | owner, reception | `{ membershipId, amountPaise, method, reference?, receivedOn? }`. `method`: `cash`, `upi`, `card`, `bank_transfer`. Part payments allowed; paying more than is pending is refused. |
| `GET /payments?from&to&method&limit` | owner, reception | Payment list for a period. |
| `GET /payments/:id/receipt` | owner, reception | Everything a printed receipt needs: receipt number, gym details, member, item, paid so far, balance. |
| `POST /payments/:id/void` | owner | `{ reason }`. The payment stays listed as cancelled. |

## Products, stock and billing

| Method and path | Who | What it does |
|---|---|---|
| `GET /products` | owner, reception | Products with current stock (`all=1`: include hidden). |
| `POST /products`, `PATCH /products/:id` | owner | `{ name, category?, sku?, pricePaise, costPaise?, gstPercent, reorderLevel, active }`. |
| `POST /stock/receive` | owner, reception | `{ productId, quantity, note? }`. |
| `POST /stock/adjust` | owner | `{ productId, quantity (+/−), reason: "adjustment" | "damaged", note? }`. |
| `GET /products/:id/movements` | owner | Stock history for a product. |
| `POST /invoices` | owner, reception | Sell products: `{ contactId?, customerName?, items: [{ productId, quantity }], discountPaise?, payment: { method, reference? } }`. Reduces stock; refuses a sale larger than the stock. |
| `GET /invoices`, `GET /invoices/:id` | owner, reception | Bills. |
| `POST /invoices/:id/void` | owner | `{ reason }`. Puts the stock back and cancels its payment. |

## Attendance and biometric devices

| Method and path | Who | What it does |
|---|---|---|
| `POST /attendance/check-in` | owner, reception | `{ contactId, pin? }`. Refused for an expired plan unless the correct owner PIN is sent. A second check-in while inside is refused. |
| `POST /attendance/check-out` | owner, reception | `{ contactId }`. |
| `GET /attendance?from&to` | all (trainer: own members) | Visits plus a per-hour count. |
| `GET /devices`, `POST /devices` | owner | Devices. Creating one returns its secret **once**. |
| `POST /devices/:id/mock-punches` | owner | `{ count? }` makes made-up punches for members that have a device number (test device only). |
| `PATCH /members/:id/biometric` | owner | `{ ref }` links a member to the number the device knows. |
| `POST /device/:id/punches` | the device | Public route, authenticated by the header `x-device-secret`. Body `{ events: [{ eventId, biometricRef, at }] }` (`at` is an ISO time with offset). The first punch of a day is the entry, the next (more than a minute later) is the exit. A repeated `eventId` is ignored. |

## Inquiries

| Method and path | Who | What it does |
|---|---|---|
| `GET /inquiries/stages` | owner, reception | The six statuses. |
| `GET /inquiries?status` | owner, reception | List. |
| `POST /inquiries` | owner, reception | `{ name, phone, email?, source, note? }`. |
| `PATCH /inquiries/:id` | owner, reception | `{ status }`. Becomes `joined` automatically when the person is registered as a member. |

## Workout, diet, goals and progress

| Method and path | Who | What it does |
|---|---|---|
| `GET /members/:id/workouts`, `GET /members/:id/diets` | all (trainer: own) | All versions, newest first. |
| `POST /members/:id/workouts` | owner, trainer | New version: `{ title, goal?, notes?, exercises: [{ weekday (1-7), exercise, sets?, reps?, durationMinutes?, notes? }] }`. |
| `POST /members/:id/diets` | owner, trainer | New version: `{ calorieTarget?, restrictions?, notes?, meals: [{ meal (breakfast, mid_morning, lunch, evening_snack, dinner), description }] }`. |
| `POST /members/:id/goals`, `PATCH /goals/:id` | owner, trainer | Set a goal `{ goal, targetWeightKg?, targetDate? }` or update it (`PATCH`). |
| `POST /members/:id/progress` | owner, trainer | `{ measuredOn?, weightKg?, heightCm?, chestCm?, waistCm?, hipsCm?, armsCm?, thighsCm?, notes? }` (at least one measurement). |

## Dashboards

| Method and path | Who | What it does |
|---|---|---|
| `GET /dashboard` | owner | Totals, today, revenue by month, visits by day, membership split, low stock. |
| `GET /front-desk` | owner, reception | Who is inside, who expires today, biggest pending balances. No revenue figures. |
| `GET /trainer/dashboard` | trainer | Own members, present today, follow-ups due. |

## Employees, reminders, settings, reports (owner only)

| Method and path | What it does |
|---|---|
| `GET /employees`, `POST /employees`, `PATCH /employees/:id` | Non-login staff (cleaners, desk helpers). |
| `POST /employees/attendance` | Mark `{ workDate, status, employeeId | trainerUserId }`. Statuses: `present`, `absent`, `half_day`, `leave`. |
| `GET /employees/attendance?month=YYYY-MM` | Staff attendance for a month. |
| `GET /reminders` | History of reminders that were sent or failed. |
| `GET /reminders/due?days=30` | Members whose plan ends within `days` or ended in the last 30 days (renewed members left out), with `daysLeft` and `lastReminder`. |
| `POST /reminders/send` | `{ membershipId }`. Sends one WhatsApp reminder to that member. If WhatsApp Business is not connected the reply is `{ connected: false, link }`, a ready-written WhatsApp link to open. Refused if the member was reminded in the last 2 minutes. Nothing is scheduled: only this call sends. |
| `GET /settings`, `PATCH /settings` | Gym name/phone/city, `receptionCanAssign`, `reminderPhone`, `ownerPin` (stored hashed, never returned). |
| `GET /reports/:kind?from&to&format=csv` | `monthly-revenue`, `daily-collections`, `pending-payments`, `expirations`, `attendance`, `trainer-performance`, `member-progress`, `inquiry-conversion`. Add `format=csv` for a spreadsheet file. |

## Health

| Path | What it does |
|---|---|
| `GET /health` | `{ ok: true }` when the API, database and Redis answer. For an uptime monitor. |
| `GET /health/ready` | Detail: database, Redis and scheduled jobs. |
| `GET /health/metrics` | Needs header `x-metrics-token` (= `METRICS_TOKEN`). |
