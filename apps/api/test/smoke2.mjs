// Second end-to-end check: inquiries, attendance, products, plans, reminders, employees, reports.
const API = process.env.API ?? 'http://localhost:4102/api/v1';
let failed = 0;
const ok = (c, n, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`); if (!c) failed++; };
async function call(method, path, body, token) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body?.__h ?? {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}
const s = Date.now().toString().slice(-6);
const owner = (await call('POST', '/auth/login', { email: process.env.OWNER_EMAIL, password: process.env.OWNER_PASSWORD })).json.token;
const mk = async (role, name, pw) => { await call('POST', '/staff', { name, email: `${name.toLowerCase()}${s}@t.test`, role, password: pw }, owner); return (await call('POST', '/auth/login', { email: `${name.toLowerCase()}${s}@t.test`, password: pw })).json; };
const desk = (await mk('reception', 'Front', 'Front-Pass-2026!')).token;
const tr = await mk('trainer', 'Coach', 'Coach-Pass-2026!!');
const trainer = tr.token;
const trainerId = tr.user?.id ?? (await call('GET', '/staff', null, owner)).json.find((u) => u.email === `coach${s}@t.test`).id;

// inquiries
const inq = await call('POST', '/inquiries', { name: `Lead ${s}`, phone: `97${s}11`, source: 'walk_in' }, desk);
ok(inq.status === 201, 'reception adds an inquiry', JSON.stringify(inq));
ok((await call('POST', '/inquiries', { name: 'Dup', phone: `97${s}11` }, desk)).status === 409, 'duplicate inquiry phone refused');
ok((await call('PATCH', `/inquiries/${inq.json.id}`, { status: 'follow_up' }, desk)).status < 300, 'status moves to follow-up');
ok((await call('PATCH', `/inquiries/${inq.json.id}`, { status: 'joined' }, desk)).status === 400, 'cannot mark Joined by hand');
ok((await call('GET', '/inquiries', null, trainer)).status === 403, 'trainer cannot see inquiries');
const list = (await call('GET', '/inquiries?status=follow_up', null, desk)).json;
ok(list.some((x) => x.id === inq.json.id), 'filter by status works');

// register a member + assign to the trainer
const pk = (await call('GET', '/packages', null, owner)).json.find((p) => p.months === 1);
const reg = await call('POST', '/members', { member: { name: `Mem ${s}`, phone: `96${s}22`, gender: 'male' }, membership: { packageId: pk.id }, payment: { amountPaise: pk.pricePaise, method: 'upi' } }, desk);
ok(reg.status === 201, 'member registered', JSON.stringify(reg));
const mid = reg.json.id;
await call('POST', `/members/${mid}/trainer`, { trainerUserId: trainerId }, owner);

// attendance
const ci = await call('POST', '/attendance/check-in', { contactId: mid }, desk);
ok(ci.status === 201 && ci.json.result === 'entry', 'check-in works', JSON.stringify(ci));
ok((await call('POST', '/attendance/check-in', { contactId: mid }, desk)).status === 409, 'second check-in says already inside');
ok((await call('POST', '/attendance/check-out', { contactId: mid }, desk)).status < 300, 'check-out works');
const att = (await call('GET', '/attendance', null, owner)).json;
ok(att.rows.some((r) => r.name === `Mem ${s}`), 'attendance list shows the visit');
ok((await call('GET', '/attendance', null, trainer)).status === 200, 'trainer can open attendance (own members only)');

// biometric adapter (mock)
ok((await call('GET', '/devices', null, desk)).status === 403, 'reception cannot manage devices');
const dev = await call('POST', '/devices', { name: 'Main door (mock)', adapter: 'mock' }, owner);
ok(dev.status === 201 && dev.json.secret, 'owner adds a mock device', JSON.stringify(dev));
ok((await call('PATCH', `/members/${mid}/biometric`, { ref: `FP-${s}` }, owner)).status < 300, 'device number saved on the member');
const mp = await call('POST', `/devices/${dev.json.id}/mock-punches`, { count: 3 }, owner);
ok(mp.status === 201 && mp.json.entries + mp.json.exits >= 1, 'mock punches are recorded', JSON.stringify(mp));
const ev = { events: [{ eventId: `e1-${s}`, biometricRef: `FP-${s}`, at: new Date(Date.now() + 3600e3).toISOString() }] };
const real = await fetch(`${API}/device/${dev.json.id}/punches`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-secret': dev.json.secret }, body: JSON.stringify(ev) });
ok(real.status === 201, 'device endpoint accepts a punch with the secret', await real.clone().text());
const again = await fetch(`${API}/device/${dev.json.id}/punches`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-secret': dev.json.secret }, body: JSON.stringify(ev) });
const aj = await again.json();
ok(aj.duplicates === 1 && aj.entries + aj.exits === 0, 'the same event sent again is ignored', JSON.stringify(aj));
const bad = await fetch(`${API}/device/${dev.json.id}/punches`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-secret': 'wrong' }, body: JSON.stringify(ev) });
ok(bad.status === 401, 'wrong device secret is refused');

// expired member needs the owner PIN
await call('PATCH', '/settings', { ownerPin: '4827' }, owner);

// products and stock
const pr = await call('POST', '/products', { name: `Whey ${s}`, category: 'Supplements', pricePaise: 250000, gstPercent: 18, reorderLevel: 3 }, owner);
ok(pr.status === 201, 'owner adds a product', JSON.stringify(pr));
ok((await call('POST', '/products', { name: 'x', pricePaise: 1 }, desk)).status === 403, 'reception cannot add products');
ok((await call('POST', '/stock/receive', { productId: pr.json.id, quantity: 5 }, desk)).status < 300, 'reception receives stock');
const bill = await call('POST', '/invoices', { contactId: mid, items: [{ productId: pr.json.id, quantity: 2 }], payment: { method: 'cash' } }, desk);
ok(bill.status === 201 && bill.json.totalPaise === 500000, 'bill totals from server prices', JSON.stringify(bill));
const over = await call('POST', '/invoices', { items: [{ productId: pr.json.id, quantity: 4 }], payment: { method: 'cash' } }, desk);
ok(over.status === 409 && over.json.code === 'NO_STOCK', 'cannot sell more than in stock', JSON.stringify(over));
const stock = (await call('GET', '/products', null, desk)).json.find((p) => p.id === pr.json.id);
ok(stock.inStock === 3, 'stock fell by the quantity sold', JSON.stringify(stock));
ok((await call('POST', `/invoices/${bill.json.id}/void`, { reason: 'wrong item' }, desk)).status === 403, 'reception cannot cancel a bill');
ok((await call('POST', `/invoices/${bill.json.id}/void`, { reason: 'wrong item' }, owner)).status < 300, 'owner cancels the bill');
ok((await call('GET', '/products', null, desk)).json.find((p) => p.id === pr.json.id).inStock === 5, 'stock returns after a cancelled bill');
ok((await call('GET', '/products', null, trainer)).status === 403, 'trainer cannot open products');

// plans, goals, progress (trainer only for own members)
const other = await call('POST', '/members', { member: { name: `Other ${s}`, phone: `95${s}33` } }, desk);
const w = { title: 'Push pull legs', exercises: [{ weekday: 1, exercise: 'Bench press', sets: 4, reps: 8 }] };
ok((await call('POST', `/members/${mid}/workouts`, w, trainer)).status === 201, 'trainer saves a workout for his member');
ok((await call('POST', `/members/${mid}/workouts`, { ...w, title: 'Version two' }, trainer)).status === 201, 'saving again adds version two');
const wl = (await call('GET', `/members/${mid}/workouts`, null, trainer)).json;
ok(wl.length === 2 && wl.filter((p) => p.active).length === 1 && wl.find((p) => !p.active).replacedAt, 'old plan is kept and closed', JSON.stringify(wl.map((p) => [p.title, p.active])));
ok((await call('POST', `/members/${other.json.id}/workouts`, w, trainer)).status === 404, "trainer cannot write a plan for someone else's member");
ok((await call('POST', `/members/${mid}/workouts`, w, desk)).status === 403, 'reception cannot write plans');
ok((await call('POST', `/members/${mid}/diets`, { calorieTarget: 2200, meals: [{ meal: 'breakfast', description: 'Oats and eggs' }] }, trainer)).status === 201, 'trainer saves a diet plan');
ok((await call('POST', `/members/${mid}/diets`, { meals: [{ meal: 'lunch', description: 'a' }, { meal: 'lunch', description: 'b' }] }, trainer)).status === 400, 'same meal twice is refused');
ok((await call('POST', `/members/${mid}/goals`, { goal: 'Lose 5 kg', targetWeightKg: 70 }, trainer)).status === 201, 'goal added');
ok((await call('POST', `/members/${mid}/progress`, { weightKg: 80, waistCm: 90 }, trainer)).status === 201, 'progress saved');
ok((await call('POST', `/members/${mid}/progress`, { weightKg: 5 }, trainer)).status === 400, 'impossible weight refused');
ok((await call('POST', `/members/${mid}/progress`, {}, trainer)).status === 400, 'empty measurement refused');

// settings and reminders
const st = (await call('GET', '/settings', null, owner)).json;
ok(st.ownerPinSet === true && !('ownerPinHash' in st) && typeof st.whatsappConnected === 'boolean', 'settings never expose the PIN or token', JSON.stringify(st));
ok((await call('GET', '/settings', null, desk)).status === 403, 'reception cannot open settings');
ok((await call('PATCH', '/settings', { reminderPhone: 'abc' }, owner)).status === 400, 'bad WhatsApp number refused');
ok((await call('PATCH', '/settings', { reminderPhone: '9876500000' }, owner)).status < 300, 'owner WhatsApp number saved');
const due = await call('GET', '/reminders/due?days=30', null, owner);
ok(due.status === 200 && Array.isArray(due.json), 'members due for a reminder are listed', JSON.stringify(due));
ok((await call('POST', '/reminders/run', {}, owner)).status === 404, 'there is no automatic reminder run any more');
ok((await call('POST', '/reminders/send', { membershipId: '00000000-0000-4000-8000-000000000000' }, owner)).status === 404, 'a reminder for an unknown membership is refused');
ok(Array.isArray((await call('GET', '/reminders', null, owner)).json), 'reminder history lists');

// employees
const emp = await call('POST', '/employees', { name: `Cleaner ${s}`, roleTitle: 'Housekeeping', salaryPaise: 1200000 }, owner);
ok(emp.status === 201, 'owner adds an employee', JSON.stringify(emp));
const day = new Date().toISOString().slice(0, 10);
ok((await call('POST', '/employees/attendance', { employeeId: emp.json.id, workDate: day, status: 'present' }, owner)).status < 300, 'employee marked present');
ok((await call('POST', '/employees/attendance', { employeeId: emp.json.id, workDate: day, status: 'half_day' }, owner)).status < 300, 'marking again changes that day');
ok((await call('POST', '/employees/attendance', { trainerUserId: trainerId, workDate: day, status: 'present' }, owner)).status < 300, 'trainer marked present');
const mo = (await call('GET', '/employees/attendance', null, owner)).json;
ok(mo.filter((r) => r.name === `Cleaner ${s}`).length === 1 && mo.find((r) => r.name === `Cleaner ${s}`).status === 'half_day', 'one row per person per day', JSON.stringify(mo));
ok((await call('GET', '/employees', null, trainer)).status === 403, 'trainer cannot see employees');

// reports
for (const k of ['monthly-revenue', 'daily-collections', 'pending-payments', 'expirations', 'attendance', 'trainer-performance', 'member-progress', 'inquiry-conversion']) {
  const r = await call('GET', `/reports/${k}`, null, owner);
  ok(r.status === 200 && Array.isArray(r.json.rows), `report: ${k}`, JSON.stringify(r).slice(0, 200));
}
const csv = await call('GET', '/reports/daily-collections?format=csv', null, owner);
ok(typeof csv.json === 'string' && csv.json.includes('Cash'), 'CSV export works');
ok((await call('GET', '/reports/daily-collections', null, desk)).status === 403, 'reception cannot run reports');
ok((await call('GET', '/reports/nope', null, owner)).status === 404, 'unknown report is 404');

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
