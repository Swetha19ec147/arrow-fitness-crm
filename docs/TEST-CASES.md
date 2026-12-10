# Test cases

## 1. Automated (run these before every hand-over)

```powershell
npm run build:core
npm test                                   # 20 unit tests: password rules, monitoring, helpers
npm run build -w @arrow/api                # then start the API (node dist/main.js)
$env:OWNER_EMAIL='owner@arrowfitness.test'; $env:OWNER_PASSWORD='<owner password>'
npm run test:integration -w @arrow/api     # smoke.mjs + smoke2.mjs against the running API
```

The two smoke scripts call the real API and the real database. They create their own test members, staff, products and
so on, so **run them on a development database, never on the gym's live one**. Last result: both print `All checks passed`
(41 + 62 checks). What they prove, in groups:

| Area | Checks that must pass |
|---|---|
| Sign-in | A wrong password and a missing token are refused; owner, reception and trainer all sign in; a weak password is refused; after a password change the old token stops working and the new one works. |
| Members | Registering gives a member ID; the same phone number is refused; the first payment and plan are created together. |
| Money | Final price = price − discount; a receipt number is made; pending = final − paid; paying more than pending is refused; a part payment is accepted; the receipt shows paid and pending. |
| Renewals | An overlapping membership is refused; a renewal starts after the current one ends; the old membership stays and the renewal adds a row. |
| Trainer assignment | Reception cannot assign unless the owner allows it; the owner can; the trainer sees the member; **another trainer does not** (list *and* opening the profile); on reassigning, the old trainer loses access at once and the new one gains it; the history is kept. |
| Trainer limits | A trainer gets no money fields and is refused payments, dashboard, staff, packages, products, inquiries, employees, settings and reports; a trainer cannot take a payment or write a plan for someone else's member. |
| Reception limits | Reception cannot see the owner dashboard, staff, settings, reports, devices; cannot add products, cancel a bill or write plans. |
| Member login (`node test/portal.mjs`, 29 checks) | Staff give, reset and remove a member login; a weak password, a second login and a reused email are refused; the member signs in and sees only their own page (no other member's name or ID); every staff route (members, payments, staff, dashboard, products, reports, settings) answers `403`; the member changes their own password; a reset or removal ends the old session at once. The database itself returns only the member's own rows and nothing from stock, bills, staff or devices. |
| Inquiries | Add, duplicate phone refused, move to follow-up, "Joined" cannot be set by hand, filter by status. |
| Attendance | Check-in works, a second check-in says "already inside", check-out works, the visit is listed. |
| Biometric | The owner adds a test device and links a member's device number; test punches are recorded; the device endpoint accepts a punch with the secret, ignores the same event twice and refuses a wrong secret. |
| Products and bills | Bill totals come from server prices; selling more than the stock is refused; stock falls by the quantity sold; only the owner cancels a bill; stock returns after cancelling. |
| Plans | Saving again adds version 2 and closes (keeps) the old one; the same meal twice is refused; impossible weights and empty measurements are refused. |
| Settings and WhatsApp | Settings never expose the PIN or token; a bad WhatsApp number is refused; pressing Send without WhatsApp configured gives a WhatsApp link and logs it; a second press within two minutes is refused; nothing is ever sent on a timer. |
| Employees | Add an employee, mark present, marking again changes that day (one row per person per day), trainers can be marked too. |
| Reports | All eight reports answer; CSV export works; reception is refused; an unknown report is `404`. |

## 2. Manual walk-through in the browser (about 20 minutes)

Use a development database. Tick each line.

**Owner** (`/login`)
- [ ] After signing in, the sidebar shows the name, email and a yellow **OWNER ACCOUNT** badge, and the top strip says "You are signed in as <name> on the Owner page".
- [ ] Staff → Add login: create one reception and one trainer login.
- [ ] Memberships → Packages: add a package; edit its price; it appears when registering a member.
- [ ] Products & stock: add a product, receive stock, correct the count, open History.
- [ ] Settings: set the gym phone and the owner PIN; save; reload and see them kept (the PIN is never shown back).
- [ ] Reports: open each of the eight reports, change the dates, press **Export CSV** and open the file in Excel.

**Reception** (sign out, sign in as the reception login)
- [ ] Badge reads **RECEPTION ACCOUNT**; the menu has only Front desk, New member, Members, Take payment, Sell products, Inquiries; no revenue anywhere.
- [ ] New member (4 steps): details → package → first payment (try a part payment) → trainer. The receipt opens and prints.
- [ ] Registering the same phone number again shows the existing member's name.
- [ ] Take payment for the pending balance; the receipt shows paid and pending.
- [ ] There is no Check-in screen for any role. Visits come from the fingerprint device (use the mock device in Settings) and show in Attendance.
- [ ] Sell products: add two products, a discount, pay by UPI; stock drops.
- [ ] Inquiries: add one, move it through the statuses, press **Join as member** (name and phone are pre-filled).

**Trainer**
- [ ] Badge reads **TRAINER ACCOUNT**; the menu has no payments, products, staff or reports.
- [ ] Members: sees only the members assigned to them; opening someone else's by pasting the address shows "not found".
- [ ] Workout and diet plan: save, then save again → version 2 appears and version 1 stays in the history.
- [ ] Goals and Progress: add a goal and a measurement; the chart updates.
- [ ] Nothing on any trainer screen shows an amount of money.

**Phone**
- [ ] On a 390-pixel-wide screen: menus open from the top bar, tables scroll sideways, every button is easy to tap.

## 3. Not tested yet (be honest with the client)

| What | Why | How to test |
|---|---|---|
| Real WhatsApp message | Needs the gym's Meta WhatsApp Business account, token and an approved template. Until then **Send** opens WhatsApp with the message written. | Add the `WHATSAPP_*` settings, then press **Send** next to a member whose plan is ending. |
| A real biometric machine | No device model has been chosen. Only the test device and the generic HTTP adapter exist. | When a model is chosen, write one adapter for its protocol (see `apps/api/src/modules/desk.module.ts`, `ADAPTERS`). |
| PDF export of reports | Reports export to CSV and print from the browser (Print → Save as PDF). There is no server-made PDF. | — |
| Load and many-users behaviour | A single gym is a few hundred members; no load test was run. | — |
| Production deployment | `infra/` was rewritten for one gym and has **not** been run on a real server yet. | Follow `docs/DEPLOYMENT.md` on a test server first. |
