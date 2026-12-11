'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Split } from '@/components/parts';
import { MemberHome } from '@/components/portal';
import { ControlRoom, KpiBand, LiveFloor, Trend } from '@/components/signature';
import { Empty, Loading, PageHead, Row, Stat, StateTag, Table, useApi, type MemberHit } from '@/components/ui';
import { rupees } from '@/lib/format';
import { useSession } from '@/lib/session';

interface Dash {
  stats: Record<string, number | string>;
  revenue: { label: string; amountPaise: string }[];
  attendance: { label: string; visits: number }[];
  split: { label: string; members: number }[];
  renewals: MemberHit[];
  recent: { at: string; what: string; amountPaise: number | null }[];
  lowStock: number;
}

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

export default function Home() {
  const { me } = useSession();
  if (me?.user.role === 'client') return <MemberHome />;
  if (me?.user.role === 'reception') return <FrontDesk />;
  if (me?.user.role === 'trainer') return <TrainerHome />;
  return <OwnerHome />;
}

function OwnerHome() {
  const { me } = useSession();
  const { data, error, loading } = useApi<Dash>('/dashboard');
  const s = data?.stats ?? {};
  return (
    <div className="pane">
      <PageHead title={`${greet()}, ${me?.user.name.split(' ')[0]}`}>
        <Link className="btn" href="/app/new-member">+ New member</Link>
        <Link className="btn p" href="/app/take-payment">+ Take payment</Link>
      </PageHead>
      <Loading error={error} loading={loading}>
        {data && (
          <>
            <KpiBand stats={s} revenue={data.revenue.map((r) => Number(r.amountPaise))} />
            <div className="dgrid">
              <div className="s8"><Trend title="Revenue, last 6 months" money data={data.revenue.map((r) => ({ label: r.label, value: Number(r.amountPaise) }))} /></div>
              <div className="s4"><ControlRoom stats={s} renewals={data.renewals} lowStock={data.lowStock} /></div>
              <div className="s4"><Trend title="Members visiting, 14 days" data={data.attendance.map((r) => ({ label: r.label.slice(0, 2), value: r.visits }))} /></div>
              <div className="s4"><Split title="Membership split" data={data.split.map((r) => ({ label: r.label, value: r.members }))} /></div>
              <div className="s4"><LiveFloor /></div>
              <div className="s12">
                <div className="card">
                  <small>Recent activity</small>
                  {data.recent.length === 0 ? <Empty>Nothing yet. Register a member to get started.</Empty> : (
                    <Table head={['What', { l: 'Amount', num: true }]}>
                      {data.recent.map((r, i) => <Row key={i}><td>{r.what}</td><td className="num">{r.amountPaise ? rupees(r.amountPaise) : ''}</td></Row>)}
                    </Table>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </Loading>
    </div>
  );
}

function FrontDesk() {
  const router = useRouter();
  const { data, error, loading } = useApi<{ insideNow: number; expiringToday: MemberHit[]; withPending: MemberHit[] }>('/front-desk');
  return (
    <div className="pane">
      <PageHead title="Front desk" />
      <div className="cards">
        <Link className="btn big" href="/app/take-payment">Take payment</Link>
        <Link className="btn big p" href="/app/new-member">New member</Link>
        <Link className="btn big" href="/app/sell">Sell products</Link>
      </div>
      <Loading error={error} loading={loading}>
        {data && (
          <div className="cols">
            <div className="stat"><small>Inside now</small><b>{data.insideNow}</b></div>
            <div className="card">
              <small>Expiring today</small>
              {data.expiringToday.length === 0 ? <Empty>No one expires today.</Empty> : (
                <Table head={['Member', { l: 'Pending', num: true }]}>
                  {data.expiringToday.map((m) => <Row key={m.id} onOpen={() => router.push(`/app/members/${m.id}`)}><td>{m.name}</td><td className="num">{rupees(m.pendingPaise)}</td></Row>)}
                </Table>
              )}
            </div>
            <div className="card">
              <small>Highest pending balances</small>
              {data.withPending.length === 0 ? <Empty>Everyone is paid up.</Empty> : (
                <Table head={['Member', 'Status', { l: 'Pending', num: true }]}>
                  {data.withPending.map((m) => <Row key={m.id} onOpen={() => router.push(`/app/members/${m.id}`)}><td>{m.name}</td><td><StateTag state={m.state} /></td><td className="num">{rupees(m.pendingPaise)}</td></Row>)}
                </Table>
              )}
            </div>
          </div>
        )}
      </Loading>
    </div>
  );
}

function TrainerHome() {
  const router = useRouter();
  const { data, error, loading } = useApi<{ stats: Record<string, number>; followups: { id: string; name: string; memberCode: string; why: string }[] }>('/trainer/dashboard');
  return (
    <div className="pane">
      <PageHead title="My dashboard" />
      <Loading error={error} loading={loading}>
        {data && (
          <>
            <div className="cards">
              <Stat label="Assigned members" value={data.stats.assigned} />
              <Stat label="Active" value={data.stats.active} />
              <Stat label="Present today" value={data.stats.presentToday} />
              <Stat label="Follow-ups due" value={data.stats.followupsDue} warn={data.stats.followupsDue > 0} />
            </div>
            <div className="card">
              <small>Follow-ups</small>
              {data.followups.length === 0 ? <Empty>No follow-ups due.</Empty> : (
                <Table head={['Member', 'Why']}>
                  {data.followups.map((f) => <Row key={f.id} onOpen={() => router.push(`/app/members/${f.id}`)}><td>{f.name} · {f.memberCode}</td><td>{f.why}</td></Row>)}
                </Table>
              )}
            </div>
          </>
        )}
      </Loading>
    </div>
  );
}
