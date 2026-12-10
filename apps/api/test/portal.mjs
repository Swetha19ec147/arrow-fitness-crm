// Member login checks. Run against a database that has the demo data (apps/api/test/demo-seed.mjs):
//   API_URL=http://localhost:4102 OWNER_EMAIL=... OWNER_PASSWORD=... node test/portal.mjs
const API = process.env.API_URL ?? 'http://localhost:4102/api/v1';
const OWNER = { email: process.env.OWNER_EMAIL ?? 'owner@arrowfitness.test', password: process.env.OWNER_PASSWORD ?? 'Arrow-Owner-2026!' };
let failed = 0;
const ok = (c, m, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}${c ? '' : '  ' + x}`); if (!c) failed++; };
const call = async (method, path, body, token) => {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};

const owner = (await call('POST', '/auth/login', OWNER)).json.token;
const members = (await call('GET', '/members?limit=50', undefined, owner)).json;
const list = members.items ?? members.rows ?? members;
const [a, b] = list;
ok(Boolean(a && b), 'demo has at least two members');
const email = `portal.${Date.now()}@arrowfitness.test`;
const pass = 'Member-Check-2026';

ok((await call('POST', `/members/${a.id}/login`, { email, password: 'short1' }, owner)).status === 400, 'a weak password is refused');
const made = await call('POST', `/members/${a.id}/login`, { email, password: pass }, owner);
ok(made.status === 201, 'owner gives a member a login', JSON.stringify(made));
ok((await call('POST', `/members/${a.id}/login`, { email: 'other' + email, password: pass }, owner)).status === 409, 'a second login for the same member is refused');
ok((await call('POST', `/members/${b.id}/login`, { email, password: pass }, owner)).status === 409, 'the same email cannot be used twice');
ok((await call('GET', `/members/${a.id}/login`, undefined, owner)).json.login?.email === email, 'staff can see the member has a login');

const login = await call('POST', '/auth/login', { email, password: pass });
ok(login.status === 201 && login.json.user.role === 'client', 'the member signs in', JSON.stringify(login));
const t = login.json.token;

const me = await call('GET', '/me', undefined, t);
ok(me.status === 200 && me.json.user.role === 'client' && Object.keys(me.json.business.settings).length === 0, 'the member sees no gym settings');

const p = await call('GET', '/portal', undefined, t);
ok(p.status === 200 && p.json.profile.memberCode === a.memberCode, 'the member sees their own page', JSON.stringify(p.json).slice(0, 200));
const ids = JSON.stringify(p.json);
ok(!ids.includes(b.memberCode) && !ids.includes(b.name), "another member's name and ID are not in the page");

// Everything else is closed to a member.
for (const [m, path] of [['GET', '/members'], ['GET', `/members/${a.id}`], ['GET', `/members/${b.id}`], ['GET', '/payments'], ['GET', '/staff'], ['GET', '/dashboard'], ['GET', '/products'], ['GET', '/reports/revenue'], ['GET', '/settings'], ['POST', '/members/' + a.id + '/login']]) {
  const r = await call(m, path, m === 'POST' ? { email: 'x@x.com', password: 'Whatever-123' } : undefined, t);
  ok(r.status === 403, `member is refused ${m} ${path}`, String(r.status));
}
ok((await call('GET', '/portal', undefined, owner)).status === 403, 'staff cannot open the member page');

// Password change works for a member, and the old password stops working.
const next = 'Member-Changed-2026';
const ch = await call('POST', '/auth/change-password', { current: pass, next }, t);
ok(ch.status === 201 || ch.status === 200, 'the member changes their own password', JSON.stringify(ch));
ok((await call('POST', '/auth/login', { email, password: pass })).status === 401, 'the old password stops working');

// Reset by staff, then remove: the member is locked out at once.
ok((await call('POST', `/members/${a.id}/login/reset`, { password: 'Reset-By-Staff-2026' }, owner)).status < 300, 'staff reset the password');
ok((await call('GET', '/portal', undefined, ch.json.token)).status === 401, 'the old session ends after a reset');
const again = (await call('POST', '/auth/login', { email, password: 'Reset-By-Staff-2026' })).json.token;
ok((await call('GET', '/portal', undefined, again)).status === 200, 'the member signs in with the reset password');
ok((await call('DELETE', `/members/${a.id}/login`, undefined, owner)).status < 300, 'staff remove the login');
ok((await call('GET', '/portal', undefined, again)).status === 401, 'a removed login stops working at once');
ok((await call('POST', `/members/${a.id}/login`, { email, password: pass }, owner)).status === 201, 'a new login can be given later');
await call('DELETE', `/members/${a.id}/login`, undefined, owner);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll member login checks passed');
process.exit(failed ? 1 : 0);
