// Fills an EMPTY development database with believable demo data so the screens can be shown.
// Never run on a live gym database.   API=http://localhost:4102/api/v1 OWNER_EMAIL=... OWNER_PASSWORD=... node test/demo-seed.mjs
const API = process.env.API ?? 'http://localhost:4102/api/v1';
let token = '';
async function call(path, body, method) {
  const res = await fetch(API + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${json.message ?? ''}`);
  return json;
}
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

const login = await call('/auth/login', { email: process.env.OWNER_EMAIL, password: process.env.OWNER_PASSWORD });
token = login.token;

// ---- staff -------------------------------------------------------------
await call('/staff', { name: 'Priya Nair', email: 'reception@arrowfitness.test', role: 'reception', password: 'Reception-2026!' });
const ids = {};
for (const [name, email, spec, phone] of [
  ['Ravi Kumar', 'ravi@arrowfitness.test', 'Strength and muscle gain', '9841000001'],
  ['Meena Iyer', 'meena@arrowfitness.test', 'Weight loss and yoga', '9841000002'],
  ['Karthik S', 'karthik@arrowfitness.test', 'Functional training', '9841000003'],
]) {
  ids[name] = (await call('/staff', { name, email, role: 'trainer', password: 'Trainer-2026!', phone, specialisation: spec })).id;
}
const [RAVI, MEENA, KARTHIK] = [ids['Ravi Kumar'], ids['Meena Iyer'], ids['Karthik S']];
await call('/settings', { name: 'Arrow Fitness', phone: '+91 98410 00000', city: 'Chennai', reminderPhone: '9841099999', receptionCanAssign: true, ownerPin: '4321' }, 'PATCH');

// ---- products ----------------------------------------------------------
const prod = {};
for (const [name, category, price, reorder, stock] of [
  ['Whey Protein 1 kg', 'Supplements', 3200, 3, 12],
  ['Creatine 250 g', 'Supplements', 1400, 4, 3],
  ['BCAA Drink', 'Supplements', 90, 10, 40],
  ['Gym Shaker', 'Accessories', 350, 5, 15],
  ['Lifting Gloves', 'Accessories', 600, 3, 8],
  ['Water Bottle 1 L', 'Accessories', 180, 6, 20],
]) {
  prod[name] = (await call('/products', { name, category, pricePaise: price * 100, reorderLevel: reorder, gstPercent: 0 })).id;
  await call('/stock/receive', { productId: prod[name], quantity: stock, note: 'Opening stock' });
}

// ---- members -----------------------------------------------------------
const pk = Object.fromEntries((await call('/packages')).map((p) => [p.name, p]));
const members = [
  // name, gender, phone, package, start offset (days), paid ₹, method, trainer
  ['Arjun Reddy', 'male', '9876510001', '3 months', -20, 5500, 'upi', RAVI],
  ['Divya Menon', 'female', '9876510002', '1 month', -26, 2000, 'cash', MEENA],
  ['Suresh Babu', 'male', '9876510003', '6 months', -60, 10000, 'card', RAVI],
  ['Lakshmi Priya', 'female', '9876510004', '12 months', -100, 12000, 'bank_transfer', MEENA],
  ['Mohammed Faiz', 'male', '9876510005', '1 month', -40, 2000, 'cash', KARTHIK],
  ['Anitha Raj', 'female', '9876510006', '3 months', -5, 3000, 'upi', MEENA],
  ['Vignesh M', 'male', '9876510007', '1 month', -3, 2000, 'cash', KARTHIK],
  ['Pooja Sharma', 'female', '9876510008', '3 months', -88, 5500, 'upi', MEENA],
  ['Rahul Dev', 'male', '9876510009', '6 months', -10, 6000, 'upi', RAVI],
  ['Nandhini K', 'female', '9876510010', '1 month', -28, 2000, 'upi', KARTHIK],
];
const mem = {};
for (const [name, gender, phone, pkg, off, paid, method, trainer] of members) {
  const r = await call('/members', {
    member: { name, gender, phone, dateOfBirth: '1995-04-12', address: 'Chennai' },
    membership: { packageId: pk[pkg].id, startDate: day(off) },
    payment: { amountPaise: paid * 100, method, ...(method === 'upi' ? { reference: 'UPI' + phone.slice(-5) } : {}) },
    trainerUserId: trainer,
  });
  mem[name] = r.id ?? r.memberId ?? r.contactId;
}
// a member with no plan yet
await call('/members', { member: { name: 'Keerthi Vasan', gender: 'male', phone: '9876510011' } });

// ---- a member login, so the member page can be shown ---------------------
await call(`/members/${mem['Rahul Dev']}/login`, { email: 'rahul@arrowfitness.test', password: 'Member-Demo-2026' });

// ---- check-ins today ---------------------------------------------------
for (const n of ['Arjun Reddy', 'Divya Menon', 'Suresh Babu', 'Rahul Dev', 'Anitha Raj']) await call('/attendance/check-in', { contactId: mem[n] });
await call('/attendance/check-out', { contactId: mem['Divya Menon'] });

// ---- plans, goals, progress --------------------------------------------
await call(`/members/${mem['Arjun Reddy']}/workouts`, {
  title: 'Push / Pull / Legs', goal: 'Muscle gain',
  exercises: [
    { weekday: 1, exercise: 'Bench press', sets: 4, reps: 8 },
    { weekday: 1, exercise: 'Overhead press', sets: 3, reps: 10 },
    { weekday: 2, exercise: 'Deadlift', sets: 4, reps: 6 },
    { weekday: 2, exercise: 'Pull-ups', sets: 3, reps: 8 },
    { weekday: 3, exercise: 'Squat', sets: 4, reps: 8 },
    { weekday: 3, exercise: 'Leg press', sets: 3, reps: 12 },
  ],
});
await call(`/members/${mem['Divya Menon']}/workouts`, {
  title: 'Fat-loss circuit', goal: 'Weight loss',
  exercises: [
    { weekday: 1, exercise: 'Treadmill intervals', durationMinutes: 25 },
    { weekday: 1, exercise: 'Goblet squat', sets: 3, reps: 15 },
    { weekday: 3, exercise: 'Kettlebell swing', sets: 4, reps: 15 },
    { weekday: 5, exercise: 'Plank', sets: 3, durationMinutes: 1 },
  ],
});
await call(`/members/${mem['Divya Menon']}/diets`, {
  calorieTarget: 1700, restrictions: 'Vegetarian',
  meals: [
    { meal: 'breakfast', description: 'Oats with fruit and a boiled egg white' },
    { meal: 'lunch', description: '2 chapati, dal, vegetables and curd' },
    { meal: 'evening_snack', description: 'Sprouts salad' },
    { meal: 'dinner', description: 'Grilled paneer with vegetables' },
  ],
});
await call(`/members/${mem['Arjun Reddy']}/goals`, { goal: 'Reach 75 kg lean', targetWeightKg: 75, targetDate: day(90) });
await call(`/members/${mem['Divya Menon']}/goals`, { goal: 'Lose 6 kg', targetWeightKg: 58, targetDate: day(60) });
for (const [n, w, waist] of [['Arjun Reddy', 68, 84], ['Divya Menon', 66, 82]]) {
  await call(`/members/${mem[n]}/progress`, { measuredOn: day(-18), weightKg: w, waistCm: waist, heightCm: 172 });
  await call(`/members/${mem[n]}/progress`, { measuredOn: day(-2), weightKg: n === 'Arjun Reddy' ? w + 2 : w - 2.5, waistCm: waist - 2 });
}

// ---- product sales ------------------------------------------------------
await call('/invoices', { contactId: mem['Arjun Reddy'], items: [{ productId: prod['Whey Protein 1 kg'], quantity: 1 }], discountPaise: 0, payment: { method: 'upi', reference: 'UPI-WHEY' } });
await call('/invoices', { customerName: 'Walk-in', items: [{ productId: prod['BCAA Drink'], quantity: 2 }, { productId: prod['Water Bottle 1 L'], quantity: 1 }], discountPaise: 1000, payment: { method: 'cash' } });
await call('/invoices', { contactId: mem['Rahul Dev'], items: [{ productId: prod['Gym Shaker'], quantity: 1 }, { productId: prod['Creatine 250 g'], quantity: 1 }], discountPaise: 0, payment: { method: 'cash' } });

// ---- inquiries ---------------------------------------------------------
for (const [name, phone, source, note, status] of [
  ['Harini S', '9790011111', 'instagram', 'Asked about the 3 month plan', 'new'],
  ['Gokul Raj', '9790022222', 'walk_in', 'Wants a trial session on Saturday', 'trial_booked'],
  ['Shalini P', '9790033333', 'referral', 'Referred by Divya Menon', 'follow_up'],
  ['Bala Murugan', '9790044444', 'phone', 'Called twice, no answer yet', 'contacted'],
  ['Ishaan T', '9790055555', 'website', 'Too far from his home', 'lost'],
]) {
  const r = await call('/inquiries', { name, phone, source, note });
  if (status !== 'new') await call(`/inquiries/${r.id}`, { status }, 'PATCH');
}

// ---- employees and staff attendance -----------------------------------
const cleaner = await call('/employees', { name: 'Selvi A', roleTitle: 'Housekeeping', phone: '9841055555', salaryPaise: 1200000, joinedOn: day(-300) });
const helper = await call('/employees', { name: 'Murugan', roleTitle: 'Desk helper', phone: '9841066666', salaryPaise: 1500000, joinedOn: day(-200) });
for (const [employeeId, status] of [[cleaner.id, 'present'], [helper.id, 'present']]) await call('/employees/attendance', { employeeId, workDate: day(0), status });
for (const t of [RAVI, MEENA]) await call('/employees/attendance', { trainerUserId: t, workDate: day(0), status: 'present' });
await call('/employees/attendance', { trainerUserId: KARTHIK, workDate: day(0), status: 'half_day' });

// ---- biometric test device --------------------------------------------
await call('/devices', { name: 'Main entrance (test device)', adapter: 'mock' });

console.log('Demo data ready.');
