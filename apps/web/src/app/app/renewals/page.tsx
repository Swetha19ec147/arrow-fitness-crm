'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Loading, PageHead, useApi, type MemberHit } from '@/components/ui';
import { dmy, rupees } from '@/lib/format';

const KEY = 'arrow.contacted';
const daysLeft = (d?: string | null) => (d ? Math.round((new Date(d.slice(0, 10)).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000) : 0);
type Col = { id: string; title: string; hint: string; tone: 'red' | 'ink' | 'soft' | 'done'; items: MemberHit[] };

/** Renewal board: lapsed and soon-to-lapse members in columns, so the front desk can chase them in order. "Contacted" is remembered in this browser only. */
export default function Renewals() {
  const active = useApi<MemberHit[]>('/members?state=active&limit=200');
  const expired = useApi<MemberHit[]>('/members?state=expired&limit=200');
  const [done, setDone] = useState<Record<string, string>>({});
  useEffect(() => { try { setDone(JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* private mode: not remembered */ } }, []);
  const save = (next: Record<string, string>) => { setDone(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ } };
  const toggle = (id: string) => { const n = { ...done }; if (n[id]) delete n[id]; else n[id] = new Date().toISOString(); save(n); };

  const cols = useMemo<Col[]>(() => {
    const all = [...(expired.data ?? []), ...(active.data ?? [])];
    const open = all.filter((m) => !done[m.id]);
    const by = (f: (d: number) => boolean) => open.filter((m) => f(daysLeft(m.expiryDate))).sort((a, b) => daysLeft(a.expiryDate) - daysLeft(b.expiryDate));
    return [
      { id: 'lapsed', title: 'Lapsed', hint: 'Expired in the last 60 days', tone: 'red', items: by((d) => d < 0 && d >= -60) },
      { id: 'week', title: 'Due this week', hint: 'Next 7 days', tone: 'ink', items: by((d) => d >= 0 && d <= 7) },
      { id: 'month', title: 'Coming up', hint: '8 to 30 days', tone: 'soft', items: by((d) => d > 7 && d <= 30) },
      { id: 'done', title: 'Contacted', hint: 'Waiting on their reply', tone: 'done', items: all.filter((m) => done[m.id]) },
    ];
  }, [active.data, expired.data, done]);

  return (
    <div className="pane">
      <PageHead title="Renewals" />
      <p className="sub">Chase from left to right. Mark a member contacted to move them out of the way. Your contacted list is saved in this browser.</p>
      <Loading error={active.error || expired.error} loading={active.loading || expired.loading}>
        <div className="board">
          {cols.map((c) => {
            const owed = c.items.reduce((s, m) => s + (m.pendingPaise ?? 0), 0);
            return (
              <section key={c.id} className={`lane ${c.tone}`} aria-label={c.title}>
                <header><h3>{c.title}</h3><span className="cnt">{c.items.length}</span></header>
                <p className="lh">{c.hint}{owed > 0 ? ` · owes ${rupees(owed)}` : ''}</p>
                <div className="stack">
                  {c.items.length === 0 && <div className="empty">Nobody here.</div>}
                  {c.items.map((m) => {
                    const d = daysLeft(m.expiryDate);
                    return (
                      <article key={m.id} className="rcard">
                        <Link href={`/app/members/${m.id}`} className="rn">{m.name}</Link>
                        <div className="rm">{m.memberCode} · {m.packageName ?? 'No plan'}</div>
                        <div className="rd">{d < 0 ? `Expired ${-d} day${d === -1 ? '' : 's'} ago` : d === 0 ? 'Expires today' : `Expires in ${d} day${d === 1 ? '' : 's'}`} · {dmy(m.expiryDate)}</div>
                        {m.pendingPaise ? <span className="tag expired">Owes {rupees(m.pendingPaise)}</span> : null}
                        <div className="ra">
                          {m.phone && <a className="btn sm" href={`tel:${m.phone}`}>Call</a>}
                          <button className="btn sm" onClick={() => toggle(m.id)}>{done[m.id] ? 'Undo' : 'Mark contacted'}</button>
                          <Link className="btn sm p" href={`/app/members/${m.id}`}>Renew</Link>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </Loading>
    </div>
  );
}
