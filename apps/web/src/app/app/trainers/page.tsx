'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Field, Loading, Modal, PageHead, Row, Table, useAction, useApi } from '@/components/ui';
import { dmy } from '@/lib/format';

interface Staff { id: string; name: string; email: string; role: string; phone: string | null; specialisation: string | null; active: boolean; members: number; lastLoginAt: string | null }

export default function Trainers() {
  const { data, error, loading, reload } = useApi<Staff[]>('/staff');
  const trainers = (data ?? []).filter((s) => s.role === 'trainer');
  const [add, setAdd] = useState(false);
  return (
    <div className="pane">
      <PageHead title="Trainers"><button className="btn p" onClick={() => setAdd(true)}>+ Add trainer</button></PageHead>
      <Loading error={error} loading={loading}>
        <Table empty="No trainers yet. Add one so members can be assigned." head={['Trainer', 'Email', 'Phone', 'Speciality', { l: 'Members', num: true }, 'Last sign-in', 'Status']}>
          {trainers.map((t) => (
            <Row key={t.id}><td><b>{t.name}</b></td><td>{t.email}</td><td>{t.phone ?? '—'}</td><td>{t.specialisation ?? '—'}</td><td className="num">{t.members}</td><td>{t.lastLoginAt ? dmy(t.lastLoginAt) : 'never'}</td><td>{t.active ? <span className="tag ok">Active</span> : <span className="tag inactive">Inactive</span>}</td></Row>
          ))}
        </Table>
        <div className="note ok">Trainer logins can only see the members assigned to them. Reset passwords or remove logins under Staff.</div>
      </Loading>
      {add && <AddTrainer onClose={() => setAdd(false)} onDone={reload} />}
    </div>
  );
}

function AddTrainer({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: '', email: '', password: '', phone: '', specialisation: '' });
  const { run, busy } = useAction();
  return (
    <Modal title="Add trainer" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => api('/staff', { body: { name: v.name.trim(), email: v.email.trim(), role: 'trainer', password: v.password, phone: v.phone || undefined, specialisation: v.specialisation || undefined } }), 'Trainer added');
        if (ok !== undefined) { onDone(); onClose(); }
      }}>
        <Field label="Name"><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Email (their login)"><input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="Password" hint="At least 10 characters. Tell them to change it after the first sign-in."><input type="text" autoComplete="off" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
        <Field label="Phone"><input inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        <Field label="Speciality" className="full"><input value={v.specialisation} onChange={(e) => setV({ ...v, specialisation: e.target.value })} placeholder="Strength, yoga, weight loss…" /></Field>
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !v.name.trim() || !v.email.trim() || v.password.length < 10}>Add trainer</button></div>
      </form>
    </Modal>
  );
}
