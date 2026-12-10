# Demo guide

The demo uses a separate database called `arrow_demo` filled with believable data (11 members, 3 trainers, products,
bills, inquiries, plans, attendance). It is for showing the screens only.

## Open it

- Web app: http://localhost:3102/login  (API runs on http://localhost:4102)

| Account type | Email | Password |
|---|---|---|
| Owner | owner@arrowfitness.test | Arrow-Owner-2026! |
| Reception | reception@arrowfitness.test | Reception-2026! |
| Trainer | ravi@arrowfitness.test | Trainer-2026! |
| Trainer | meena@arrowfitness.test | Trainer-2026! |
| Trainer | karthik@arrowfitness.test | Trainer-2026! |
| Member (Rahul Dev) | rahul@arrowfitness.test | Member-Demo-2026 |

Owner PIN (to let an expired member in): `4321`. These are demo passwords only; the live gym gets its own.

## Suggested 10-minute walk-through

1. **Owner.** Point at the **Owner account** badge under the name and the strip at the top. Dashboard: real totals (revenue, pending, low stock, visits, membership split).
2. **Members** → open *Arjun Reddy*: eight tabs (details, memberships, payments, trainer history, attendance, workout/diet, goals, progress).
3. **Payments** → click a receipt → print. Part payments show *paid* and *pending*.
4. **Products & stock** → *Creatine* shows **Low**; open *History*.
5. **Reports** → *Monthly revenue* → **Export CSV**.
6. **WhatsApp reminders** → members ending soon or expired, each with one button. Press **Open WhatsApp** (it becomes **Send** once the gym's WhatsApp keys are added). Nothing is ever sent automatically.
7. Sign out, sign in as **Reception** (Priya): badge turns blue, menu shrinks, no revenue. Try **New member** (4 steps). There is no manual check-in: members get in with their fingerprint, and Attendance shows the visits.
8. Sign out, sign in as **Trainer** (Meena): badge turns green; only her members appear; no money anywhere. Open *Divya Menon* → workout and diet versions.

## Start it again later

```powershell
cd C:\Users\Surya\Downloads\crm\arrow-fitness-crm
npm run db:up                                   # only if Docker's database is not running
cd apps\api
$env:DATABASE_URL='postgres://arrow_app:arrow_app_dev_password@localhost:5433/arrow_demo'
$env:DATABASE_ADMIN_URL='postgres://arrow_owner:arrow_owner_dev_password@localhost:5433/arrow_demo'
node dist/main.js                                # API on 4102
# in a second terminal, from the repository folder:
npm run dev:web                                  # web on 3102
```

Rebuild the demo data from nothing: create an empty database, run `node dist/db/migrate.js`, `create-owner`, then
`node test/demo-seed.mjs` (see the header of that file).
