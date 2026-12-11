'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { dmy, hm, rupees, todayISO } from '@/lib/format';
import { useApi, type MemberHit } from './ui';

const daysLeft = (d?: string | null) => (d ? Math.round((new Date(d.slice(0, 10)).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000) : null);
const hour12 = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`;

/* ---------- Today control room: what needs the owner right now ---------- */
interface Row { tone: 'red' | 'ink'; title: string; meta: string; href: string; act: string }

export function ControlRoom({ stats, renewals, lowStock }: { stats: Record<string, number | string>; renewals: MemberHit[]; lowStock: number }) {
  const n = (k: string) => Number(stats[k] ?? 0);
  const rows: Row[] = [];
  if (n('expired') > 0) rows.push({ tone: 'red', title: `${n('expired')} memberships have expired`, meta: 'Chase them before they drift away', href: '/app/renewals', act: 'Open renewals' });
  if (n('pendingTotal') > 0) rows.push({ tone: 'red', title: `${rupees(stats.pendingTotal)} still to collect`, meta: 'Pending across members', href: '/app/payments', act: 'See payments' });
  if (n('newInquiries') > 0) rows.push({ tone: 'ink', title: `${n('newInquiries')} new inquiries`, meta: 'Last 7 days. Reply while they are warm', href: '/app/inquiries', act: 'Reply' });
  if (lowStock > 0) rows.push({ tone: 'ink', title: `${lowStock} products running low`, meta: 'Restock before the counter runs out', href: '/app/products', act: 'Restock' });
  const total = rows.length + renewals.length;
  return (
    <section className="card room" aria-label="Needs you today">
      <div className="rh"><h3>Needs you today</h3><span className="cnt">{total}</span></div>
      {total === 0 && <div className="clear"><b>All clear.</b> Nothing needs you right now.</div>}
      {rows.length > 0 && (
        <ul className="todo">
          {rows.map((r) => (
            <li key={r.title}>
              <i className={`dot ${r.tone}`} aria-hidden />
              <div className="tx"><b>{r.title}</b><span>{r.meta}</span></div>
              <Link className="btn sm" href={r.href}>{r.act}</Link>
            </li>
          ))}
        </ul>
      )}
      {renewals.length > 0 && (
        <>
          <div className="rsub">Renewing this week</div>
          <ul className="todo">
            {renewals.slice(0, 4).map((m) => {
              const d = daysLeft(m.expiryDate);
              return (
                <li key={m.id}>
                  <i className="av2" aria-hidden>{m.name.charAt(0)}</i>
                  <div className="tx"><b>{m.name}</b><span>{d === 0 ? 'Expires today' : `Expires in ${d} day${d === 1 ? '' : 's'}`} · {dmy(m.expiryDate)}</span></div>
                  {m.phone && <a className="btn sm" href={`tel:${m.phone}`}>Call</a>}
                  <Link className="btn sm p" href={`/app/members/${m.id}`}>Renew</Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/* ---------- Live floor: who is inside now, plus the busy-hours strip ---------- */
interface Att { rows: { id: string; memberCode: string; name: string; entryAt: string; exitAt: string | null }[]; perHour: { hour: number; visits: number }[] }
const HOURS = Array.from({ length: 18 }, (_, i) => i + 5);

export function LiveFloor() {
  const today = useApi<Att>(`/attendance?from=${todayISO()}&to=${todayISO()}`);
  const typical = useApi<Att>(`/attendance?from=${todayISO(-29)}&to=${todayISO()}`);
  const rows = today.data?.rows ?? [];
  const inside = rows.filter((r) => !r.exitAt).length;
  const feed = [...rows].sort((a, b) => b.entryAt.localeCompare(a.entryAt)).slice(0, 4);
  const per = (h: number) => typical.data?.perHour.find((x) => x.hour === h)?.visits ?? 0;
  const max = Math.max(1, ...HOURS.map(per));
  const peak = HOURS.reduce((best, h) => (per(h) > per(best) ? h : best), HOURS[0]);
  const nowH = new Date().getHours();
  const quiet = HOURS.filter((h) => h >= 9 && h <= 16 && per(h) <= max * 0.35);
  return (
    <section className="card live" aria-label="On the floor">
      <div className="rh"><h3>On the floor</h3><span className="pulse"><i aria-hidden />Live</span></div>
      <div className="big-n"><b>{today.loading ? '–' : inside}</b><span>members inside now · {rows.length} visits today</span></div>
      {typical.data && max > 1 && (
        <>
          <div className="heat" role="img" aria-label={`Busy hours over 30 days. Busiest at ${hour12(peak)}.`}>
            {HOURS.map((h) => (
              <span key={h} className={h === nowH ? 'now' : ''} style={{ ['--v' as string]: per(h) / max }} title={`${hour12(h)}: about ${Math.round(per(h) / 30)} visits a day`} />
            ))}
          </div>
          <div className="heat-x"><span>5am</span><span>12pm</span><span>10pm</span></div>
          <p className="insight">Busiest around <b>{hour12(peak)}</b>{quiet.length ? <> · quiet {hour12(quiet[0])}–{hour12(quiet[quiet.length - 1] + 1)}</> : null}</p>
        </>
      )}
      {feed.length > 0 && (
        <ul className="feed">
          {feed.map((r) => <li key={r.id}><b>{r.name}</b><span>{r.exitAt ? `left ${hm(r.exitAt)}` : `in ${hm(r.entryAt)}`}</span></li>)}
        </ul>
      )}
    </section>
  );
}

/* ---------- Member card: progress ring, visit heatmap, streak ---------- */
export interface CardMember {
  name: string; memberCode: string; state: string; trainerName: string | null; goal: string | null; expiryDate: string | null; registeredOn: string; pendingPaise?: number;
  attendance: { attendedOn: string }[];
  memberships?: { startDate: string; expiryDate: string; status: string }[];
}

export function MemberCard({ m, state }: { m: CardMember; state: ReactNode }) {
  const live = [...(m.memberships ?? [])].sort((a, b) => b.expiryDate.localeCompare(a.expiryDate))[0];
  const start = new Date((live?.startDate ?? m.registeredOn).slice(0, 10)).getTime();
  const end = new Date((live?.expiryDate ?? m.expiryDate ?? '').slice(0, 10)).getTime();
  const left = daysLeft(live?.expiryDate ?? m.expiryDate);
  const pct = Number.isFinite(end) && end > start ? Math.min(1, Math.max(0, (Date.now() - start) / (end - start))) : 0;
  const R = 34, C = 2 * Math.PI * R;
  const visits = new Set(m.attendance.map((a) => a.attendedOn.slice(0, 10)));
  const days = Array.from({ length: 84 }, (_, i) => todayISO(-(83 - i)));
  const last30 = days.slice(-30).filter((d) => visits.has(d)).length;
  let streak = 0;
  for (let w = 0; w < 12; w++) { if (days.slice(84 - 7 * (w + 1), 84 - 7 * w).some((d) => visits.has(d))) streak++; else break; }
  const lastVisit = [...visits].sort().pop();
  return (
    <section className="card mcard" aria-label="Member summary">
      <div className="ring" role="img" aria-label={left === null ? 'No membership' : left < 0 ? 'Expired' : `${left} days left`}>
        <svg viewBox="0 0 80 80" width="96" height="96">
          <circle cx="40" cy="40" r={R} fill="none" stroke="var(--raised)" strokeWidth="7" />
          <circle cx="40" cy="40" r={R} fill="none" stroke={left !== null && left < 0 ? 'var(--red)' : 'var(--acc)'} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 40 40)" />
        </svg>
        <div><b>{left === null ? '–' : left < 0 ? 'Expired' : left}</b><span>{left === null ? 'no plan' : left < 0 ? dmy(m.expiryDate) : 'days left'}</span></div>
      </div>
      <div className="mid">
        <div className="chips"><b className="code">{m.memberCode}</b>{state}{m.pendingPaise ? <span className="tag expired">Owes {rupees(m.pendingPaise)}</span> : null}{m.goal && <span className="tag">{m.goal}</span>}</div>
        <dl className="facts">
          <div><dt>Trainer</dt><dd>{m.trainerName ?? 'Not assigned'}</dd></div>
          <div><dt>Expires</dt><dd>{dmy(m.expiryDate)}</dd></div>
          <div><dt>Visits, 30 days</dt><dd>{last30}</dd></div>
          <div><dt>Weekly streak</dt><dd>{streak} {streak === 1 ? 'week' : 'weeks'}</dd></div>
          <div><dt>Last visit</dt><dd>{lastVisit ? dmy(lastVisit) : 'Never'}</dd></div>
        </dl>
      </div>
      <div className="hm" role="img" aria-label={`Visits over the last 12 weeks: ${last30} in the last 30 days`}>
        {days.map((d) => <i key={d} className={visits.has(d) ? 'on' : ''} title={d} />)}
        <span>Last 12 weeks</span>
      </div>
    </section>
  );
}

/* ---------- KPI band: one connected strip, every figure opens its page ---------- */
export function KpiBand({ stats, revenue }: { stats: Record<string, number | string>; revenue: number[] }) {
  const n = (k: string) => Number(stats[k] ?? 0);
  const total = n('total');
  const active = n('active');
  const peak = Math.max(1, ...revenue);
  const spark = revenue.map((v, i) => `${i ? 'L' : 'M'}${revenue.length < 2 ? 50 : ((i / (revenue.length - 1)) * 100).toFixed(1)} ${(26 - (v / peak) * 22).toFixed(1)}`).join(' ');
  return (
    <section className="kpis" aria-label="Key numbers">
      <Link className="k hero" href="/app/reports">
        <small>Revenue this month</small>
        <b>{rupees(stats.monthRevenue)}</b>
        {revenue.length > 1 && (
          <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden><path d={spark} vectorEffect="non-scaling-stroke" /></svg>
        )}
      </Link>
      <Link className={`k${n('pendingTotal') > 0 ? ' warn' : ''}`} href="/app/payments">
        <small>Still to collect</small>
        <b>{rupees(stats.pendingTotal)}</b>
      </Link>
      <Link className="k" href="/app/members">
        <small>Active members</small>
        <b>{active}<em> of {total}</em></b>
        <span className="meter" aria-hidden><i style={{ width: `${total ? Math.round((active / total) * 100) : 0}%` }} /></span>
      </Link>
      <Link className={`k${n('expiring7') > 0 ? ' warn' : ''}`} href="/app/renewals">
        <small>Expiring in 7 days</small>
        <b>{n('expiring7')}</b>
      </Link>
      <Link className="k" href="/app/inquiries">
        <small>New inquiries, 7 days</small>
        <b>{n('newInquiries')}</b>
      </Link>
    </section>
  );
}

/* ---------- Trend: a line with its area, last point marked ---------- */
export function Trend({ title, data, money }: { title: string; data: { label: string; value: number }[]; money?: boolean }) {
  const n = data.length;
  const max = Math.max(1, ...data.map((d) => d.value));
  const fmt = (v: number) => (money ? rupees(v) : String(v));
  const pts = data.map((d, i) => [n < 2 ? 50 : (i / (n - 1)) * 100, 100 - (d.value / max) * 84 - 8] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  const sum = data.reduce((s, d) => s + d.value, 0);
  return (
    <section className="card trend" aria-label={title}>
      <div className="rh"><h3>{title}</h3><span className="sum">{fmt(sum)} in total</span></div>
      {sum === 0 ? <div className="empty">Nothing recorded yet.</div> : (
        <>
          <div className="plot" role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${fmt(d.value)}`).join(', ')}`}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              <path className="ar" d={`${line} L100 100 L0 100 Z`} />
              <path className="ln" d={line} vectorEffect="non-scaling-stroke" />
            </svg>
            {pts.map(([x, y], i) => <i key={i} className={i === n - 1 ? 'last' : ''} style={{ left: `${x}%`, top: `${y}%` }} title={`${data[i].label}: ${fmt(data[i].value)}`} />)}
          </div>
          <div className="xl">{data.map((d, i) => <span key={i}>{d.label}</span>)}</div>
        </>
      )}
    </section>
  );
}
