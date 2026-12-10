// End-to-end check against a running API with a freshly created owner. Run:  node test/smoke.mjs
// Env: API=http://localhost:4102/api/v1  OWNER_EMAIL  OWNER_PASSWORD
const API = process.env.API ?? 'http://localhost:4102/api/v1';
let failed = 0;
const ok = (cond, name, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`);
  if (!cond) failed++;
};
async function call(method, path, body, token) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}
const suffix = Date.now().toString().slice(-6);

// ---- login ----
const bad = await call('POST', '/auth/login', { email: process.env.OWNER_EMAIL, password: 'wrong-password' });
ok(bad.status === 401, 'wrong password is refused', JSON.stringify(bad));
ok((await call('GET', '/members')).status === 401, 'no token is refused');
const login = await call('POST', '/auth/login', { email: process.env.OWNER_EMAIL, password: process.env.OWNER_PASSWORD });
ok(login.status === 201 && login.json.token, 'owner logs in', JSON.stringify(login));
const owner = login.json.token;

// ---- staff ----
const rec = await call('POST', '/staff', { name: 'Desk One', email: `desk${suffix}@t.test`, role: 'reception', password: 'Desk-Pass-2026!' }, owner);
ok(rec.status === 201, 'owner creates reception login', JSON.stringify(rec));
const t1 = await call('POST', '/staff', { name: 'Ram', email: `ram${suffix}@t.test`, role: 'trainer', password: 'Ram-Pass-2026!!' }, owner);
const t2 = await call('POST', '/staff', { name: 'Sri', email: `sri${suffix}@t.test`, role: 'trainer', password: 'Sri-Pass-2026!!' }, owner);
ok(t1.status === 201 && t2.status === 201, 'owner creates two trainers', JSON.stringify([t1, t2]));
ok((await call('POST', '/staff', { name: 'Weak', email: `w${suffix}@t.test`, role: 'reception', password: 'abc' }, owner)).status === 400, 'weak password is refused');
const lg = async (e, p) => (await call('POST', '/auth/login', { email: e, password: p })).json.token;
const desk = await lg(`desk${suffix}@t.test`, 'Desk-Pass-2026!');
const ram = await lg(`ram${suffix}@t.test`, 'Ram-Pass-2026!!');
const sri = await lg(`sri${suffix}@t.test`, 'Sri-Pass-2026!!');
ok(desk && ram && sri, 'all three can log in');

// ---- packages and registration with a part payment ----
const pk = (await call('GET', '/packages', null, owner)).json;
ok(pk.length === 4, 'four sample packages exist');
const three = pk.find((p) => p.months === 3);
const reg = await call('POST', '/members', {
  member: { name: `Rati ${suffix}`, phone: `98${suffix}01`, gender: 'female' },
  membership: { packageId: three.id, discountPaise: 50_000 },
  payment: { amountPaise: 300_000, method: 'cash' },
}, desk);
ok(reg.status === 201 && /^GYM\d{4}$/.test(reg.json.code), 'reception registers a member with a code', JSON.stringify(reg));
ok(reg.json.membership?.finalPaise === 500_000, 'final = price − discount');
ok(/^R-\d{4}$/.test(reg.json.receiptNo ?? ''), 'receipt number generated');
const id = reg.json.id;
const dup = await call('POST', '/members', { member: { name: 'Again', phone: `98${suffix}01` } }, desk);
ok(dup.status === 409, 'same phone number is refused', JSON.stringify(dup));

let prof = (await call('GET', `/members/${id}`, null, owner)).json;
const m = prof.memberships[0];
ok(m.paidPaise === 300_000 && m.pendingPaise === 200_000, 'pending = final − paid', JSON.stringify(m));
const over = await call('POST', '/payments', { membershipId: m.id, amountPaise: 250_000, method: 'upi' }, desk);
ok(over.status === 400 && over.json.code === 'OVERPAY', 'paying more than pending is refused', JSON.stringify(over));
const part = await call('POST', '/payments', { membershipId: m.id, amountPaise: 100_000, method: 'upi', reference: 'UPI123' }, desk);
ok(part.status === 201, 'part payment accepted', JSON.stringify(part));
const rc = (await call('GET', `/payments/${part.json.id}/receipt`, null, desk)).json;
ok(rc.pendingPaise === 100_000 && rc.paidSoFarPaise === 400_000, 'receipt shows paid and pending', JSON.stringify(rc));
const ov = await call('POST', `/members/${id}/memberships`, { membership: { packageId: three.id, startDate: m.startDate } }, desk);
ok(ov.status === 409, 'overlapping membership is refused', JSON.stringify(ov));
const renew = await call('POST', `/members/${id}/memberships`, { membership: { packageId: pk.find((p) => p.months === 1).id } }, desk);
ok(renew.status === 201 && renew.json.startDate > m.expiryDate, 'renewal starts after the current one ends', JSON.stringify(renew));
prof = (await call('GET', `/members/${id}`, null, owner)).json;
ok(prof.memberships.length === 2, 'old membership stays; renewal adds a row');

// ---- trainer assignment and isolation ----
ok((await call('POST', `/members/${id}/trainer`, { trainerUserId: t1.json.id }, desk)).status === 403, 'reception cannot assign unless the owner allows it');
ok((await call('POST', `/members/${id}/trainer`, { trainerUserId: t1.json.id }, owner)).status === 201, 'owner assigns Ram');
const ramList = (await call('GET', '/members', null, ram)).json;
const sriList = (await call('GET', '/members', null, sri)).json;
ok(ramList.some((x) => x.id === id), 'Ram sees his member');
ok(!sriList.some((x) => x.id === id), "Sri does not see Ram's member");
ok((await call('GET', `/members/${id}`, null, sri)).status === 404, "Sri opening Ram's member gets nothing");
const ramView = (await call('GET', `/members/${id}`, null, ram)).json;
ok(!('memberships' in ramView) && !('payments' in ramView) && !('pendingPaise' in ramView), 'trainer gets no money fields', JSON.stringify(Object.keys(ramView)));
for (const [p, n] of [['/payments', 'payments'], ['/dashboard', 'dashboard'], ['/staff', 'staff list'], ['/packages', 'packages']]) {
  ok((await call('GET', p, null, ram)).status === 403, `trainer is refused: ${n}`);
}
ok((await call('POST', '/payments', { membershipId: m.id, amountPaise: 100, method: 'cash' }, ram)).status === 403, 'trainer cannot take a payment');
ok((await call('GET', '/dashboard', null, desk)).status === 403, 'reception cannot see the owner dashboard');
ok((await call('GET', '/staff', null, desk)).status === 403, 'reception cannot see staff');
const re = await call('POST', `/members/${id}/trainer`, { trainerUserId: t2.json.id }, owner);
ok(re.status === 201, 'owner reassigns to Sri');
ok(!(await call('GET', '/members', null, ram)).json.some((x) => x.id === id), 'Ram loses access at once');
ok((await call('GET', '/members', null, sri)).json.some((x) => x.id === id), 'Sri gains access at once');
prof = (await call('GET', `/members/${id}`, null, owner)).json;
ok(prof.trainerHistory.length === 2 && prof.trainerHistory.some((h) => h.endedOn), 'assignment history is kept', JSON.stringify(prof.trainerHistory));

// ---- dashboard numbers come from the database ----
const dash = (await call('GET', '/dashboard', null, owner)).json;
ok(dash.stats.total >= 1 && Number(dash.stats.monthRevenue) >= 400_000, 'dashboard reads real numbers', JSON.stringify(dash.stats));

// ---- logout everywhere on password change ----
const chg = await call('POST', '/auth/change-password', { current: 'Desk-Pass-2026!', next: 'Desk-New-Pass-2026!' }, desk);
ok(chg.status === 201, 'password change works');
ok((await call('GET', '/members', null, desk)).status === 401, 'old token stops working after a password change');
ok((await call('GET', '/members', null, chg.json.token)).status === 200, 'the new token works');

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
