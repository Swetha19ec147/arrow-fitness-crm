'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { PackagePicker, PaymentModal, ReceiptModal, type Pkg } from '@/components/parts';
import { DietPanel, GoalsPanel, ProgressPanel, WorkoutPanel } from '@/components/plans';
import { Confirm, DateInput, Field, Loading, Modal, Money, PageHead, StateTag, Table, Tabs, useAction, useApi, Row } from '@/components/ui';
import { dmy, hm, METHODS, methodLabel, minutes, rupees, toPaise } from '@/lib/format';
import { useSession } from '@/lib/session';

interface Profile {
  id: string; memberCode: string; name: string; phone?: string; email?: string; state: string; profileStatus: string; registeredOn: string; trainerName: string | null; expiryDate: string | null; pendingPaise?: number; goal: string | null;
  personal: { gender: string | null; dateOfBirth: string | null; whatsapp: string | null; address: string | null; emergencyName: string | null; emergencyPhone: string | null; medicalNotes: string | null; biometricRef: string | null };
  trainerHistory: { id: string; trainer: string; assignedOn: string; endedOn: string | null; note: string | null }[];
  attendance: { id: string; attendedOn: string; entryAt: string; exitAt: string | null; source: string }[];
  memberships?: { id: string; packageName: string; startDate: string; expiryDate: string; packageAmountPaise: number; discountPaise: number; finalAmountPaise: number; status: string; paidPaise: number; pendingPaise: number }[];
  payments?: { id: string; receiptNo: string; amountPaise: number; method: string; reference: string | null; receivedOn: string; voidedAt: string | null; packageName: string | null; receivedBy: string | null }[];
}
interface Trainer { id: string; name: string; members: number; active: boolean }

export default function MemberPage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useSession();
  const role = me!.user.role;
  const { data: m, error, loading, reload } = useApi<Profile>(`/members/${id}`);
  const tabs = (role === 'trainer' ? ['Personal', 'Attendance', 'Trainer', 'Workouts', 'Diet', 'Progress', 'Goals'] : ['Personal', 'Membership', 'Payments', 'Attendance', 'Trainer', 'Workouts', 'Diet', 'Progress', 'Goals']) as readonly string[];
  const [tab, setTab] = useState<string>('Personal');
  const [dlg, setDlg] = useState<'pay' | 'renew' | 'edit' | 'status' | 'assign' | null>(null);
  const canPlan = role === 'trainer' || role === 'owner';

  return (
    <div className="pane">
      <Loading error={error} loading={loading}>
        {m && (
          <>
            <PageHead title={m.name}>
              {role !== 'trainer' && <button className="btn" onClick={() => setDlg('renew')}>Renew / new package</button>}
              {role !== 'trainer' && <button className="btn p" onClick={() => setDlg('pay')}>Take payment</button>}
            </PageHead>
            <div className="bar">
              <b>{m.memberCode}</b><StateTag state={m.state} />
              <span>Trainer: <b>{m.trainerName ?? 'not assigned'}</b></span>
              <span>Expires: <b>{dmy(m.expiryDate)}</b></span>
              {m.pendingPaise ? <span className="tag warn">Pending {rupees(m.pendingPaise)}</span> : null}
              {m.goal && <span className="tag">Goal: {m.goal}</span>}
            </div>
            {m.state === 'expired' && <div className="banner">Membership expired on {dmy(m.expiryDate)}.</div>}
            <Tabs items={tabs} value={tab} onChange={setTab} />

            {tab === 'Personal' && (
              <div className="card">
                <div className="form">
                  {([['Phone', m.phone], ['Email', m.email], ['WhatsApp', m.personal.whatsapp], ['Gender', m.personal.gender], ['Date of birth', m.personal.dateOfBirth ? dmy(m.personal.dateOfBirth) : null], ['Joined', dmy(m.registeredOn)], ['Address', m.personal.address], ['Emergency contact', [m.personal.emergencyName, m.personal.emergencyPhone].filter(Boolean).join(' · ') || null], ['Medical notes', m.personal.medicalNotes], ['Biometric device no.', m.personal.biometricRef]] as [string, string | null | undefined][])
                    .filter(([l]) => role !== 'trainer' || !['Phone', 'Email', 'WhatsApp'].includes(l))
                    .map(([l, v]) => <div key={l}><small className="lab">{l}</small>{v || <span className="ghost">—</span>}</div>)}
                </div>
                {role !== 'trainer' && <div className="bar" style={{ marginTop: 14 }}><button className="btn" onClick={() => setDlg('edit')}>Edit details</button>
                  {role === 'owner' && <button className={`btn ${m.profileStatus === 'active' ? 'danger' : ''}`} onClick={() => setDlg('status')}>{m.profileStatus === 'active' ? 'Deactivate' : 'Activate'}</button>}</div>}
              </div>
            )}
            {tab === 'Personal' && role !== 'trainer' && <MemberLogin m={m} />}

            {tab === 'Membership' && m.memberships && (
              <>
                <Table empty="No membership yet." head={['Package', 'Start', 'Expiry', { l: 'Amount', num: true }, { l: 'Discount', num: true }, { l: 'Final', num: true }, { l: 'Paid', num: true }, { l: 'Pending', num: true }, 'Status']}>
                  {m.memberships.map((x) => (
                    <Row key={x.id}><td>{x.packageName}</td><td>{dmy(x.startDate)}</td><td>{dmy(x.expiryDate)}</td><td className="num">{rupees(x.packageAmountPaise)}</td><td className="num">{rupees(x.discountPaise)}</td><td className="num">{rupees(x.finalAmountPaise)}</td><td className="num">{rupees(x.paidPaise)}</td><td className="num"><b>{rupees(x.pendingPaise)}</b></td><td><span className={`tag ${x.status === 'active' ? 'active' : 'inactive'}`}>{x.status}</span></td></Row>
                  ))}
                </Table>
                <div className="note ok">Old memberships stay in the list. A renewal adds a new row.</div>
              </>
            )}

            {tab === 'Payments' && m.payments && <PaymentsTab m={m} role={role} reload={reload} />}

            {tab === 'Attendance' && (
              <Table empty="No visits yet." head={['Date', 'Entry', 'Exit', 'Time in gym', 'Source']}>
                {m.attendance.map((a) => <Row key={a.id}><td>{dmy(a.attendedOn)}</td><td>{hm(a.entryAt)}</td><td>{hm(a.exitAt)}</td><td>{a.exitAt ? minutes(Math.round((new Date(a.exitAt).getTime() - new Date(a.entryAt).getTime()) / 60000)) : 'inside'}</td><td>{a.source}</td></Row>)}
              </Table>
            )}

            {tab === 'Trainer' && (
              <>
                {role !== 'trainer' && <div className="bar"><button className="btn p" onClick={() => setDlg('assign')}>{m.trainerName ? 'Change trainer' : 'Assign trainer'}</button></div>}
                <Table empty="No trainer has been assigned." head={['Trainer', 'From', 'To', 'Note']}>
                  {m.trainerHistory.map((t) => <Row key={t.id}><td>{t.trainer}</td><td>{dmy(t.assignedOn)}</td><td>{t.endedOn ? dmy(t.endedOn) : <span className="tag active">now</span>}</td><td>{t.note ?? ''}</td></Row>)}
                </Table>
                <div className="note ok">Changing the trainer closes the old row and opens a new one, so the history stays.</div>
              </>
            )}

            {tab === 'Workouts' && <WorkoutPanel memberId={m.id} canEdit={canPlan} />}
            {tab === 'Diet' && <DietPanel memberId={m.id} canEdit={canPlan} />}
            {tab === 'Progress' && <ProgressPanel memberId={m.id} canEdit={canPlan} />}
            {tab === 'Goals' && <GoalsPanel memberId={m.id} canEdit={canPlan} />}

            {dlg === 'pay' && <PaymentModal member={m} onClose={() => setDlg(null)} onDone={reload} />}
            {dlg === 'renew' && <RenewModal m={m} onClose={() => setDlg(null)} onDone={reload} />}
            {dlg === 'edit' && <EditModal m={m} onClose={() => setDlg(null)} onDone={reload} />}
            {dlg === 'assign' && <AssignModal m={m} role={role} canAssign={role === 'owner' || Boolean(me!.business.settings.receptionCanAssign)} onClose={() => setDlg(null)} onDone={reload} />}
            {dlg === 'status' && (
              <Confirm title={m.profileStatus === 'active' ? 'Deactivate member' : 'Activate member'} danger={m.profileStatus === 'active'} action={m.profileStatus === 'active' ? 'Deactivate' : 'Activate'}
                message={m.profileStatus === 'active' ? <>Deactivate <b>{m.name}</b>? They cannot check in, but all their history is kept. You can activate them again.</> : <>Activate <b>{m.name}</b> again?</>}
                onYes={async () => { await api(`/members/${m.id}/status`, { body: { status: m.profileStatus === 'active' ? 'inactive' : 'active' } }); reload(); }} onClose={() => setDlg(null)} />
            )}
          </>
        )}
      </Loading>
    </div>
  );
}

/** A password the front desk can read out: letters and digits, no look-alike characters. */
const makePassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (set: string, n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => set[x % set.length]).join('');
  return `${pick(chars, 8)}${pick('23456789', 3)}`;
};

/** Lets the owner or front desk give a member their own login, so the member can see their plan, payments and visits. */
function MemberLogin({ m }: { m: Profile }) {
  const { data, reload } = useApi<{ login: { email: string; lastLoginAt: string | null } | null }>(`/members/${m.id}/login`);
  const [dlg, setDlg] = useState<'give' | 'reset' | 'remove' | null>(null);
  const [email, setEmail] = useState(m.email ?? '');
  const [pw, setPw] = useState('');
  const { run, busy } = useAction();
  const login = data?.login;
  const close = () => { setDlg(null); setPw(''); };
  if (!data) return null;
  return (
    <div className="card pane">
      <h3>Member login</h3>
      {login ? (
        <>
          <div className="form">
            <div><small className="lab">Login email</small>{login.email}</div>
            <div><small className="lab">Last signed in</small>{login.lastLoginAt ? `${dmy(login.lastLoginAt)} ${hm(login.lastLoginAt)}` : <span className="ghost">never</span>}</div>
          </div>
          <div className="bar"><button className="btn" onClick={() => { setPw(makePassword()); setDlg('reset'); }}>Reset password</button><button className="btn danger" onClick={() => setDlg('remove')}>Remove login</button></div>
        </>
      ) : (
        <>
          <div className="note ok">{m.name} has no login yet. With a login, they can see their own plan, end date, payments, visits and the plans their trainer made. They cannot change anything.</div>
          <div className="bar"><button className="btn p" onClick={() => { setPw(makePassword()); setDlg('give'); }}>Give login</button></div>
        </>
      )}

      {dlg === 'give' && (
        <Modal title={`Give ${m.name} a login`} onClose={close}>
          <Field label="Email (they sign in with this)"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Password" hint="Write it down and tell the member. They can change it after signing in."><input type="text" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <div className="bar"><button className="btn" type="button" onClick={() => setPw(makePassword())}>Make another</button><span className="sp" /><button className="btn" onClick={close}>Cancel</button>
            <button className="btn p" disabled={busy || !email.includes('@') || pw.length < 10} onClick={async () => { const ok = await run(() => api(`/members/${m.id}/login`, { body: { email: email.trim(), password: pw } }), 'Login created'); if (ok !== undefined) { close(); reload(); } }}>Create login</button></div>
        </Modal>
      )}
      {dlg === 'reset' && (
        <Modal title="Reset password" onClose={close}>
          <Field label="New password" hint="The member is signed out everywhere and must use this one."><input type="text" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <div className="bar"><button className="btn" type="button" onClick={() => setPw(makePassword())}>Make another</button><span className="sp" /><button className="btn" onClick={close}>Cancel</button>
            <button className="btn p" disabled={busy || pw.length < 10} onClick={async () => { const ok = await run(() => api(`/members/${m.id}/login/reset`, { body: { password: pw } }), 'Password changed'); if (ok !== undefined) { close(); reload(); } }}>Save password</button></div>
        </Modal>
      )}
      {dlg === 'remove' && (
        <Confirm title="Remove login" danger action="Remove login" message={<>Remove the login of <b>{m.name}</b>? They can no longer sign in. Their membership and history are not touched, and you can give a new login later.</>}
          onYes={async () => { await api(`/members/${m.id}/login`, { method: 'DELETE' }); reload(); }} onClose={close} />
      )}
    </div>
  );
}

function PaymentsTab({ m, role, reload }: { m: Profile; role: string; reload: () => void }) {
  const [receipt, setReceipt] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const { run, busy } = useAction();
  return (
    <>
      <Table empty="No payments yet." head={['Receipt', 'Date', 'For', 'Method', { l: 'Amount', num: true }, '']}>
        {m.payments!.map((p) => (
          <Row key={p.id}><td><b>{p.receiptNo}</b></td><td>{dmy(p.receivedOn)}</td><td>{p.packageName ?? 'Product bill'}</td><td>{methodLabel(p.method)}{p.reference ? ` · ${p.reference}` : ''}</td>
            <td className="num">{p.voidedAt ? <s>{rupees(p.amountPaise)}</s> : rupees(p.amountPaise)}</td>
            <td className="act">{p.voidedAt ? <span className="tag bad">cancelled</span> : <><button className="btn sm" onClick={() => setReceipt(p.id)}>Receipt</button>{role === 'owner' && <> <button className="btn sm danger" onClick={() => setVoiding(p.id)}>Cancel</button></>}</>}</td></Row>
        ))}
      </Table>
      {receipt && <ReceiptModal paymentId={receipt} onClose={() => setReceipt(null)} />}
      {voiding && (
        <Modal title="Cancel payment" onClose={() => setVoiding(null)}>
          <div className="note">The payment stays on record as cancelled. The pending amount goes back up.</div>
          <Field label="Reason"><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="bar"><span className="sp" /><button className="btn" onClick={() => setVoiding(null)}>Keep it</button>
            <button className="btn danger" disabled={busy || reason.trim().length < 3} onClick={async () => { const ok = await run(() => api(`/payments/${voiding}/void`, { body: { reason: reason.trim() } }), 'Payment cancelled'); if (ok !== undefined) { setVoiding(null); setReason(''); reload(); } }}>Cancel payment</button></div>
        </Modal>
      )}
    </>
  );
}

function RenewModal({ m, onClose, onDone }: { m: Profile; onClose: () => void; onDone: () => void }) {
  const { data: pkgs } = useApi<Pkg[]>('/packages');
  const [pkg, setPkg] = useState('');
  const [start, setStart] = useState('');
  const [disc, setDisc] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState('cash');
  const [receipt, setReceipt] = useState<string | null>(null);
  const { run, busy } = useAction();
  const p = pkgs?.find((x) => x.id === pkg);
  const final = p ? p.pricePaise - (toPaise(disc || '0') ?? 0) : 0;
  const paidP = toPaise(paid || '0') ?? 0;
  if (receipt === 'none') { onDone(); onClose(); return null; }
  if (receipt) return <ReceiptModal paymentId={receipt} onClose={() => { onDone(); onClose(); }} />;
  return (
    <Modal title={`New package · ${m.name}`} onClose={onClose} wide>
      <PackagePicker pkgs={pkgs ?? []} value={pkg} onChange={setPkg} />
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() => api<{ id: string; receiptNo: string | null }>(`/members/${m.id}/memberships`, { body: { membership: { packageId: pkg, startDate: start || undefined, discountPaise: toPaise(disc || '0') ?? 0 }, payment: paidP > 0 ? { amountPaise: paidP, method } : undefined } }), 'Package added');
        if (!r) return;
        if (paidP > 0) {
          const list = await api<{ id: string; receiptNo: string }[]>('/payments?limit=5');
          const mine = list.find((x) => x.receiptNo === r.receiptNo);
          setReceipt(mine?.id ?? 'none');
        } else setReceipt('none');
      }}>
        <Field label="Start date" hint="Leave empty to start after the current one ends."><DateInput value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Money label="Discount (₹)" value={disc} onChange={setDisc} />
        <div><small className="lab">Final amount</small><b style={{ fontSize: 24 }}>{rupees(final)}</b></div>
        <Money label="Paid now (₹)" value={paid} onChange={setPaid} hint="Optional. A part payment is fine." />
        <Field label="Method"><select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {paidP > final && <div className="note full">The payment is more than the final amount.</div>}
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !pkg || paidP > final}>Save package</button></div>
      </form>
    </Modal>
  );
}

function EditModal({ m, onClose, onDone }: { m: Profile; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: m.name, phone: m.phone ?? '', email: m.email ?? '', whatsapp: m.personal.whatsapp ?? '', address: m.personal.address ?? '', emergencyName: m.personal.emergencyName ?? '', emergencyPhone: m.personal.emergencyPhone ?? '', medicalNotes: m.personal.medicalNotes ?? '' });
  const { run, busy } = useAction();
  const f = (k: keyof typeof v, label: string, full?: boolean) => <Field label={label} className={full ? 'full' : ''}><input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>;
  return (
    <Modal title="Edit details" onClose={onClose} wide>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const ok = await run(() => api(`/members/${m.id}`, { method: 'PATCH', body: Object.fromEntries(Object.entries(v).filter(([, x]) => x.trim() !== '')) }), 'Saved'); if (ok !== undefined) { onDone(); onClose(); } }}>
        {f('name', 'Full name')}{f('phone', 'Phone')}{f('email', 'Email')}{f('whatsapp', 'WhatsApp')}{f('address', 'Address', true)}{f('emergencyName', 'Emergency contact')}{f('emergencyPhone', 'Emergency phone')}{f('medicalNotes', 'Medical notes', true)}
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !v.name.trim() || !v.phone.trim()}>Save</button></div>
      </form>
    </Modal>
  );
}

function AssignModal({ m, canAssign, onClose, onDone }: { m: Profile; role: string; canAssign: boolean; onClose: () => void; onDone: () => void }) {
  const { data } = useApi<Trainer[]>('/trainers');
  const [t, setT] = useState('');
  const [note, setNote] = useState('');
  const { run, busy } = useAction();
  return (
    <Modal title={`Trainer for ${m.name}`} onClose={onClose}>
      {!canAssign && <div className="banner">Only the owner can assign trainers.</div>}
      <Field label="Trainer"><select value={t} onChange={(e) => setT(e.target.value)}><option value="">Choose a trainer</option>{data?.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.members} members)</option>)}</select></Field>
      <Field label="Note (optional)"><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="bar"><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn p" disabled={busy || !t || !canAssign} onClick={async () => { const ok = await run(() => api(`/members/${m.id}/trainer`, { body: { trainerUserId: t, note: note || undefined } }), 'Trainer assigned'); if (ok !== undefined) { onDone(); onClose(); } }}>Assign</button></div>
    </Modal>
  );
}
