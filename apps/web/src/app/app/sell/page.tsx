'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { ReceiptModal } from '@/components/parts';
import { Empty, Field, MemberPicker, Money, PageHead, Table, Row, useAction, useApi, type MemberHit } from '@/components/ui';
import { METHODS, rupees, toPaise } from '@/lib/format';

interface Product { id: string; name: string; category: string | null; pricePaise: number; inStock: number; active: boolean }

export default function Sell() {
  const { data: products, reload } = useApi<Product[]>('/products');
  const [find, setFind] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [member, setMember] = useState<MemberHit | null>(null);
  const [walkin, setWalkin] = useState('');
  const [disc, setDisc] = useState('');
  const [method, setMethod] = useState('cash');
  const [ref, setRef] = useState('');
  const [done, setDone] = useState<{ invoiceNo: string; paymentId: string | null } | null>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const { run, busy } = useAction();

  const byId = new Map((products ?? []).map((p) => [p.id, p]));
  const lines = Object.entries(cart).filter(([, q]) => q > 0).map(([id, q]) => ({ p: byId.get(id)!, q })).filter((l) => l.p);
  const total = lines.reduce((s, l) => s + l.p.pricePaise * l.q, 0);
  const discP = toPaise(disc || '0') ?? 0;
  const payable = total - discP;
  const needle = find.trim().toLowerCase();
  const shown = (products ?? []).filter((p) => !needle || p.name.toLowerCase().includes(needle) || (p.category ?? '').toLowerCase().includes(needle));
  const add = (p: Product) => setCart((c) => ({ ...c, [p.id]: Math.min(p.inStock, (c[p.id] ?? 0) + 1) }));

  const charge = async () => {
    const r = await run(() =>
      api<{ invoiceNo: string; paymentId: string | null }>('/invoices', {
        body: { contactId: member?.id, customerName: member ? undefined : walkin.trim() || undefined, items: lines.map((l) => ({ productId: l.p.id, quantity: l.q })), discountPaise: discP, payment: { method, reference: ref || undefined } },
      }),
    );
    if (r) { setDone(r); setCart({}); setDisc(''); setMember(null); setWalkin(''); reload(); }
  };

  return (
    <div className="pane">
      <PageHead title="Sell products" />
      {done && (
        <div className="banner ok bar">
          Bill <b>{done.invoiceNo}</b> saved. Stock is updated.<span className="sp" />
          {done.paymentId && <button className="btn sm" onClick={() => setShowReceipt(true)}>Show receipt</button>}
        </div>
      )}
      {showReceipt && done?.paymentId && <ReceiptModal paymentId={done.paymentId} onClose={() => setShowReceipt(false)} />}
      <div className="cols">
        <div className="pane">
          <input className="in" aria-label="Search products" placeholder="Search product or category" value={find} onChange={(e) => setFind(e.target.value)} />
          <Table empty="No products yet. The owner adds them under Products & stock." head={['Product', { l: 'Price', num: true }, { l: 'In stock', num: true }, '']}>
            {shown.map((p) => (
              <Row key={p.id}>
                <td>{p.name}<br /><small className="ghost">{p.category}</small></td>
                <td className="num">{rupees(p.pricePaise)}</td>
                <td className="num">{p.inStock <= 0 ? <span className="tag bad">out</span> : p.inStock}</td>
                <td className="act"><button className="btn sm p" disabled={p.inStock <= 0 || (cart[p.id] ?? 0) >= p.inStock} onClick={() => add(p)}>Add</button></td>
              </Row>
            ))}
          </Table>
        </div>
        <div className="card pane">
          <small>Bill</small>
          {lines.length === 0 ? <Empty>Add a product to start the bill.</Empty> : (
            <Table head={['Item', { l: 'Qty', num: true }, { l: 'Total', num: true }, '']}>
              {lines.map((l) => (
                <Row key={l.p.id}>
                  <td>{l.p.name}</td>
                  <td className="num"><input className="in" aria-label={`Quantity of ${l.p.name}`} style={{ width: 70 }} inputMode="numeric" value={l.q} onChange={(e) => setCart((c) => ({ ...c, [l.p.id]: Math.min(l.p.inStock, Number(e.target.value.replace(/\D/g, '')) || 0) }))} /></td>
                  <td className="num">{rupees(l.p.pricePaise * l.q)}</td>
                  <td className="act"><button className="btn sm danger" onClick={() => setCart((c) => ({ ...c, [l.p.id]: 0 }))} aria-label={`Remove ${l.p.name}`}>✕</button></td>
                </Row>
              ))}
            </Table>
          )}
          <div className="form">
            <div className="full">
              {member ? (
                <div className="bar"><b>{member.name}</b> {member.memberCode}<button className="btn sm" onClick={() => setMember(null)}>Change</button></div>
              ) : (
                <>
                  <small className="lab">Member (optional)</small>
                  <MemberPicker onPick={setMember} placeholder="Find a member, or leave empty for a walk-in" />
                  <Field label="Walk-in name (optional)"><input value={walkin} maxLength={120} onChange={(e) => setWalkin(e.target.value)} /></Field>
                </>
              )}
            </div>
            <Money label="Discount (₹)" value={disc} onChange={setDisc} />
            <Field label="Method"><select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            {method !== 'cash' && <Field label="Reference"><input value={ref} maxLength={100} onChange={(e) => setRef(e.target.value)} /></Field>}
          </div>
          <div className="bar"><span>Total</span><span className="sp" /><b style={{ fontFamily: 'var(--font-d)', fontSize: 32 }}>{rupees(Math.max(0, payable))}</b></div>
          {discP > total && <div className="note">The discount cannot be more than the bill.</div>}
          <button className="btn p" disabled={busy || lines.length === 0 || discP > total} onClick={charge}>Save bill and take payment</button>
        </div>
      </div>
    </div>
  );
}
