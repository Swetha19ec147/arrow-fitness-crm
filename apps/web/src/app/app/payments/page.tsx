'use client';

import { useState } from 'react';
import { ReceiptModal } from '@/components/parts';
import { DateInput, Loading, PageHead, Row, Stat, Table, useApi } from '@/components/ui';
import { dmy, METHODS, methodLabel, rupees, todayISO } from '@/lib/format';

interface Pay { id: string; receiptNo: string; amountPaise: number; method: string; reference: string | null; receivedOn: string; voidedAt: string | null; memberName: string | null; memberCode: string | null; item: string; receivedBy: string | null }

export default function Payments() {
  const [from, setFrom] = useState(todayISO(-30));
  const [to, setTo] = useState(todayISO());
  const [method, setMethod] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams({ from, to, limit: '300' });
  if (method) qs.set('method', method);
  const { data, error, loading } = useApi<Pay[]>(`/payments?${qs}`);
  const live = (data ?? []).filter((p) => !p.voidedAt);
  const sum = (m?: string) => live.filter((p) => !m || p.method === m).reduce((s, p) => s + p.amountPaise, 0);
  return (
    <div className="pane">
      <PageHead title="Payments" />
      <div className="bar">
        <label className="field">From<DateInput value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">To<DateInput value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="field">Method<select value={method} onChange={(e) => setMethod(e.target.value)}><option value="">All methods</option>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      <Loading error={error} loading={loading}>
        <div className="cards"><Stat label="Total received" value={rupees(sum())} />{METHODS.map(([k, l]) => <Stat key={k} label={l} value={rupees(sum(k))} />)}</div>
        <Table empty="No payments in this period." head={['Receipt', 'Date', 'Member', 'For', 'Method', 'Taken by', { l: 'Amount', num: true }]}>
          {data?.map((p) => (
            <Row key={p.id} onOpen={() => setOpen(p.id)}>
              <td><b>{p.receiptNo}</b></td><td>{dmy(p.receivedOn)}</td><td>{p.memberName ? `${p.memberName} · ${p.memberCode}` : 'Walk-in'}</td><td>{p.item}</td><td>{methodLabel(p.method)}</td><td>{p.receivedBy ?? '—'}</td>
              <td className="num">{p.voidedAt ? <><s>{rupees(p.amountPaise)}</s> <span className="tag bad">cancelled</span></> : rupees(p.amountPaise)}</td>
            </Row>
          ))}
        </Table>
      </Loading>
      {open && <ReceiptModal paymentId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
