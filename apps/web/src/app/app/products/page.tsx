'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Field, Loading, Modal, Money, PageHead, Row, Table, useAction, useApi } from '@/components/ui';
import { dmy, rupees, toPaise } from '@/lib/format';

interface Product { id: string; name: string; sku: string | null; category: string | null; pricePaise: number; costPaise: number | null; gstPercent: string; reorderLevel: number; active: boolean; inStock: number }
interface Move { id: string; quantity: number; reason: string; note: string | null; createdAt: string; by: string | null }

export default function Products() {
  const { data, error, loading, reload } = useApi<Product[]>('/products?all=1');
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [stock, setStock] = useState<Product | null>(null);
  const [look, setLook] = useState<Product | null>(null);
  const low = (p: Product) => p.reorderLevel > 0 && p.inStock <= p.reorderLevel;
  return (
    <div className="pane">
      <PageHead title="Products & stock"><button className="btn p" onClick={() => setEdit('new')}>+ Add product</button></PageHead>
      <Loading error={error} loading={loading}>
        <Table empty="No products yet. Add the first one." head={['Product', 'Category', { l: 'Price', num: true }, { l: 'In stock', num: true }, { l: 'Reorder at', num: true }, 'Status', '']}>
          {data?.map((p) => (
            <Row key={p.id}>
              <td><b>{p.name}</b>{!p.active && <span className="tag inactive"> hidden</span>}</td><td>{p.category ?? '—'}</td>
              <td className="num">{rupees(p.pricePaise)}</td><td className="num"><b>{p.inStock}</b></td><td className="num">{p.reorderLevel}</td>
              <td>{low(p) ? <span className="tag low">Low</span> : <span className="tag ok">OK</span>}</td>
              <td className="act"><button className="btn sm" onClick={() => setStock(p)}>Stock</button> <button className="btn sm" onClick={() => setLook(p)}>History</button> <button className="btn sm" onClick={() => setEdit(p)}>Edit</button></td>
            </Row>
          ))}
        </Table>
        <div className="note ok">Low stock shows on the dashboard. A sale reduces stock; a cancelled bill puts it back.</div>
      </Loading>
      {edit && <ProductModal p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={reload} />}
      {stock && <StockModal p={stock} onClose={() => setStock(null)} onDone={reload} />}
      {look && <HistoryModal p={look} onClose={() => setLook(null)} />}
    </div>
  );
}

function ProductModal({ p, onClose, onDone }: { p: Product | null; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: p?.name ?? '', category: p?.category ?? '', sku: p?.sku ?? '', price: p ? String(p.pricePaise / 100) : '', cost: p?.costPaise ? String(p.costPaise / 100) : '', gst: p?.gstPercent ?? '0', reorder: String(p?.reorderLevel ?? 0), active: p?.active ?? true });
  const { run, busy } = useAction();
  const price = toPaise(v.price);
  return (
    <Modal title={p ? 'Edit product' : 'Add product'} onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const body = { name: v.name.trim(), category: v.category.trim() || undefined, sku: v.sku.trim() || undefined, pricePaise: price!, costPaise: v.cost ? (toPaise(v.cost) ?? undefined) : undefined, gstPercent: Number(v.gst) || 0, reorderLevel: Number(v.reorder) || 0, active: v.active };
        const ok = await run(() => api(p ? `/products/${p.id}` : '/products', { method: p ? 'PATCH' : 'POST', body }), 'Saved');
        if (ok !== undefined) { onDone(); onClose(); }
      }}>
        <Field label="Name" className="full"><input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Category"><input value={v.category} maxLength={60} onChange={(e) => setV({ ...v, category: e.target.value })} placeholder="Supplements, Drinks…" /></Field>
        <Field label="Code (optional)"><input value={v.sku} maxLength={60} onChange={(e) => setV({ ...v, sku: e.target.value })} /></Field>
        <Money label="Selling price (₹, GST included)" value={v.price} onChange={(x) => setV({ ...v, price: x })} hint=" " />
        <Money label="Cost price (₹, optional)" value={v.cost} onChange={(x) => setV({ ...v, cost: x })} hint=" " />
        <Field label="GST %"><input inputMode="decimal" value={v.gst} onChange={(e) => setV({ ...v, gst: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
        <Field label="Reorder at (units)"><input inputMode="numeric" value={v.reorder} onChange={(e) => setV({ ...v, reorder: e.target.value.replace(/\D/g, '') })} /></Field>
        <label className="check full"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Available for sale</label>
        <div className="bar full"><span className="sp" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy || !v.name.trim() || price === null}>Save</button></div>
      </form>
    </Modal>
  );
}

function StockModal({ p, onClose, onDone }: { p: Product; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<'receive' | 'adjust' | 'damaged'>('receive');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const { run, busy } = useAction();
  const n = Number(qty);
  return (
    <Modal title={`Stock · ${p.name}`} onClose={onClose}>
      <div>In stock now: <b>{p.inStock}</b></div>
      <div className="seg" role="group" aria-label="Kind of change">
        {([['receive', 'Receive stock'], ['adjust', 'Correct count'], ['damaged', 'Damaged']] as const).map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
      </div>
      <Field label={kind === 'adjust' ? 'Change by (use − to remove)' : 'Quantity'} hint={kind === 'adjust' ? 'Example: -2 removes two units.' : undefined}>
        <input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(kind === 'adjust' ? /[^\d-]/g : /\D/g, ''))} />
      </Field>
      <Field label="Note (optional)"><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="bar"><span className="sp" /><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn p" disabled={busy || !Number.isInteger(n) || n === 0} onClick={async () => {
          const ok = await run(() => api(kind === 'receive' ? '/stock/receive' : '/stock/adjust', { body: kind === 'receive' ? { productId: p.id, quantity: n, note: note || undefined } : { productId: p.id, quantity: n, reason: kind === 'damaged' ? 'damaged' : 'adjustment', note: note || undefined } }), 'Stock updated');
          if (ok !== undefined) { onDone(); onClose(); }
        }}>Save</button></div>
    </Modal>
  );
}

function HistoryModal({ p, onClose }: { p: Product; onClose: () => void }) {
  const { data, error, loading } = useApi<Move[]>(`/products/${p.id}/movements`);
  return (
    <Modal title={`Stock history · ${p.name}`} onClose={onClose} wide>
      <Loading error={error} loading={loading}>
        <Table empty="No movements yet." head={['Date', 'Reason', { l: 'Change', num: true }, 'By', 'Note']}>
          {data?.map((m) => <Row key={m.id}><td>{dmy(m.createdAt)}</td><td>{m.reason}</td><td className="num"><b>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</b></td><td>{m.by ?? '—'}</td><td>{m.note ?? ''}</td></Row>)}
        </Table>
      </Loading>
    </Modal>
  );
}
