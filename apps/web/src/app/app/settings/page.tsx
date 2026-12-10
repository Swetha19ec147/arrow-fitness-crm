'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { PasswordForm } from '@/components/parts';
import { Field, Loading, PageHead, useAction, useApi } from '@/components/ui';
import { useSession } from '@/lib/session';

interface Settings { name: string; phone: string | null; city: string | null; receptionCanAssign: boolean; ownerPinSet: boolean; whatsappConnected: boolean }

export default function SettingsPage() {
  const { data, error, loading, reload } = useApi<Settings>('/settings');
  const { refresh } = useSession();
  const [v, setV] = useState({ name: '', phone: '', city: '', receptionCanAssign: false, pin: '' });
  const { run, busy } = useAction();
  useEffect(() => { if (data) setV({ name: data.name, phone: data.phone ?? '', city: data.city ?? '', receptionCanAssign: data.receptionCanAssign, pin: '' }); }, [data]);
  return (
    <div className="pane">
      <PageHead title="Settings" />
      <Loading error={error} loading={loading}>
        {data && (
          <form className="pane" onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => api('/settings', { method: 'PATCH', body: { name: v.name.trim(), phone: v.phone, city: v.city, receptionCanAssign: v.receptionCanAssign, ownerPin: v.pin || undefined } }), 'Settings saved');
            if (ok !== undefined) { reload(); void refresh(); }
          }}>
            <div className="card pane">
              <h3>Gym</h3>
              <div className="form">
                <Field label="Gym name"><input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
                <Field label="Phone (printed on receipts)"><input inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
                <Field label="City"><input value={v.city} onChange={(e) => setV({ ...v, city: e.target.value })} /></Field>
              </div>
            </div>
            <div className="card pane">
              <h3>Reception rules</h3>
              <label className="check"><input type="checkbox" checked={v.receptionCanAssign} onChange={(e) => setV({ ...v, receptionCanAssign: e.target.checked })} /> Reception may assign trainers to members</label>
              <Field label={data.ownerPinSet ? 'Change owner PIN' : 'Set owner PIN'} hint="4 to 8 digits. Reception types it to let an expired member in. Leave empty to keep it as it is.">
                <input type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={v.pin} onChange={(e) => setV({ ...v, pin: e.target.value.replace(/\D/g, '') })} />
              </Field>
              <div>{data.ownerPinSet ? <span className="tag ok">PIN is set</span> : <span className="tag warn">No PIN yet: reception cannot override an expired membership</span>}</div>
            </div>
            <div className="card pane">
              <h3>WhatsApp reminders</h3>
              <div className="note ok">Nothing is sent automatically. Staff press Send next to a member on the WhatsApp reminders page.</div>
              <div>{data.whatsappConnected ? <span className="tag ok">WhatsApp Business connected: Send goes straight to the member</span> : <span className="tag warn">WhatsApp Business not connected yet: Send opens WhatsApp with the message ready</span>}</div>
              <div className="note ok">The WhatsApp token lives on the server only and is never shown here.</div>
            </div>
            <div className="bar"><span className="sp" /><button className="btn p" disabled={busy || !v.name.trim()}>Save settings</button></div>
          </form>
        )}
      </Loading>
      <div className="card pane"><h3>Change my password</h3><PasswordForm /></div>
    </div>
  );
}
