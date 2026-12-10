'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Field, Loading, Modal, PageHead, Row, Table, useAction, useApi } from '@/components/ui';
import { dmy } from '@/lib/format';

interface Inq { id: string; name: string; phone: string; email: string | null; source: string; note: string | null; createdAt: string; status: string; statusName: string }
const STATUSES: [string, string][] = [['new', 'New'], ['contacted', 'Contacted'], ['follow_up', 'Follow-up'], ['trial_booked', 'Trial booked'], ['joined', 'Joined'], ['lost', 'Lost']];
const SOURCES: [string, string][] = [['walk_in', 'Walk-in'], ['phone', 'Phone'], ['website', 'Website'], ['instagram', 'Instagram'], ['facebook', 'Facebook'], ['referral', 'Referral'], ['other', 'Other']];

export default function Inquiries() {
  const [filter, setFilter] = useState('');
  const { data, error, loading, reload } = useApi<Inq[]>(`/inquiries${filter ? `?status=${filter}` : ''}`);
  const [add, setAdd] = useState(false);
  const { run } = useAction();
  const router = useRouter();
  return (
    <div className="pane">
      <PageHead title="Inquiries"><button className="btn p" onClick={() => setAdd(true)}>+ Add inquiry</button></PageHead>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={filter === ''} onClick={() => setFilter('')}>All</button>
        {STATUSES.map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <Loading error={error} loading={loading}>
        <Table empty="No inquiries here." head={['Name', 'Phone', 'Source', 'Added', 'Note', 'Status', '']}>
          {data?.map((i) => (
            <Row key={i.id}>
              <td><b>{i.name}</b></td><td>{i.phone}</td><td>{SOURCES.find((s) => s[0] === i.source)?.[1] ?? i.source}</td><td>{dmy(i.createdAt)}</td><td>{i.note ?? ''}</td>
              <td>{i.status === 'joined' ? <span className="tag active">Joined</span> : (
                <select className="in" style={{ minHeight: 34, width: 150 }} aria-label={`Status of ${i.name}`} value={i.status}
                  onChange={async (e) => { await run(() => api(`/inquiries/${i.id}`, { method: 'PATCH', body: { status: e.target.value } }), 'Status updated'); reload(); }}>
                  {STATUSES.filter(([k]) => k !== 'joined').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              )}</td>
              <td className="act">{i.status !== 'joined' && <button className="btn sm p" onClick={() => router.push(`/app/new-member?name=${encodeURIComponent(i.name)}&phone=${encodeURIComponent(i.phone)}`)}>Join as member</button>}</td>
            </Row>
          ))}
        </Table>
      </Loading>
      {add && <AddInquiry onClose={() => setAdd(false)} onDone={reload} />}
    </div>
  );
}

function AddInquiry({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: '', phone: '', email: '', source: 'walk_in', note: '' });
  const { run, busy } = useAction();
  return (
    <Modal title="Add inquiry" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const ok = await run(() => api('/inquiries', { body: { ...v, email: v.email || undefined, note: v.note || undefined } }), 'Inquiry added'); if (ok !== undefined) { onDone(); onClose(); } }}>
        <Field label="Name"><input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Phone"><input inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        <Field label="Email (optional)"><input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="Source"><select value={v.source} onChange={(e) => setV({ ...v, source: e.target.value })}>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Note" className="full"><textarea value={v.note} maxLength={1000} onChange={(e) => setV({ ...v, note: e.target.value })} /></Field>
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !v.name.trim() || v.phone.trim().length < 5}>Save</button></div>
      </form>
    </Modal>
  );
}
