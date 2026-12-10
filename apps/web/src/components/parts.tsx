'use client';

import { useState } from 'react';
import { api, setToken } from '@/lib/api';
import { dmy, methodLabel, METHODS, rupees, toPaise } from '@/lib/format';
import { Field, Loading, Modal, Money, useAction, useApi, type MemberHit } from './ui';

/* ---------- charts drawn from API numbers ---------- */
export function BarChart({ title, data, money }: { title: string; data: { label: string; value: number }[]; money?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="chart">
      <small className="lab">{title}</small>
      {data.every((d) => d.value === 0) && <div className="hint ghost">Nothing recorded yet.</div>}
      <div className="bars" role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${money ? rupees(d.value) : d.value}`).join(', ')}`}>
        {data.map((d) => (
          <div key={d.label} title={`${d.label}: ${money ? rupees(d.value) : d.value}`}>
            <i style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }} />
            <em>{d.label}</em>
          </div>
        ))}
      </div>
    </div>
  );
}

const SHADES = ['#ffd60a', '#f3eee3', '#b3ab97', '#8a6f00', '#4d4940', '#e5484d'];
export function Split({ title, data }: { title: string; data: { label: string; value: number }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  let acc = 0;
  const stops = data.map((d, i) => { const from = (acc / total) * 100; acc += d.value; return `${SHADES[i % SHADES.length]} ${from}% ${(acc / total) * 100}%`; });
  return (
    <div className="chart">
      <small className="lab">{title}</small>
      {total === 0 ? <div className="hint ghost">No active memberships yet.</div> : (
        <div className="bar" style={{ gap: 18 }}>
          <div className="donut" style={{ background: `conic-gradient(${stops.join(',')})` }} role="img" aria-label={data.map((d) => `${d.label}: ${d.value}`).join(', ')} />
          <div className="legend">{data.map((d, i) => <div key={d.label}><i style={{ background: SHADES[i % SHADES.length] }} />{d.label}: <b>{d.value}</b></div>)}</div>
        </div>
      )}
    </div>
  );
}

/* ---------- receipt ---------- */
interface ReceiptData {
  id: string; receiptNo: string; amountPaise: number; method: string; reference: string | null; receivedOn: string; voidedAt: string | null;
  memberName: string | null; memberCode: string | null; receivedBy: string | null; gym: { name: string; phone: string | null; city: string | null };
  lines: { item: string; amountPaise: number }[]; totalPaise: number; paidSoFarPaise: number; pendingPaise: number;
}

export function ReceiptModal({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const { data, error, loading } = useApi<ReceiptData>(`/payments/${paymentId}/receipt`);
  return (
    <Modal title="Receipt" onClose={onClose}>
      <Loading error={error} loading={loading}>
        {data && (
          <>
            <div className="receipt">
              <h2>{data.gym.name}</h2>
              <div>{[data.gym.city, data.gym.phone].filter(Boolean).join(' · ')}</div>
              <div><b>Receipt {data.receiptNo}</b> · {dmy(data.receivedOn)}</div>
              {data.voidedAt && <div style={{ color: '#b00020', fontWeight: 700 }}>CANCELLED</div>}
              <div>{data.memberName ?? 'Walk-in'}{data.memberCode ? ` · ${data.memberCode}` : ''}</div>
              <table>
                <tbody>
                  {data.lines.map((l, i) => <tr key={i}><td>{l.item}</td><td className="num">{rupees(l.amountPaise)}</td></tr>)}
                  <tr><td>Paid earlier</td><td className="num">{rupees(data.paidSoFarPaise - data.amountPaise)}</td></tr>
                  <tr><td><b>Paid now ({methodLabel(data.method)}{data.reference ? ` · ${data.reference}` : ''})</b></td><td className="num big">{rupees(data.amountPaise)}</td></tr>
                  <tr><td>Pending</td><td className="num">{rupees(data.pendingPaise)}</td></tr>
                </tbody>
              </table>
              <div>Received by {data.receivedBy ?? '—'}. Thank you!</div>
            </div>
            <div className="bar"><span className="sp" /><button className="btn" onClick={onClose}>Close</button><button className="btn p" onClick={() => window.print()}>Print receipt</button></div>
          </>
        )}
      </Loading>
    </Modal>
  );
}

/* ---------- take payment ---------- */
interface MembershipRow { id: string; packageName: string; startDate: string; expiryDate: string; finalAmountPaise: number; paidPaise: number; pendingPaise: number; status: string }

export function PaymentModal({ member, onClose, onDone }: { member: Pick<MemberHit, 'id' | 'name' | 'memberCode'>; onClose: () => void; onDone?: () => void }) {
  const { data, error, loading } = useApi<{ memberships: MembershipRow[] }>(`/members/${member.id}`);
  const open = (data?.memberships ?? []).filter((m) => m.status === 'active' && m.pendingPaise > 0);
  const [pick, setPick] = useState('');
  const sel = open.find((m) => m.id === pick) ?? open[0];
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [ref, setRef] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  const { run, busy } = useAction();
  const paise = toPaise(amount || (sel ? String(sel.pendingPaise / 100) : ''));

  if (receipt) return <ReceiptModal paymentId={receipt} onClose={() => { onDone?.(); onClose(); }} />;
  return (
    <Modal title={`Take payment · ${member.name}`} onClose={onClose}>
      <div className="note ok">Member {member.memberCode}</div>
      <Loading error={error} loading={loading}>
        {open.length === 0 ? <div className="banner ok">Nothing is pending for this member.</div> : (
          <form className="form" onSubmit={async (e) => {
            e.preventDefault();
            if (!sel || !paise) return;
            const r = await run(() => api<{ id: string }>('/payments', { body: { membershipId: sel.id, amountPaise: paise, method, reference: ref || undefined } }));
            if (r) setReceipt(r.id);
          }}>
            <Field label="For" className="full">
              <select value={sel?.id ?? ''} onChange={(e) => { setPick(e.target.value); setAmount(''); }}>
                {open.map((m) => <option key={m.id} value={m.id}>{m.packageName} · ends {dmy(m.expiryDate)} · pending {rupees(m.pendingPaise)}</option>)}
              </select>
            </Field>
            <Money label="Amount (₹)" value={amount} onChange={setAmount} hint={sel ? `Pending ${rupees(sel.pendingPaise)}. Leave empty to pay it all.` : undefined} />
            <Field label="Method"><select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            {method !== 'cash' && <Field label="Reference (optional)" className="full"><input value={ref} maxLength={100} onChange={(e) => setRef(e.target.value)} placeholder="UPI or card reference" /></Field>}
            {sel && paise !== null && paise > sel.pendingPaise && <div className="note full">That is more than the pending {rupees(sel.pendingPaise)}.</div>}
            <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !paise || (sel ? paise > sel.pendingPaise : true)}>Save and show receipt</button></div>
          </form>
        )}
      </Loading>
    </Modal>
  );
}

export interface Pkg { id: string; name: string; pricePaise: number; months?: number | null; days?: number | null }

export function PackagePicker({ pkgs, value, onChange }: { pkgs: Pkg[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="pillrow" role="group" aria-label="Package">
      {pkgs.map((p) => <button key={p.id} type="button" className="pkg" aria-pressed={value === p.id} onClick={() => onChange(p.id)}><b>{p.name}</b><span>{rupees(p.pricePaise)}</span></button>)}
    </div>
  );
}

/* ---------- change my own password (every role) ---------- */
export function PasswordForm() {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const { run, busy } = useAction();
  return (
    <form className="form" onSubmit={async (e) => {
      e.preventDefault();
      const r = await run(() => api<{ token: string }>('/auth/change-password', { body: { current: cur, next } }), 'Password changed. Other devices are signed out.');
      if (r) { setToken(r.token); setCur(''); setNext(''); }
    }}>
      <Field label="Current password"><input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
      <Field label="New password" hint="At least 10 characters, with letters and a number."><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
      <div style={{ alignSelf: 'end' }}><button className="btn p" disabled={busy || !cur || next.length < 10}>Change password</button></div>
    </form>
  );
}
