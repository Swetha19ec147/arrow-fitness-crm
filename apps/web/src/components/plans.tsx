'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { dmy, todayISO } from '@/lib/format';
import { DateInput, Empty, Field, Loading, useAction, useApi } from './ui';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/* ================= workout ================= */
interface Ex { weekday: number; exercise: string; sets: string; reps: string; duration: string; notes: string }
interface WPlan { id: string; title: string; goal: string | null; notes: string | null; active: boolean; createdAt: string; replacedAt: string | null; by: string | null; exercises: { weekday: number; exercise: string; sets: number | null; reps: number | null; durationMinutes: number | null; notes: string | null }[] }

export function WorkoutPanel({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const { data, error, loading, reload } = useApi<WPlan[]>(`/members/${memberId}/workouts`);
  const active = data?.find((p) => p.active);
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<Ex[]>([]);
  const [day, setDay] = useState(1);
  const [history, setHistory] = useState(false);
  const { run, busy } = useAction();
  useEffect(() => {
    setTitle(active?.title ?? '');
    setRows((active?.exercises ?? []).map((e) => ({ weekday: e.weekday, exercise: e.exercise, sets: e.sets?.toString() ?? '', reps: e.reps?.toString() ?? '', duration: e.durationMinutes?.toString() ?? '', notes: e.notes ?? '' })));
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (i: number, k: keyof Ex, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const num = (s: string) => (s.trim() ? Number(s) : undefined);
  const bad = !title.trim() || rows.length === 0 || rows.some((r) => !r.exercise.trim());

  return (
    <Loading error={error} loading={loading}>
      {canEdit ? (
        <div className="pane">
          <div className="bar">
            <Field label="Plan name" className="w"><input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Fat loss, 5 days" /></Field>
            <span className="sp" />
            <button className="btn" onClick={() => setHistory((h) => !h)}>{history ? 'Hide history' : `History (${data?.length ?? 0})`}</button>
          </div>
          <div className="bar" role="tablist" aria-label="Day of the week">
            {DAYS.map((d, i) => <button key={d} role="tab" aria-selected={day === i + 1} className={`btn day${day === i + 1 ? ' p' : ''}`} onClick={() => setDay(i + 1)}>{d} {rows.filter((r) => r.weekday === i + 1).length || ''}</button>)}
          </div>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Exercise</th><th>Sets</th><th>Reps</th><th>Minutes</th><th>Notes</th><th /></tr></thead>
              <tbody>
                {rows.map((r, i) => r.weekday !== day ? null : (
                  <tr key={i}>
                    <td><input className="in" aria-label="Exercise" value={r.exercise} maxLength={120} onChange={(e) => set(i, 'exercise', e.target.value)} /></td>
                    <td style={{ width: 80 }}><input className="in" aria-label="Sets" inputMode="numeric" value={r.sets} onChange={(e) => set(i, 'sets', e.target.value.replace(/\D/g, ''))} /></td>
                    <td style={{ width: 80 }}><input className="in" aria-label="Reps" inputMode="numeric" value={r.reps} onChange={(e) => set(i, 'reps', e.target.value.replace(/\D/g, ''))} /></td>
                    <td style={{ width: 90 }}><input className="in" aria-label="Minutes" inputMode="numeric" value={r.duration} onChange={(e) => set(i, 'duration', e.target.value.replace(/\D/g, ''))} /></td>
                    <td><input className="in" aria-label="Notes" value={r.notes} maxLength={300} onChange={(e) => set(i, 'notes', e.target.value)} /></td>
                    <td className="act"><button className="btn sm danger" aria-label="Remove exercise" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.every((r) => r.weekday !== day) && <Empty>No exercises on {DAYS[day - 1]} yet.</Empty>}
          </div>
          <div className="bar">
            <button className="btn" onClick={() => setRows((r) => [...r, { weekday: day, exercise: '', sets: '', reps: '', duration: '', notes: '' }])}>+ Add exercise</button>
            <span className="sp" />
            <span className="hint ghost">Saving keeps the old plan in history and adds this one as the new version.</span>
            <button className="btn p" disabled={busy || bad} onClick={async () => {
              const ok = await run(() => api('/members/' + memberId + '/workouts', { body: { title: title.trim(), exercises: rows.map((r) => ({ weekday: r.weekday, exercise: r.exercise.trim(), sets: num(r.sets), reps: num(r.reps), durationMinutes: num(r.duration), notes: r.notes.trim() || undefined })) } }), 'Saved as a new version');
              if (ok !== undefined) reload();
            }}>Save as new version</button>
          </div>
        </div>
      ) : !active ? <Empty>No workout plan yet.</Empty> : <ReadWorkout plan={active} />}
      {history && data && (
        <div className="pane" style={{ marginTop: 16 }}>
          <h3>Earlier versions</h3>
          {data.length === 0 ? <Empty>No versions yet.</Empty> : data.map((p) => (
            <details key={p.id} className="card"><summary><b>{p.title}</b> · {dmy(p.createdAt)}{p.active ? ' · current' : ` · replaced ${dmy(p.replacedAt)}`} · by {p.by ?? '—'}</summary><ReadWorkout plan={p} /></details>
          ))}
        </div>
      )}
      {!canEdit && data && data.length > 1 && <p className="hint ghost">{data.length - 1} earlier version(s) are kept.</p>}
    </Loading>
  );
}

function ReadWorkout({ plan }: { plan: WPlan }) {
  return (
    <div className="pane">
      <h3>{plan.title}</h3>
      {DAYS.map((d, i) => {
        const ex = plan.exercises.filter((e) => e.weekday === i + 1);
        if (!ex.length) return null;
        return (
          <div key={d} className="card"><small>{d}</small>
            {ex.map((e, j) => <div key={j}>{e.exercise} {e.sets ? `· ${e.sets}×${e.reps ?? '—'}` : ''} {e.durationMinutes ? `· ${e.durationMinutes} min` : ''} {e.notes ? <span className="ghost">({e.notes})</span> : null}</div>)}
          </div>
        );
      })}
    </div>
  );
}

/* ================= diet ================= */
const MEALS: [string, string][] = [['breakfast', 'Breakfast'], ['mid_morning', 'Mid-morning'], ['lunch', 'Lunch'], ['evening_snack', 'Evening snack'], ['dinner', 'Dinner']];
interface DPlan { id: string; calorieTarget: number | null; restrictions: string | null; notes: string | null; active: boolean; createdAt: string; replacedAt: string | null; by: string | null; meals: { meal: string; description: string }[] }

export function DietPanel({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const { data, error, loading, reload } = useApi<DPlan[]>(`/members/${memberId}/diets`);
  const active = data?.find((p) => p.active);
  const [cal, setCal] = useState('');
  const [restr, setRestr] = useState('');
  const [meals, setMeals] = useState<Record<string, string>>({});
  const [history, setHistory] = useState(false);
  const { run, busy } = useAction();
  useEffect(() => {
    setCal(active?.calorieTarget?.toString() ?? '');
    setRestr(active?.restrictions ?? '');
    setMeals(Object.fromEntries((active?.meals ?? []).map((m) => [m.meal, m.description])));
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const filled = MEALS.filter(([k]) => meals[k]?.trim());

  return (
    <Loading error={error} loading={loading}>
      {canEdit ? (
        <div className="pane">
          <div className="form">
            <Field label="Daily calories (optional)"><input inputMode="numeric" value={cal} onChange={(e) => setCal(e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label="Allergies or food limits (optional)"><input value={restr} maxLength={500} onChange={(e) => setRestr(e.target.value)} /></Field>
            {MEALS.map(([k, l]) => <Field key={k} label={l} className="full"><textarea value={meals[k] ?? ''} maxLength={500} onChange={(e) => setMeals((m) => ({ ...m, [k]: e.target.value }))} /></Field>)}
          </div>
          <div className="bar">
            <button className="btn" onClick={() => setHistory((h) => !h)}>{history ? 'Hide history' : `History (${data?.length ?? 0})`}</button>
            <span className="sp" />
            <span className="hint ghost">Saving keeps the old plan in history.</span>
            <button className="btn p" disabled={busy || filled.length === 0} onClick={async () => {
              const ok = await run(() => api(`/members/${memberId}/diets`, { body: { calorieTarget: cal ? Number(cal) : undefined, restrictions: restr.trim() || undefined, meals: filled.map(([k]) => ({ meal: k, description: meals[k].trim() })) } }), 'Saved as a new version');
              if (ok !== undefined) reload();
            }}>Save as new version</button>
          </div>
        </div>
      ) : !active ? <Empty>No diet plan yet.</Empty> : <ReadDiet plan={active} />}
      {history && data && (
        <div className="pane" style={{ marginTop: 16 }}>
          <h3>Earlier versions</h3>
          {data.map((p) => <details key={p.id} className="card"><summary><b>{dmy(p.createdAt)}</b>{p.active ? ' · current' : ` · replaced ${dmy(p.replacedAt)}`} · by {p.by ?? '—'}</summary><ReadDiet plan={p} /></details>)}
        </div>
      )}
    </Loading>
  );
}

function ReadDiet({ plan }: { plan: DPlan }) {
  return (
    <div className="pane">
      {plan.calorieTarget ? <div>Target: <b>{plan.calorieTarget} kcal</b> a day</div> : null}
      {plan.restrictions ? <div className="note">Avoid: {plan.restrictions}</div> : null}
      {MEALS.map(([k, l]) => { const m = plan.meals.find((x) => x.meal === k); return m ? <div key={k} className="card"><small>{l}</small>{m.description}</div> : null; })}
    </div>
  );
}

/* ================= goals and progress ================= */
interface Goal { id: string; goal: string; targetWeightKg: string | null; targetDate: string | null; status: string }
interface Prog { id: string; measuredOn: string; weightKg: string | null; heightCm: string | null; chestCm: string | null; waistCm: string | null; hipsCm: string | null; armsCm: string | null; thighsCm: string | null; notes: string | null }
interface MemberBits { goals: Goal[]; progress: Prog[] }

export function GoalsPanel({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const { data, error, loading, reload } = useApi<MemberBits>(`/members/${memberId}`);
  const [goal, setGoal] = useState('');
  const [kg, setKg] = useState('');
  const [by, setBy] = useState('');
  const { run, busy } = useAction();
  return (
    <Loading error={error} loading={loading}>
      <div className="pane">
        {canEdit && (
          <form className="form" onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => api(`/members/${memberId}/goals`, { body: { goal: goal.trim(), targetWeightKg: kg ? Number(kg) : undefined, targetDate: by || undefined } }), 'Goal added');
            if (ok !== undefined) { setGoal(''); setKg(''); setBy(''); reload(); }
          }}>
            <Field label="Goal" className="full"><input required value={goal} maxLength={200} onChange={(e) => setGoal(e.target.value)} placeholder="e.g. Lose 6 kg" /></Field>
            <Field label="Target weight (kg)"><input inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
            <Field label="Target date"><DateInput value={by} min={todayISO()} onChange={(e) => setBy(e.target.value)} /></Field>
            <div className="bar full"><span className="sp" /><button className="btn p" disabled={busy || !goal.trim()}>Add goal</button></div>
          </form>
        )}
        {data && data.goals.length === 0 ? <Empty>No goals set yet.</Empty> : (
          <div className="tablewrap"><table>
            <thead><tr><th>Goal</th><th>Target</th><th>By</th><th>Status</th><th /></tr></thead>
            <tbody>{data?.goals.map((g) => (
              <tr key={g.id}><td>{g.goal}</td><td>{g.targetWeightKg ? `${g.targetWeightKg} kg` : '—'}</td><td>{dmy(g.targetDate)}</td><td><span className={`tag ${g.status === 'achieved' ? 'active' : g.status === 'dropped' ? 'inactive' : 'new'}`}>{g.status}</span></td>
                <td className="act">{canEdit && g.status === 'active' && <>
                  <button className="btn sm" onClick={async () => { await run(() => api(`/goals/${g.id}`, { method: 'PATCH', body: { status: 'achieved' } }), 'Marked achieved'); reload(); }}>Achieved</button>{' '}
                  <button className="btn sm" onClick={async () => { await run(() => api(`/goals/${g.id}`, { method: 'PATCH', body: { status: 'dropped' } }), 'Goal dropped'); reload(); }}>Drop</button></>}</td></tr>
            ))}</tbody></table></div>
        )}
      </div>
    </Loading>
  );
}

const FIELDS: [keyof Prog, string][] = [['weightKg', 'Weight kg'], ['heightCm', 'Height cm'], ['chestCm', 'Chest cm'], ['waistCm', 'Waist cm'], ['hipsCm', 'Hips cm'], ['armsCm', 'Arms cm'], ['thighsCm', 'Thighs cm']];
const delta = (a: string | null, b: string | null) => (a === null || b === null ? '' : (() => { const d = Number(a) - Number(b); return d === 0 ? '±0' : `${d > 0 ? '+' : ''}${d.toFixed(1)}`; })());

export function ProgressPanel({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const { data, error, loading, reload } = useApi<MemberBits>(`/members/${memberId}`);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const { run, busy } = useAction();
  const [latest, prev] = data?.progress ?? [];
  const any = FIELDS.some(([k]) => vals[k]);
  return (
    <Loading error={error} loading={loading}>
      <div className="pane">
        {canEdit && (
          <form className="form" onSubmit={async (e) => {
            e.preventDefault();
            const body: Record<string, unknown> = { measuredOn: date, notes: notes.trim() || undefined };
            for (const [k] of FIELDS) if (vals[k]) body[k] = Number(vals[k]);
            const ok = await run(() => api(`/members/${memberId}/progress`, { body }), 'Assessment saved');
            if (ok !== undefined) { setVals({}); setNotes(''); reload(); }
          }}>
            <Field label="Date"><DateInput value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
            {FIELDS.map(([k, l]) => <Field key={k} label={l}><input inputMode="decimal" value={vals[k] ?? ''} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value.replace(/[^\d.]/g, '') }))} /></Field>)}
            <Field label="Notes" className="full"><input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} /></Field>
            <div className="bar full"><span className="sp" /><button className="btn p" disabled={busy || !any}>Save assessment</button></div>
          </form>
        )}
        {!latest ? <Empty>No assessments yet.</Empty> : (
          <div className="tablewrap"><table>
            <thead><tr><th>Measure</th><th className="num">Latest {dmy(latest.measuredOn)}</th><th className="num">{prev ? `Before ${dmy(prev.measuredOn)}` : 'Before'}</th><th className="num">Change</th></tr></thead>
            <tbody>{FIELDS.map(([k, l]) => <tr key={k}><td>{l}</td><td className="num">{latest[k] ?? '—'}</td><td className="num">{prev?.[k] ?? '—'}</td><td className="num"><b>{delta(latest[k] as string | null, (prev?.[k] as string | null) ?? null)}</b></td></tr>)}</tbody></table></div>
        )}
        {data && data.progress.length > 2 && (
          <details className="card"><summary>All assessments ({data.progress.length})</summary>
            <div className="tablewrap"><table><thead><tr><th>Date</th>{FIELDS.map(([, l]) => <th key={l} className="num">{l}</th>)}</tr></thead>
              <tbody>{data.progress.map((p) => <tr key={p.id}><td>{dmy(p.measuredOn)}</td>{FIELDS.map(([k]) => <td key={k} className="num">{p[k] ?? '—'}</td>)}</tr>)}</tbody></table></div></details>
        )}
      </div>
    </Loading>
  );
}
