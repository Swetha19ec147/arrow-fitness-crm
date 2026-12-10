'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Confirm, Field, Loading, Modal, Money, PageHead, Row, Table, Tabs, useAction, useApi } from '@/components/ui';
import { dmy, rupees, todayISO, toPaise, ROLE_LABEL, type Role } from '@/lib/format';

interface Login { id: string; name: string; email: string; role: Role; lastLoginAt: string | null; active: boolean }
interface Emp { id: string; name: string; roleTitle: string; phone: string | null; email: string | null; address: string | null; joinedOn: string; salaryPaise: number | null; active: boolean; todayStatus: string | null }
interface Mark { name: string; kind: string; workDate: string; status: string }

export default function Staff() {
  const [tab, setTab] = useState<'Logins' | 'Employees' | 'Staff attendance'>('Logins');
  return (
    <div className="pane">
      <PageHead title="Staff" />
      <Tabs items={['Logins', 'Employees', 'Staff attendance'] as const} value={tab} onChange={setTab} />
      {tab === 'Logins' && <Logins />}
      {tab === 'Employees' && <Employees />}
      {tab === 'Staff attendance' && <StaffAttendance />}
    </div>
  );
}

function Logins() {
  const { data, error, loading, reload } = useApi<Login[]>('/staff');
  const [add, setAdd] = useState(false);
  const [reset, setReset] = useState<Login | null>(null);
  const [remove, setRemove] = useState<Login | null>(null);
  return (
    <>
      <div className="bar"><span className="note ok">Each person signs in with their own email. The menu shows which kind of account it is.</span><span className="sp" /><button className="btn p" onClick={() => setAdd(true)}>+ Add login</button></div>
      <Loading error={error} loading={loading}>
        <Table empty="No logins yet." head={['Name', 'Email', 'Account type', 'Last sign-in', '']}>
          {data?.map((u) => (
            <Row key={u.id}><td><b>{u.name}</b></td><td>{u.email}</td><td><span className={`rolebadge ${u.role}`} style={{ marginTop: 0 }}>{ROLE_LABEL[u.role]}</span></td><td>{u.lastLoginAt ? dmy(u.lastLoginAt) : 'never'}</td>
              <td className="act">{u.role !== 'owner' && <><button className="btn sm" onClick={() => setReset(u)}>Reset password</button> <button className="btn sm danger" onClick={() => setRemove(u)}>Remove</button></>}</td></Row>
          ))}
        </Table>
      </Loading>
      {add && <AddLogin onClose={() => setAdd(false)} onDone={reload} />}
      {reset && <ResetPw u={reset} onClose={() => setReset(null)} />}
      {remove && remove.role === 'trainer' && <RemoveTrainer u={remove} onClose={() => setRemove(null)} onDone={reload} />}
      {remove && remove.role !== 'trainer' && <Confirm title="Remove login" danger action="Remove" message={<>Remove the login for <b>{remove.name}</b>? They can no longer sign in. Their past work stays on record.</>} onYes={async () => { await api(`/staff/${remove.id}`, { method: 'DELETE' }); reload(); }} onClose={() => setRemove(null)} />}
    </>
  );
}

interface Mine { id: string; memberCode: string; name: string; phone?: string }
interface TrainerRow { id: string; name: string; active: boolean; members: number }

/** Removing a trainer: shows who their members are, and can move them all to another trainer first. */
function RemoveTrainer({ u, onClose, onDone }: { u: Login; onClose: () => void; onDone: () => void }) {
  const mine = useApi<Mine[]>(`/members?trainerId=${u.id}&limit=200`);
  const trainers = useApi<TrainerRow[]>('/trainers');
  const [to, setTo] = useState('');
  const { run, busy } = useAction();
  const list = mine.data ?? [];
  const others = (trainers.data ?? []).filter((t) => t.id !== u.id && t.active).sort((a, b) => a.members - b.members);
  // With two or more other trainers the easy choice is already selected: share the members equally.
  const choice = to || (others.length > 1 ? 'share' : others[0]?.id ?? '');
  const targets = choice === 'share' ? others : others.filter((t) => t.id === choice);
  return (
    <Modal title={`Remove trainer · ${u.name}`} onClose={onClose} wide>
      <Loading error={mine.error} loading={mine.loading}>
        {list.length === 0 ? (
          <div>{u.name} has no members now. Removing the login stops them signing in; their past work stays on record.</div>
        ) : (
          <>
            <div className="note ok">{u.name} still has <b>{list.length}</b> member{list.length > 1 ? 's' : ''}. They must move to another trainer before this login can be removed.</div>
            <Table head={['ID', 'Member', 'Phone']}>
              {list.map((m) => <Row key={m.id}><td><b>{m.memberCode}</b></td><td>{m.name}</td><td>{m.phone ?? '—'}</td></Row>)}
            </Table>
            <Field label="Move them to">
              <select value={choice} onChange={(e) => setTo(e.target.value)}>
                {others.length > 1 && <option value="share">Share equally: {others.map((t) => t.name).join(', ')}</option>}
                {others.map((t) => <option key={t.id} value={t.id}>{t.name} only</option>)}
              </select>
            </Field>
            {others.length === 0 && <div className="note">There is no other active trainer. Add one under Trainers first.</div>}
          </>
        )}
      </Loading>
      <div className="bar"><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn danger" disabled={busy || mine.loading || (list.length > 0 && targets.length === 0)} onClick={async () => {
          const ok = await run(async () => {
            if (list.length > 0) await api('/members/assign-trainers', { body: { contactIds: list.map((m) => m.id), trainerUserIds: targets.map((t) => t.id), note: `Moved because ${u.name} was removed` } });
            await api(`/staff/${u.id}`, { method: 'DELETE' });
            return true;
          }, 'Trainer removed');
          if (ok !== undefined) { onDone(); onClose(); }
        }}>{list.length > 0 ? 'Move members and remove' : 'Remove'}</button></div>
    </Modal>
  );
}

function AddLogin({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: '', email: '', role: 'reception', password: '', phone: '', specialisation: '' });
  const { run, busy } = useAction();
  return (
    <Modal title="Add login" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => api('/staff', { body: { name: v.name.trim(), email: v.email.trim(), role: v.role, password: v.password, phone: v.role === 'trainer' && v.phone ? v.phone : undefined, specialisation: v.role === 'trainer' && v.specialisation ? v.specialisation : undefined } }), 'Login added');
        if (ok !== undefined) { onDone(); onClose(); }
      }}>
        <Field label="Account type"><select value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}><option value="reception">Reception</option><option value="trainer">Trainer</option></select></Field>
        <Field label="Name"><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Email (their login)"><input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="Password" hint="At least 10 characters."><input type="text" autoComplete="off" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
        {v.role === 'trainer' && <><Field label="Phone"><input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field><Field label="Speciality"><input value={v.specialisation} onChange={(e) => setV({ ...v, specialisation: e.target.value })} /></Field></>}
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !v.name.trim() || !v.email.trim() || v.password.length < 10}>Add login</button></div>
      </form>
    </Modal>
  );
}

function ResetPw({ u, onClose }: { u: Login; onClose: () => void }) {
  const [pw, setPw] = useState('');
  const { run, busy } = useAction();
  return (
    <Modal title={`Reset password · ${u.name}`} onClose={onClose}>
      <div className="note ok">They are signed out on every device and must use the new password.</div>
      <Field label="New password" hint="At least 10 characters."><input type="text" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
      <div className="bar"><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn p" disabled={busy || pw.length < 10} onClick={async () => { const ok = await run(() => api(`/staff/${u.id}/reset-password`, { body: { password: pw } }), 'Password reset'); if (ok !== undefined) onClose(); }}>Reset</button></div>
    </Modal>
  );
}

function Employees() {
  const { data, error, loading, reload } = useApi<Emp[]>('/employees');
  const [edit, setEdit] = useState<Emp | 'new' | null>(null);
  const { run } = useAction();
  const mark = async (e: Emp, status: string) => { await run(() => api('/employees/attendance', { body: { employeeId: e.id, workDate: todayISO(), status } }), 'Marked'); reload(); };
  return (
    <>
      <div className="bar"><span className="note ok">Cleaners, desk staff and others who do not sign in. Trainers are marked under Staff attendance.</span><span className="sp" /><button className="btn p" onClick={() => setEdit('new')}>+ Add employee</button></div>
      <Loading error={error} loading={loading}>
        <Table empty="No employees yet." head={['Name', 'Role', 'Phone', 'Joined', { l: 'Salary', num: true }, 'Today', '']}>
          {data?.map((e) => (
            <Row key={e.id}><td><b>{e.name}</b>{!e.active && <span className="tag inactive"> inactive</span>}</td><td>{e.roleTitle}</td><td>{e.phone ?? '—'}</td><td>{dmy(e.joinedOn)}</td><td className="num">{rupees(e.salaryPaise)}</td>
              <td>{e.active ? <select className="in" style={{ minHeight: 34, width: 130 }} aria-label={`Today for ${e.name}`} value={e.todayStatus ?? ''} onChange={(x) => x.target.value && mark(e, x.target.value)}><option value="">Not marked</option><option value="present">Present</option><option value="absent">Absent</option><option value="half_day">Half day</option><option value="leave">Leave</option></select> : '—'}</td>
              <td className="act"><button className="btn sm" onClick={() => setEdit(e)}>Edit</button></td></Row>
          ))}
        </Table>
      </Loading>
      {edit && <EmpModal e={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={reload} />}
    </>
  );
}

function EmpModal({ e, onClose, onDone }: { e: Emp | null; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: e?.name ?? '', roleTitle: e?.roleTitle ?? '', phone: e?.phone ?? '', email: e?.email ?? '', address: e?.address ?? '', salary: e?.salaryPaise ? String(e.salaryPaise / 100) : '', active: e?.active ?? true });
  const { run, busy } = useAction();
  return (
    <Modal title={e ? 'Edit employee' : 'Add employee'} onClose={onClose}>
      <form className="form" onSubmit={async (ev) => {
        ev.preventDefault();
        const body = { name: v.name.trim(), roleTitle: v.roleTitle.trim(), phone: v.phone || undefined, email: v.email || undefined, address: v.address || undefined, salaryPaise: v.salary ? (toPaise(v.salary) ?? undefined) : undefined, active: v.active };
        const ok = await run(() => api(e ? `/employees/${e.id}` : '/employees', { method: e ? 'PATCH' : 'POST', body }), 'Saved');
        if (ok !== undefined) { onDone(); onClose(); }
      }}>
        <Field label="Name"><input value={v.name} onChange={(x) => setV({ ...v, name: x.target.value })} /></Field>
        <Field label="Role"><input value={v.roleTitle} onChange={(x) => setV({ ...v, roleTitle: x.target.value })} placeholder="Housekeeping, Desk…" /></Field>
        <Field label="Phone"><input value={v.phone} onChange={(x) => setV({ ...v, phone: x.target.value })} /></Field>
        <Field label="Email"><input type="email" value={v.email} onChange={(x) => setV({ ...v, email: x.target.value })} /></Field>
        <Field label="Address" className="full"><input value={v.address} onChange={(x) => setV({ ...v, address: x.target.value })} /></Field>
        <Money label="Monthly salary (₹)" value={v.salary} onChange={(x) => setV({ ...v, salary: x })} hint=" " />
        <label className="check"><input type="checkbox" checked={v.active} onChange={(x) => setV({ ...v, active: x.target.checked })} /> Still working here</label>
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !v.name.trim() || !v.roleTitle.trim()}>Save</button></div>
      </form>
    </Modal>
  );
}

function StaffAttendance() {
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const { data, error, loading, reload } = useApi<Mark[]>(`/employees/attendance?month=${month}`);
  const trainers = useApi<Login[]>('/staff');
  const [t, setT] = useState('');
  const [status, setStatus] = useState('present');
  const { run, busy } = useAction();
  return (
    <>
      <div className="form">
        <Field label="Month"><input type="month" value={month} max={todayISO().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
        <Field label="Mark a trainer for today"><select value={t} onChange={(e) => setT(e.target.value)}><option value="">Choose trainer</option>{trainers.data?.filter((x) => x.role === 'trainer').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Status"><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="present">Present</option><option value="absent">Absent</option><option value="half_day">Half day</option><option value="leave">Leave</option></select></Field>
        <div style={{ alignSelf: 'end' }}><button className="btn p" disabled={busy || !t} onClick={async () => { await run(() => api('/employees/attendance', { body: { trainerUserId: t, workDate: todayISO(), status } }), 'Marked'); reload(); }}>Mark</button></div>
      </div>
      <Loading error={error} loading={loading}>
        <Table empty="No staff attendance marked this month." head={['Date', 'Name', 'Type', 'Status']}>
          {data?.map((m, i) => <Row key={i}><td>{dmy(m.workDate)}</td><td>{m.name}</td><td>{m.kind}</td><td><span className={`tag ${m.status === 'present' ? 'ok' : m.status === 'absent' ? 'bad' : 'warn'}`}>{m.status.replace('_', ' ')}</span></td></Row>)}
        </Table>
      </Loading>
    </>
  );
}
