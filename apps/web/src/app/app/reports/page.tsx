'use client';

import { useState } from 'react';
import { download } from '@/lib/api';
import { DateInput, Loading, PageHead, Table, Row, useAction, useApi } from '@/components/ui';
import { dmy, rupees, todayISO } from '@/lib/format';

const REPORTS: [string, string, string][] = [
  ['monthly-revenue', 'Monthly revenue', 'Money received each month, split into memberships and products.'],
  ['daily-collections', 'Daily collections', 'Cash, UPI, card and bank transfer for each day.'],
  ['pending-payments', 'Pending payments', 'Members who still owe money.'],
  ['expirations', 'Expirations', 'Memberships ending in the dates you pick, and whether they renewed.'],
  ['attendance', 'Attendance', 'Visits and different members for each day.'],
  ['trainer-performance', 'Trainer performance', 'Members, visits, assessments and plans for each trainer.'],
  ['member-progress', 'Member progress', 'First and latest weight for members with assessments.'],
  ['inquiry-conversion', 'Inquiry conversion', 'How many inquiries are in each status.'],
];

interface Report { title: string; from: string; to: string; columns: { key: string; label: string; money?: boolean }[]; rows: Record<string, unknown>[] }

export default function Reports() {
  const [kind, setKind] = useState(REPORTS[0][0]);
  const first = `${todayISO().slice(0, 8)}01`;
  const [from, setFrom] = useState(kind === 'expirations' ? todayISO() : first);
  const [to, setTo] = useState(todayISO());
  const { data, error, loading } = useApi<Report>(`/reports/${kind}?from=${from}&to=${to}`);
  const { run, busy } = useAction();
  const info = REPORTS.find((r) => r[0] === kind)!;
  const fmt = (v: unknown, money?: boolean) => (money ? rupees(v as number) : /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? dmy(String(v)) : v === null || v === undefined ? '—' : String(v));
  return (
    <div className="pane">
      <PageHead title="Reports" />
      <div className="cards">
        {REPORTS.map(([k, l]) => <button key={k} className={`btn ${k === kind ? 'p' : ''}`} onClick={() => { setKind(k); if (k === 'expirations') { setFrom(todayISO()); setTo(todayISO(30)); } }}>{l}</button>)}
      </div>
      <div className="bar">
        <label className="field">From<DateInput value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">To<DateInput value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <span className="sp" />
        <button className="btn" onClick={() => window.print()}>Print</button>
        <button className="btn p" disabled={busy} onClick={() => run(() => download(`/reports/${kind}?from=${from}&to=${to}&format=csv`, `${kind}-${from}-to-${to}.csv`))}>Export CSV</button>
      </div>
      <div className="note ok">{info[2]}</div>
      <Loading error={error} loading={loading}>
        {data && (
          <Table empty="No data for these dates." head={data.columns.map((c) => ({ l: c.label, num: c.money || /^\d+$/.test(String(data.rows[0]?.[c.key] ?? '')) }))}>
            {data.rows.map((r, i) => (
              <Row key={i}>{data.columns.map((c) => <td key={c.key} className={c.money || typeof r[c.key] === 'number' ? 'num' : ''}>{fmt(r[c.key], c.money)}</td>)}</Row>
            ))}
          </Table>
        )}
      </Loading>
    </div>
  );
}
