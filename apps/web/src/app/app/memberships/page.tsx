'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Field, Loading, Modal, Money, PageHead, Row, StateTag, Table, Tabs, useAction, useApi, type MemberHit } from '@/components/ui';
import { dmy, rupees, toPaise } from '@/lib/format';

interface Pkg { id: string; name: string; months: number | null; days: number | null; pricePaise: number; active: boolean }

export default function Memberships() {
  const [tab, setTab] = useState<'Expiring soon' | 'Expired' | 'Packages'>('Expiring soon');
  return (
    <div className="pane">
      <PageHead title="Memberships" />
      <Tabs items={['Expiring soon', 'Expired', 'Packages'] as const} value={tab} onChange={setTab} />
      {tab === 'Packages' ? <Packages /> : <MemberList state={tab === 'Expired' ? 'expired' : 'active'} soon={tab === 'Expiring soon'} />}
    </div>
  );
}

function MemberList({ state, soon }: { state: string; soon: boolean }) {
  const { data, error, loading } = useApi<MemberHit[]>(`/members?state=${state}&limit=200`);
  const router = useRouter();
  const limit = new Date(); limit.setDate(limit.getDate() + 30);
  const rows = (data ?? []).filter((m) => !soon || (m.expiryDate && new Date(m.expiryDate.slice(0, 10)) <= limit)).sort((a, b) => String(a.expiryDate).localeCompare(String(b.expiryDate)));
  return (
    <Loading error={error} loading={loading}>
      {soon && <div className="note ok">Active members whose membership ends in the next 30 days.</div>}
      <Table empty={soon ? 'No membership ends in the next 30 days.' : 'No expired memberships.'} head={['ID', 'Name', 'Phone', 'Package', 'Expires', 'Trainer', 'Status', { l: 'Pending', num: true }]}>
        {rows.map((m) => (
          <Row key={m.id} onOpen={() => router.push(`/app/members/${m.id}`)}>
            <td><b>{m.memberCode}</b></td><td>{m.name}</td><td>{m.phone}</td><td>{m.packageName}</td><td>{dmy(m.expiryDate)}</td><td>{m.trainerName ?? '—'}</td><td><StateTag state={m.state} /></td><td className="num">{rupees(m.pendingPaise)}</td>
          </Row>
        ))}
      </Table>
    </Loading>
  );
}

function Packages() {
  const { data, error, loading, reload } = useApi<Pkg[]>('/packages?all=1');
  const [edit, setEdit] = useState<Pkg | 'new' | null>(null);
  return (
    <>
      <div className="bar"><span className="note ok">Changing a price affects new memberships only. Existing ones keep the price they were sold at.</span><span className="sp" /><button className="btn p" onClick={() => setEdit('new')}>+ Add package</button></div>
      <Loading error={error} loading={loading}>
        <Table empty="No packages yet." head={['Package', 'Length', { l: 'Price', num: true }, 'Status', '']}>
          {data?.map((p) => (
            <Row key={p.id}><td><b>{p.name}</b></td><td>{p.months ? `${p.months} month${p.months > 1 ? 's' : ''}` : `${p.days} days`}</td><td className="num">{rupees(p.pricePaise)}</td><td>{p.active ? <span className="tag ok">On sale</span> : <span className="tag inactive">Hidden</span>}</td><td className="act"><button className="btn sm" onClick={() => setEdit(p)}>Edit</button></td></Row>
          ))}
        </Table>
      </Loading>
      {edit && <PackageModal p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={reload} />}
    </>
  );
}

function PackageModal({ p, onClose, onDone }: { p: Pkg | null; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(p?.name ?? '');
  const [unit, setUnit] = useState<'months' | 'days'>(p?.days && !p.months ? 'days' : 'months');
  const [len, setLen] = useState(String(p?.months ?? p?.days ?? ''));
  const [price, setPrice] = useState(p ? String(p.pricePaise / 100) : '');
  const [active, setActive] = useState(p?.active ?? true);
  const { run, busy } = useAction();
  const pp = toPaise(price);
  return (
    <Modal title={p ? 'Edit package' : 'Add package'} onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const body = { name: name.trim(), [unit]: Number(len), pricePaise: pp, active };
        const ok = await run(() => api(p ? `/packages/${p.id}` : '/packages', { method: p ? 'PATCH' : 'POST', body }), 'Saved');
        if (ok !== undefined) { onDone(); onClose(); }
      }}>
        <Field label="Name" className="full"><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. 3 months" /></Field>
        <Field label="Length"><input inputMode="numeric" value={len} onChange={(e) => setLen(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="In"><select value={unit} onChange={(e) => setUnit(e.target.value as 'months' | 'days')}><option value="months">Months</option><option value="days">Days</option></select></Field>
        <Money label="Price (₹)" value={price} onChange={setPrice} hint=" " />
        <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> On sale</label>
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !name.trim() || !Number(len) || pp === null}>Save</button></div>
      </form>
    </Modal>
  );
}
