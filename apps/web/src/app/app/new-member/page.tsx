'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { PackagePicker, ReceiptModal, type Pkg } from '@/components/parts';
import { DateInput, Field, Money, PageHead, useAction, useApi } from '@/components/ui';
import { METHODS, rupees, toPaise, todayISO } from '@/lib/format';
import { useSession } from '@/lib/session';

const STEPS = ['1 Details', '2 Package', '3 Payment', '4 Trainer'];

export default function NewMember() {
  const { me } = useSession();
  const role = me!.user.role;
  const { data: pkgs } = useApi<Pkg[]>('/packages');
  const { data: trainers } = useApi<{ id: string; name: string; members: number; active: boolean }[]>('/trainers');
  const [step, setStep] = useState(0);
  const qp = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const [d, setD] = useState({ name: qp?.get('name') ?? '', gender: '', dateOfBirth: '', phone: qp?.get('phone') ?? '', whatsapp: '', email: '', address: '', emergencyName: '', emergencyPhone: '', medicalNotes: '' });
  const [pkg, setPkg] = useState('');
  const [start, setStart] = useState('');
  const [disc, setDisc] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState('cash');
  const [ref, setRef] = useState('');
  const [trainer, setTrainer] = useState('');
  const [done, setDone] = useState<{ id: string; code: string; receiptId: string | null; expiry: string | null } | null>(null);
  const [receipt, setReceipt] = useState(false);
  const { run, busy } = useAction();
  const canAssign = role === 'owner' || Boolean(me!.business.settings.receptionCanAssign);

  const p = pkgs?.find((x) => x.id === pkg);
  const discP = toPaise(disc || '0') ?? 0;
  const final = p ? p.pricePaise - discP : 0;
  const paidP = toPaise(paid || '0') ?? 0;
  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD({ ...d, [k]: e.target.value });
  const detailsOk = d.name.trim() && d.phone.trim().length >= 5;
  const stepOk = [Boolean(detailsOk), Boolean(pkg) && discP <= (p?.pricePaise ?? 0), paidP <= final, true][step];

  const submit = async () => {
    const clean = Object.fromEntries(Object.entries(d).filter(([, v]) => v.trim() !== ''));
    const r = await run(() => api<{ id: string; code: string; receiptNo: string | null; membership: { expiryDate: string } | null }>('/members', {
      body: { member: clean, membership: { packageId: pkg, startDate: start || undefined, discountPaise: discP }, payment: paidP > 0 ? { amountPaise: paidP, method, reference: ref || undefined } : undefined, trainerUserId: trainer || undefined },
    }));
    if (!r) return;
    let receiptId: string | null = null;
    if (r.receiptNo) receiptId = (await api<{ id: string; receiptNo: string }[]>('/payments?limit=5')).find((x) => x.receiptNo === r.receiptNo)?.id ?? null;
    setDone({ id: r.id, code: r.code, receiptId, expiry: r.membership?.expiryDate ?? null });
  };

  if (done) {
    return (
      <div className="pane">
        <PageHead title="Member added" />
        <div className="banner ok">{d.name} is now member <b>{done.code}</b>{done.expiry ? ` until ${done.expiry.slice(8, 10)}-${done.expiry.slice(5, 7)}-${done.expiry.slice(0, 4)}` : ''}.</div>
        <div className="bar">
          <Link className="btn p" href={`/app/members/${done.id}`}>Open profile</Link>
          {done.receiptId && <button className="btn" onClick={() => setReceipt(true)}>Show receipt</button>}
          <button className="btn" onClick={() => { setDone(null); setStep(0); setD({ name: '', gender: '', dateOfBirth: '', phone: '', whatsapp: '', email: '', address: '', emergencyName: '', emergencyPhone: '', medicalNotes: '' }); setPkg(''); setPaid(''); setDisc(''); setStart(''); setTrainer(''); }}>Add another member</button>
        </div>
        {receipt && done.receiptId && <ReceiptModal paymentId={done.receiptId} onClose={() => setReceipt(false)} />}
      </div>
    );
  }

  return (
    <div className="pane">
      <PageHead title="New member" />
      <div className="steps" aria-label="Steps">{STEPS.map((s, i) => <span key={s} className={i === step ? 'on' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>{s}</span>)}</div>

      {step === 0 && (
        <div className="form">
          <Field label="Full name *"><input value={d.name} onChange={set('name')} maxLength={120} autoFocus /></Field>
          <Field label="Phone *"><input inputMode="tel" value={d.phone} onChange={set('phone')} /></Field>
          <Field label="Gender"><select value={d.gender} onChange={set('gender')}><option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></Field>
          <Field label="Date of birth"><DateInput max={todayISO()} value={d.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
          <Field label="WhatsApp (if different)"><input inputMode="tel" value={d.whatsapp} onChange={set('whatsapp')} /></Field>
          <Field label="Email"><input type="email" value={d.email} onChange={set('email')} /></Field>
          <Field label="Address" className="full"><input value={d.address} onChange={set('address')} maxLength={500} /></Field>
          <Field label="Emergency contact"><input value={d.emergencyName} onChange={set('emergencyName')} /></Field>
          <Field label="Emergency phone"><input inputMode="tel" value={d.emergencyPhone} onChange={set('emergencyPhone')} /></Field>
          <Field label="Medical notes" className="full"><textarea value={d.medicalNotes} onChange={set('medicalNotes')} maxLength={2000} /></Field>
          <div className="note ok full">The member ID (GYM0001, GYM0002…) is made by the system.</div>
        </div>
      )}
      {step === 1 && (
        <div className="pane">
          <PackagePicker pkgs={pkgs ?? []} value={pkg} onChange={setPkg} />
          <div className="form">
            <Field label="Start date" hint="Empty means today."><DateInput value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Money label="Discount (₹)" value={disc} onChange={setDisc} />
            <div><small className="lab">Final amount</small><b style={{ fontSize: 28 }}>{rupees(final)}</b></div>
          </div>
          {p && discP > p.pricePaise && <div className="note">The discount cannot be more than the package price.</div>}
        </div>
      )}
      {step === 2 && (
        <div className="form">
          <div className="full"><small className="lab">To pay</small><b style={{ fontSize: 28 }}>{rupees(final)}</b></div>
          <Money label="Paid now (₹)" value={paid} onChange={setPaid} hint="Leave empty if nothing is paid yet. A part payment is fine." />
          <Field label="Method"><select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {method !== 'cash' && <Field label="Reference (optional)"><input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={100} /></Field>}
          <div><small className="lab">Pending after this</small><b style={{ fontSize: 22 }}>{rupees(Math.max(0, final - paidP))}</b></div>
          {paidP > final && <div className="note full">The payment is more than the final amount.</div>}
        </div>
      )}
      {step === 3 && (
        <div className="form">
          <Field label="Trainer (optional)" hint={canAssign ? undefined : 'Only the owner can assign a trainer. You can leave this empty.'}>
            <select value={trainer} disabled={!canAssign} onChange={(e) => setTrainer(e.target.value)}><option value="">No trainer for now</option>{trainers?.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.members} members)</option>)}</select>
          </Field>
          <div className="card full"><small>Summary</small>{d.name} · {d.phone}<br />{p?.name} · final {rupees(final)} · paying {rupees(paidP)}</div>
        </div>
      )}

      <div className="bar">
        {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
        <span className="sp" />
        {step < 3 ? <button className="btn p" disabled={!stepOk} onClick={() => setStep(step + 1)}>Next</button> : <button className="btn p" disabled={busy || !stepOk} onClick={submit}>Save member</button>}
      </div>
    </div>
  );
}
