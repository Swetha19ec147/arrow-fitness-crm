'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Loading, PageHead, Row, Table, useAction, useApi, useToast } from '@/components/ui';
import { dmy, hm } from '@/lib/format';

interface Settings { whatsappConnected: boolean }
interface Due { membershipId: string; contactId: string; name: string; phone: string | null; memberCode: string; packageName: string; expiryDate: string; daysLeft: number; lastReminder: string | null }
interface Log { id: string; kind: string; status: string; providerMessageId: string | null; error: string | null; createdAt: string; sentAt: string | null; memberName: string; memberCode: string; expiryDate: string }

type Tab = 'soon' | 'expired' | 'month';

const endsText = (d: number) => (d < 0 ? `${-d} day${d === -1 ? '' : 's'} ago` : d === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`);

/** Reminders are sent by hand: one press on a member, one message. Nothing runs on a timer. */
export default function Reminders() {
  const settings = useApi<Settings>('/settings');
  const due = useApi<Due[]>('/reminders/due?days=30');
  const logs = useApi<Log[]>('/reminders');
  const [tab, setTab] = useState<Tab>('soon');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ready, setReady] = useState<{ name: string; link: string } | null>(null);
  const { run } = useAction();
  const toast = useToast();
  const connected = settings.data?.whatsappConnected ?? false;

  const all = due.data ?? [];
  const shown = all.filter((d) => (tab === 'expired' ? d.daysLeft < 0 : tab === 'soon' ? d.daysLeft >= 0 && d.daysLeft <= 7 : d.daysLeft > 7));
  const count = (t: Tab) => all.filter((d) => (t === 'expired' ? d.daysLeft < 0 : t === 'soon' ? d.daysLeft >= 0 && d.daysLeft <= 7 : d.daysLeft > 7)).length;

  async function send(d: Due) {
    setBusyId(d.membershipId);
    // WhatsApp must be opened from the click itself or the browser blocks it, so the tab is opened first when needed.
    const win = connected ? null : window.open('about:blank', '_blank');
    const r = await run(() => api<{ connected: boolean; link?: string }>('/reminders/send', { body: { membershipId: d.membershipId } }));
    if (r?.link && win) { win.location.href = r.link; toast(`WhatsApp opened for ${d.name}. Press send there.`); }
    else if (r?.link) setReady({ name: d.name, link: r.link }); // the browser blocked the new tab: one more press opens it
    else if (r) toast(`Reminder sent to ${d.name}`);
    else win?.close();
    setBusyId(null);
    if (r) { due.reload(); logs.reload(); }
  }

  return (
    <div className="pane">
      <PageHead title="WhatsApp reminders" />
      {ready && (
        <div className="card bar" data-testid="whatsapp-ready">
          <span>The message for <b>{ready.name}</b> is ready.</span>
          <span className="sp" />
          <a className="btn p" href={ready.link} target="_blank" rel="noopener noreferrer" onClick={() => setReady(null)}>Open WhatsApp</a>
          <button className="btn" onClick={() => setReady(null)}>Close</button>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Who to remind">
        <button role="tab" aria-selected={tab === 'soon'} onClick={() => setTab('soon')}>Ending in 7 days ({count('soon')})</button>
        <button role="tab" aria-selected={tab === 'expired'} onClick={() => setTab('expired')}>Expired ({count('expired')})</button>
        <button role="tab" aria-selected={tab === 'month'} onClick={() => setTab('month')}>Next 30 days ({count('month')})</button>
      </div>

      <Loading error={due.error} loading={due.loading}>
        <Table
          empty={tab === 'expired' ? 'Nobody has expired in the last 30 days.' : 'Nobody here right now.'}
          head={['Member', 'Phone', 'Plan', 'Ends', 'Last reminder', '']}
        >
          {shown.map((d) => (
            <Row key={d.membershipId}>
              <td><b>{d.name}</b> <small>{d.memberCode}</small></td>
              <td>{d.phone ?? <span className="tag warn">No phone</span>}</td>
              <td>{d.packageName}</td>
              <td>{dmy(d.expiryDate)} <small>{endsText(d.daysLeft)}</small></td>
              <td>{d.lastReminder ? `${dmy(d.lastReminder)} ${hm(d.lastReminder)}` : <span className="tag inactive">Never</span>}</td>
              <td className="act"><button className="btn p sm" disabled={busyId !== null || !d.phone} onClick={() => send(d)}>{busyId === d.membershipId ? 'Sending…' : connected ? 'Send' : 'Open WhatsApp'}</button></td>
            </Row>
          ))}
        </Table>
      </Loading>

      <div className="card pane">
        <small>Recent reminders</small>
        <Loading error={logs.error} loading={logs.loading}>
          <Table empty="No reminder has been sent yet." head={['Member', 'When', 'Result']}>
            {logs.data?.slice(0, 15).map((l) => (
              <Row key={l.id}>
                <td>{l.memberName} · {l.memberCode}</td>
                <td>{dmy(l.sentAt ?? l.createdAt)} {hm(l.sentAt ?? l.createdAt)}</td>
                <td><span className={`tag ${l.status}`}>{l.status === 'failed' ? 'Failed' : l.providerMessageId === 'opened-in-whatsapp' ? 'Opened in WhatsApp' : 'Sent'}</span>{l.error && <div className="hint ghost">{l.error}</div>}</td>
              </Row>
            ))}
          </Table>
        </Loading>
      </div>
    </div>
  );
}
