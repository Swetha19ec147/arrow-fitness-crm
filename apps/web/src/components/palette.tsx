'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { StateTag, type MemberHit } from './ui';

export interface PaletteLink { label: string; href: string }
type Entry = { key: string; group: string; label: string; href: string; hit?: MemberHit };

/** Ctrl+K: type to jump to a page or find a member by name, phone or ID. Arrow keys to move, Enter to open, Esc to close. */
export function CommandPalette({ links, members, onClose }: { links: PaletteLink[]; members: boolean; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<MemberHit[]>([]);
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    if (!members || q.trim().length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => {
      api<MemberHit[]>(`/members?limit=6&search=${encodeURIComponent(q.trim())}`).then((r) => live && setHits(r)).catch(() => live && setHits([]));
    }, 180);
    return () => { live = false; clearTimeout(t); };
  }, [q, members]);

  const entries = useMemo<Entry[]>(() => {
    const needle = q.trim().toLowerCase();
    const pages = links.filter((l) => !needle || l.label.toLowerCase().includes(needle)).slice(0, needle ? 6 : 8)
      .map((l) => ({ key: `p${l.href}`, group: 'Go to', label: l.label, href: l.href }));
    const people = hits.map((m) => ({ key: `m${m.id}`, group: 'Members', label: `${m.name}`, href: `/app/members/${m.id}`, hit: m }));
    return [...people, ...pages];
  }, [q, links, hits]);
  useEffect(() => setIdx(0), [q, hits.length]);

  const go = (e: Entry | undefined) => { if (!e) return; onClose(); router.push(e.href); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(entries.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(entries[idx]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  let last = '';
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={onKey}>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={members ? 'Search members or jump to a page…' : 'Jump to a page…'} aria-label="Search" />
        <ul role="listbox">
          {entries.length === 0 && <li className="none">Nothing found.</li>}
          {entries.map((e, i) => {
            const head = e.group !== last ? <li key={`g${e.group}`} className="gl" aria-hidden>{e.group}</li> : null;
            last = e.group;
            return [
              head,
              <li key={e.key}>
                <button type="button" role="option" aria-selected={i === idx} onMouseMove={() => setIdx(i)} onClick={() => go(e)}>
                  {e.hit ? <><b>{e.hit.memberCode}</b> {e.label}<StateTag state={e.hit.state} /><small>{e.hit.phone ?? ''}</small></> : e.label}
                </button>
              </li>,
            ];
          })}
        </ul>
        <div className="keys"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
      </div>
    </div>
  );
}
