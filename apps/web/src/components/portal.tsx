'use client';

import { useState } from 'react';
import { Empty, Loading, PageHead, Row, Stat, Table, Tabs, useApi } from '@/components/ui';
import { dmy, hm, methodLabel, rupees, todayISO } from '@/lib/format';

interface Portal {
  profile: { name: string; phone: string | null; email: string | null; memberCode: string; registeredOn: string; status: string };
  trainer: { name: string; specialisation: string | null; assignedOn: string } | null;
  memberships: { id: string; packageName: string; startDate: string; expiryDate: string; finalAmountPaise: number; status: string; paidPaise: number }[];
  payments: { id: string; receiptNo: string; amountPaise: number; method: string; reference: string | null; receivedOn: string; packageName: string | null }[];
  visits: { id: string; attendedOn: string; entryAt: string; exitAt: string | null }[];
  visitsThisMonth: number;
  workout: { title: string; goal: string | null; notes: string | null; exercises: { weekday: number; exercise: string; sets: number | null; reps: number | null; durationMinutes: number | null; notes: string | null }[] } | null;
  diet: { calorieTarget: number | null; restrictions: string | null; notes: string | null; meals: { meal: string; description: string }[] } | null;
  goals: { id: string; goal: string; targetWeightKg: string | null; targetDate: string | null; status: string }[];
  progress: { id: string; measuredOn: string; weightKg: string | null; heightCm: string | null; chestCm: string | null; waistCm: string | null; hipsCm: string | null; armsCm: string | null; thighsCm: string | null; notes: string | null }[];
}

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MEALS: [string, string][] = [['breakfast', 'Breakfast'], ['mid_morning', 'Mid-morning'], ['lunch', 'Lunch'], ['evening_snack', 'Evening snack'], ['dinner', 'Dinner']];

const daysBetween = (to: string) => Math.round((new Date(to.slice(0, 10)).getTime() - new Date(todayISO()).getTime()) / 86400000);

const GYM_TABS = ['Membership', 'Payments', 'Visits'] as const;

/** "My gym": the member's own plan, payments and visits. Read-only. */
export function MemberHome() {
  const { data, error, loading } = useApi<Portal>('/portal');
  const [tab, setTab] = useState<(typeof GYM_TABS)[number]>('Membership');

  const current = data?.memberships.find((m) => m.status === 'active' && daysBetween(m.expiryDate) >= 0) ?? null;
  const last = data?.memberships.find((m) => m.status === 'active') ?? null;
  const left = current ? daysBetween(current.expiryDate) : null;

  return (
    <div className="pane">
      <PageHead title={data ? `Hello, ${data.profile.name.split(' ')[0]}` : 'My gym'} />
      <Loading error={error} loading={loading}>
        {data && (
          <>
            <div className="bar">
              <b>{data.profile.memberCode}</b>
              <span>Trainer: <b>{data.trainer?.name ?? 'not assigned yet'}</b></span>
              <span>Joined: <b>{dmy(data.profile.registeredOn)}</b></span>
            </div>
            {!current && <div className="banner">{last ? `Your membership ended on ${dmy(last.expiryDate)}. Please visit the front desk to renew.` : 'You have no active membership. Please visit the front desk.'}</div>}
            {current && left !== null && left <= 7 && <div className="banner">Your membership ends on {dmy(current.expiryDate)} ({left === 0 ? 'today' : `${left} day${left === 1 ? '' : 's'} left`}). Please renew at the front desk.</div>}
            <div className="cards">
              <Stat label="Plan" value={current?.packageName ?? '—'} />
              <Stat label="Ends on" value={current ? dmy(current.expiryDate) : last ? dmy(last.expiryDate) : '—'} warn={!current} />
              <Stat label="Days left" value={left ?? 0} warn={left === null || left <= 7} />
              <Stat label="Visits this month" value={data.visitsThisMonth} />
            </div>
            <Tabs items={GYM_TABS} value={tab} onChange={setTab} />

            {tab === 'Membership' && (
              <Table empty="No membership yet." head={['Package', 'Start', 'Ends', { l: 'Amount', num: true }, { l: 'Paid', num: true }, { l: 'To pay', num: true }, 'Status']}>
                {data.memberships.map((m) => {
                  const toPay = Math.max(m.finalAmountPaise - m.paidPaise, 0);
                  const live = m.status === 'active' && daysBetween(m.expiryDate) >= 0;
                  return (
                    <Row key={m.id}><td>{m.packageName}</td><td>{dmy(m.startDate)}</td><td>{dmy(m.expiryDate)}</td><td className="num">{rupees(m.finalAmountPaise)}</td><td className="num">{rupees(m.paidPaise)}</td><td className="num"><b>{rupees(toPay)}</b></td>
                      <td><span className={`tag ${m.status !== 'active' ? 'inactive' : live ? 'active' : 'bad'}`}>{m.status !== 'active' ? 'cancelled' : live ? 'active' : 'expired'}</span></td></Row>
                  );
                })}
              </Table>
            )}

            {tab === 'Payments' && (
              <Table empty="No payments yet." head={['Receipt', 'Date', 'For', 'Method', { l: 'Amount', num: true }]}>
                {data.payments.map((p) => (
                  <Row key={p.id}><td><b>{p.receiptNo}</b></td><td>{dmy(p.receivedOn)}</td><td>{p.packageName ?? 'Product bill'}</td><td>{methodLabel(p.method)}{p.reference ? ` · ${p.reference}` : ''}</td><td className="num">{rupees(p.amountPaise)}</td></Row>
                ))}
              </Table>
            )}

            {tab === 'Visits' && (
              <Table empty="No visits yet." head={['Date', 'In', 'Out']}>
                {data.visits.map((v) => <Row key={v.id}><td>{dmy(v.attendedOn)}</td><td>{hm(v.entryAt)}</td><td>{hm(v.exitAt)}</td></Row>)}
              </Table>
            )}
          </>
        )}
      </Loading>
    </div>
  );
}

const TRAINER_TABS = ['Workout', 'Diet', 'Progress'] as const;

/** "My trainer": who the member's trainer is, and the workout, diet and progress the trainer keeps for them. Read-only. */
export function MemberTrainer() {
  const { data, error, loading } = useApi<Portal>('/portal');
  const [tab, setTab] = useState<(typeof TRAINER_TABS)[number]>('Workout');
  const t = data?.trainer;

  return (
    <div className="pane">
      <PageHead title="My trainer" />
      <Loading error={error} loading={loading}>
        {data && (
          <>
            {t ? (
              <div className="cards">
                <Stat label="Your trainer" value={t.name} />
                {t.specialisation && <Stat label="Specialises in" value={t.specialisation} />}
                <Stat label="Training with them since" value={dmy(t.assignedOn)} />
              </div>
            ) : (
              <div className="banner">You do not have a trainer yet. Please ask at the front desk.</div>
            )}
            <Tabs items={TRAINER_TABS} value={tab} onChange={setTab} />

            {tab === 'Workout' && (data.workout ? (
              <>
                <div className="card"><small>{data.workout.title}</small>{data.workout.goal && <div>Goal: {data.workout.goal}</div>}{data.workout.notes && <div className="ghost">{data.workout.notes}</div>}</div>
                {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                  const list = data.workout!.exercises.filter((e) => e.weekday === d);
                  return list.length === 0 ? null : (
                    <div className="card" key={d}>
                      <small>{DAYS[d]}</small>
                      <Table head={['Exercise', { l: 'Sets', num: true }, { l: 'Reps', num: true }, { l: 'Minutes', num: true }, 'Note']}>
                        {list.map((e, i) => <Row key={i}><td>{e.exercise}</td><td className="num">{e.sets ?? ''}</td><td className="num">{e.reps ?? ''}</td><td className="num">{e.durationMinutes ?? ''}</td><td>{e.notes ?? ''}</td></Row>)}
                      </Table>
                    </div>
                  );
                })}
              </>
            ) : <Empty>Your trainer has not made a workout plan for you yet.</Empty>)}

            {tab === 'Diet' && (data.diet ? (
              <>
                <div className="card">{data.diet.calorieTarget ? <div>Daily target: <b>{data.diet.calorieTarget} kcal</b></div> : null}{data.diet.restrictions && <div>Avoid: {data.diet.restrictions}</div>}{data.diet.notes && <div className="ghost">{data.diet.notes}</div>}</div>
                {MEALS.map(([k, l]) => { const m = data.diet!.meals.find((x) => x.meal === k); return m ? <div key={k} className="card"><small>{l}</small>{m.description}</div> : null; })}
              </>
            ) : <Empty>Your trainer has not made a diet plan for you yet.</Empty>)}

            {tab === 'Progress' && (
              <>
                {data.goals.length > 0 && (
                  <Table head={['Goal', { l: 'Target kg', num: true }, 'By', 'Status']}>
                    {data.goals.map((g) => <Row key={g.id}><td>{g.goal}</td><td className="num">{g.targetWeightKg ?? ''}</td><td>{g.targetDate ? dmy(g.targetDate) : ''}</td><td><span className={`tag ${g.status === 'achieved' ? 'active' : g.status === 'dropped' ? 'inactive' : 'warn'}`}>{g.status}</span></td></Row>)}
                  </Table>
                )}
                <Table empty="No measurements have been recorded yet." head={['Date', { l: 'Weight kg', num: true }, { l: 'Chest', num: true }, { l: 'Waist', num: true }, { l: 'Hips', num: true }, { l: 'Arms', num: true }, { l: 'Thighs', num: true }, 'Note']}>
                  {data.progress.map((p) => <Row key={p.id}><td>{dmy(p.measuredOn)}</td><td className="num">{p.weightKg ?? ''}</td><td className="num">{p.chestCm ?? ''}</td><td className="num">{p.waistCm ?? ''}</td><td className="num">{p.hipsCm ?? ''}</td><td className="num">{p.armsCm ?? ''}</td><td className="num">{p.thighsCm ?? ''}</td><td>{p.notes ?? ''}</td></Row>)}
                </Table>
              </>
            )}
          </>
        )}
      </Loading>
    </div>
  );
}
