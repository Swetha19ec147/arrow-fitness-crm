'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { BarChart } from '@/components/parts';
import { Field, Loading, MemberPicker, Modal, PageHead, Row, Table, useAction, useApi } from '@/components/ui';
import { dmy, hm, minutes, todayISO } from '@/lib/format';
import { useSession } from '@/lib/session';

interface Att { rows: { id: string; memberCode: string; name: string; attendedOn: string; entryAt: string; exitAt: string | null; source: string; minutes: number | null }[]; perHour: { hour: number; visits: number }[] }
interface Device { id: string; name: string; adapter: string; active: boolean; lastSeenAt: string | null }

export default function Attendance() {
  const { me } = useSession();
  const role = me!.user.role;
  const [range, setRange] = useState<'day' | 'week' | 'month'>('day');
  const from = range === 'day' ? todayISO() : range === 'week' ? todayISO(-6) : todayISO(-29);
  const { data, error, loading } = useApi<Att>(`/attendance?from=${from}&to=${todayISO()}`);
  const [devices, setDevices] = useState(false);
  const hours = Array.from({ length: 18 }, (_, i) => i + 5).map((h) => ({ label: String(h), value: data?.perHour.find((x) => x.hour === h)?.visits ?? 0 }));
  const exportCsv = () => {
    const rows = [['Member ID', 'Name', 'Date', 'Entry', 'Exit', 'Minutes', 'Source'], ...(data?.rows ?? []).map((r) => [r.memberCode, r.name, r.attendedOn.slice(0, 10), hm(r.entryAt), hm(r.exitAt), r.minutes ?? '', r.source])];
    const url = URL.createObjectURL(new Blob(['﻿' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `attendance-${from}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="pane">
      <PageHead title="Attendance">
        <div className="seg" role="group" aria-label="Period">
          {(['day', 'week', 'month'] as const).map((r) => <button key={r} aria-pressed={range === r} onClick={() => setRange(r)}>{r === 'day' ? 'Today' : r === 'week' ? '7 days' : '30 days'}</button>)}
        </div>
        {role === 'owner' && <><button className="btn" onClick={() => setDevices(true)}>Biometric devices</button><button className="btn" onClick={exportCsv} disabled={!data?.rows.length}>Export</button></>}
      </PageHead>
      {role === 'trainer' && <div className="note ok">You see visits by your own members only.</div>}
      <Loading error={error} loading={loading}>
        <Table empty="No visits in this period." head={['ID', 'Member', 'Date', 'Entry', 'Exit', 'Time in gym', 'Source']}>
          {data?.rows.map((r) => <Row key={r.id}><td><b>{r.memberCode}</b></td><td>{r.name}</td><td>{dmy(r.attendedOn)}</td><td>{hm(r.entryAt)}</td><td>{hm(r.exitAt)}</td><td>{minutes(r.minutes)}</td><td>{r.source}</td></Row>)}
        </Table>
        <BarChart title="Visits per hour of the day" data={hours} />
      </Loading>
      {devices && <DevicesModal onClose={() => setDevices(false)} />}
    </div>
  );
}

function DevicesModal({ onClose }: { onClose: () => void }) {
  const { data, error, loading, reload } = useApi<Device[]>('/devices');
  const [name, setName] = useState('');
  const [adapter, setAdapter] = useState('mock');
  const [secret, setSecret] = useState<{ id: string; secret: string } | null>(null);
  const [ref, setRef] = useState<{ id: string; name: string } | null>(null);
  const [refVal, setRefVal] = useState('');
  const [result, setResult] = useState('');
  const { run, busy } = useAction();
  return (
    <Modal title="Biometric devices" onClose={onClose} wide>
      <div className="note ok">No device has been chosen yet. The <b>test device</b> sends made-up punches so you can see attendance working. A real device (ZKTeco, eSSL…) needs one small adapter written for its model.</div>
      <Loading error={error} loading={loading}>
        <Table empty="No devices yet." head={['Name', 'Type', 'Last seen', '']}>
          {data?.map((d) => (
            <Row key={d.id}><td>{d.name}</td><td>{d.adapter === 'mock' ? 'Test device' : 'Generic HTTP'}</td><td>{d.lastSeenAt ? `${dmy(d.lastSeenAt)} ${hm(d.lastSeenAt)}` : 'never'}</td>
              <td className="act">{d.adapter === 'mock' && <button className="btn sm" disabled={busy} onClick={async () => {
                const r = await run(() => api<{ entries: number; exits: number; duplicates: number; unmatched: string[] }>(`/devices/${d.id}/mock-punches`, { body: { count: 5 } }));
                if (r) setResult(`Test punches: ${r.entries} in, ${r.exits} out, ${r.duplicates} repeated, ${r.unmatched.length} unknown.`);
              }}>Send test punches</button>}</td></Row>
          ))}
        </Table>
      </Loading>
      {result && <div className="banner ok">{result}</div>}
      {secret && <div className="banner warn">Device secret (shown once, copy it now): <b style={{ wordBreak: 'break-all' }}>{secret.secret}</b><br />The device sends punches to <code>/api/v1/device/{secret.id}/punches</code> with the header <code>x-device-secret</code>.</div>}
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api<{ id: string; secret: string }>('/devices', { body: { name: name.trim(), adapter } }), 'Device added'); if (r) { setSecret(r); setName(''); reload(); } }}>
        <Field label="New device name"><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Type"><select value={adapter} onChange={(e) => setAdapter(e.target.value)}><option value="mock">Test device</option><option value="generic_http">Generic HTTP device</option></select></Field>
        <div className="bar full"><span className="sp" /><button className="btn p" disabled={busy || !name.trim()}>Add device</button></div>
      </form>
      <h3>Link a member to a device number</h3>
      {ref ? (
        <div className="bar">
          <b>{ref.name}</b>
          <input className="in" style={{ width: 200 }} aria-label="Device number" placeholder="Number on the device" value={refVal} onChange={(e) => setRefVal(e.target.value)} />
          <button className="btn p" disabled={busy || !refVal.trim()} onClick={async () => { const ok = await run(() => api(`/members/${ref.id}/biometric`, { method: 'PATCH', body: { ref: refVal.trim() } }), 'Saved'); if (ok !== undefined) { setRef(null); setRefVal(''); } }}>Save</button>
          <button className="btn" onClick={() => setRef(null)}>Cancel</button>
        </div>
      ) : <MemberPicker onPick={(m) => setRef({ id: m.id, name: `${m.name} · ${m.memberCode}` })} placeholder="Find the member" />}
    </Modal>
  );
}
