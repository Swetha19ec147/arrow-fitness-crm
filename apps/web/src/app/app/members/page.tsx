'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Loading, PageHead, Row, StateTag, Table, useApi, type MemberHit } from '@/components/ui';
import { dmy } from '@/lib/format';
import { useSession } from '@/lib/session';

export default function Members() {
  const { me } = useSession();
  const role = me!.user.role;
  const router = useRouter();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [state, setState] = useState('');
  const [trainer, setTrainer] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const qs = new URLSearchParams({ limit: '100' });
  if (q) qs.set('search', q);
  if (state) qs.set('state', state);
  if (trainer) qs.set('trainerId', trainer);
  const { data, error, loading } = useApi<MemberHit[]>(`/members?${qs}`);
  const trainers = useApi<{ id: string; name: string }[]>(role === 'trainer' ? null : '/trainers');
  const money = role !== 'trainer';

  const exportCsv = () => {
    const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [['Member ID', 'Name', 'Phone', 'Package', 'Expires', 'Trainer', 'Status', 'Pending paise'], ...(data ?? []).map((m) => [m.memberCode, m.name, m.phone, m.packageName, m.expiryDate?.slice(0, 10), m.trainerName, m.state, m.pendingPaise])];
    const url = URL.createObjectURL(new Blob(['﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'members.csv'; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="pane">
      <PageHead title={role === 'trainer' ? 'My members' : 'Members'}>
        {money && <button className="btn" onClick={exportCsv} disabled={!data?.length}>Export CSV</button>}
        {money && <Link className="btn p" href="/app/new-member">+ Add member</Link>}
      </PageHead>
      <div className="bar">
        <input className="in w" aria-label="Search members" placeholder="Search name, phone or member ID" value={text} onChange={(e) => setText(e.target.value)} />
        <select className="in" style={{ width: 160 }} aria-label="Status" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">All statuses</option><option value="active">Active</option><option value="expired">Expired</option><option value="new">No plan yet</option><option value="inactive">Inactive</option>
        </select>
        {role !== 'trainer' && (
          <select className="in" style={{ width: 180 }} aria-label="Trainer" value={trainer} onChange={(e) => setTrainer(e.target.value)}>
            <option value="">All trainers</option>{trainers.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </div>
      <Loading error={error} loading={loading}>
        <Table empty={q || state || trainer ? 'No member matches these filters.' : role === 'trainer' ? 'No members are assigned to you yet.' : 'No members yet. Add the first one.'}
          head={role === 'trainer' ? ['ID', 'Name', 'Goal', 'Expires', 'Last visit', 'Plans'] : ['ID', 'Name', 'Phone', 'Package', 'Expires', 'Trainer', 'Status']}>
          {data?.map((m) => (
            <Row key={m.id} onOpen={() => router.push(`/app/members/${m.id}`)}>
              <td><b>{m.memberCode}</b></td><td>{m.name}</td>
              {role === 'trainer' ? (
                <><td>{m.goal ?? '—'}</td><td>{dmy(m.expiryDate)}</td><td>{dmy(m.lastVisit)}</td><td>Workout {m.hasWorkout ? '✓' : '—'} · Diet {m.hasDiet ? '✓' : '—'}</td></>
              ) : (
                <><td>{m.phone}</td><td>{m.packageName ?? '—'}</td><td>{dmy(m.expiryDate)}</td><td>{m.trainerName ?? '—'}</td><td><StateTag state={m.state} /></td></>
              )}
            </Row>
          ))}
        </Table>
      </Loading>
    </div>
  );
}
