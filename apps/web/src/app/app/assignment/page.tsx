'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { Loading, PageHead, Row, Table, useAction, useApi, useToast } from '@/components/ui';

interface Trainer { id: string; name: string; members: number; active: boolean }
interface Member { id: string; memberCode: string; name: string; phone?: string; trainerId: string | null; trainerName: string | null; state: string }

const NONE = 'none';
const ALL = 'all';
const SHARE = 'share';

/** Pick members, pick a trainer, press Assign. "Share equally" deals the picked members out between trainers. */
export default function Assignment() {
  const trainers = useApi<Trainer[]>('/trainers');
  const [view, setView] = useState<string>(NONE);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const path = view === NONE ? '/members?unassigned=1&limit=200' : view === ALL ? '/members?limit=200' : `/members?trainerId=${view}&limit=200`;
  const list = useApi<Member[]>(path);
  const { run, busy } = useAction();
  const toast = useToast();

  const active = useMemo(() => (trainers.data ?? []).filter((t) => t.active), [trainers.data]);
  const noTrainerCount = useApi<Member[]>('/members?unassigned=1&limit=200').data?.length;
  useEffect(() => { setPicked(new Set()); setTo(''); }, [view]);

  const rows = (list.data ?? []).filter((m) => !search || `${m.name} ${m.memberCode} ${m.phone ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const allTicked = rows.length > 0 && rows.every((m) => picked.has(m.id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // "Share equally" goes to every active trainer except the one whose members are being moved out.
  const group = active.filter((t) => t.id !== view).sort((a, b) => a.members - b.members);
  const targets = to === SHARE ? group : active.filter((t) => t.id === to);
  const n = picked.size;
  const each = to === SHARE && group.length > 0 ? `${Math.floor(n / group.length)}${n % group.length ? '–' + Math.ceil(n / group.length) : ''} each` : '';

  async function assign() {
    const ok = await run(() => api<{ moved: number; skipped: number }>('/members/assign-trainers', { body: { contactIds: [...picked], trainerUserIds: targets.map((t) => t.id) } }), undefined);
    if (ok) {
      const msg = ok.skipped ? `${ok.moved} members moved. ${ok.skipped} already had that trainer.` : `${ok.moved} member${ok.moved === 1 ? '' : 's'} moved.`;
      toast(msg);
      setPicked(new Set()); setTo(''); list.reload(); trainers.reload();
    }
  }

  return (
    <div className="pane">
      <PageHead title="Trainer assignment" />
      <div className="note ok">Tick the members, choose a trainer, press Assign. The old trainer stays in each member&apos;s history.</div>

      <Loading error={trainers.error} loading={trainers.loading}>
        <div className="tabs" role="tablist" aria-label="Show members">
          <button role="tab" aria-selected={view === NONE} className={view === NONE ? 'on' : ''} onClick={() => setView(NONE)}>No trainer{noTrainerCount !== undefined ? ` (${noTrainerCount})` : ''}</button>
          {(trainers.data ?? []).filter((t) => t.active || t.members > 0).map((t) => <button key={t.id} role="tab" aria-selected={view === t.id} className={view === t.id ? 'on' : ''} onClick={() => setView(t.id)}>{t.name} ({t.members})</button>)}
          <button role="tab" aria-selected={view === ALL} className={view === ALL ? 'on' : ''} onClick={() => setView(ALL)}>Everyone</button>
        </div>
      </Loading>

      <div className="card pane">
        <div className="bar">
          <input placeholder="Search name, phone or ID" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 280 }} />
          <span className="sp" />
          <button className="btn sm" disabled={rows.length === 0} onClick={() => setPicked(allTicked ? new Set() : new Set(rows.map((m) => m.id)))}>{allTicked ? 'Clear all' : `Tick all ${rows.length}`}</button>
        </div>
        <Loading error={list.error} loading={list.loading}>
          <Table empty={view === NONE ? 'Every member already has a trainer.' : 'No members here.'} head={['', 'ID', 'Member', 'Phone', 'Trainer now']}>
            {rows.map((m) => (
              <Row key={m.id}>
                <td style={{ width: 44 }}><input type="checkbox" aria-label={`Select ${m.name}`} checked={picked.has(m.id)} onChange={() => toggle(m.id)} /></td>
                <td><b>{m.memberCode}</b></td><td>{m.name}</td><td>{m.phone ?? '—'}</td>
                <td>{m.trainerName ?? <span className="tag inactive">No trainer</span>}</td>
              </Row>
            ))}
          </Table>
        </Loading>
      </div>

      {n > 0 && (
        <div className="card bar" style={{ position: 'sticky', bottom: 12 }} data-testid="assign-bar">
          <b>{n} selected</b>
          <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Assign to" style={{ flex: '1 1 260px', maxWidth: 420, minWidth: 220 }}>
            <option value="">Assign to…</option>
            {group.length > 1 && <option value={SHARE}>Share equally between {group.map((t) => t.name).join(', ')}</option>}
            {active.filter((t) => t.id !== view).map((t) => <option key={t.id} value={t.id}>{t.name} (has {t.members})</option>)}
          </select>
          {each && <small>{each}</small>}
          <span className="sp" />
          <button className="btn" onClick={() => setPicked(new Set())}>Cancel</button>
          <button className="btn p" disabled={busy || !to || targets.length === 0} onClick={assign}>Assign {n}</button>
        </div>
      )}
    </div>
  );
}
