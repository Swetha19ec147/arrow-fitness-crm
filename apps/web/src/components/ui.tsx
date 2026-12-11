'use client';

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { errorMessage, rupees } from '@/lib/format';

/* ---------- toasts ---------- */
const ToastCtx = createContext<(msg: string, err?: boolean) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<{ id: number; msg: string; err: boolean }[]>([]);
  const push = useCallback((msg: string, err = false) => {
    const id = Date.now() + Math.random();
    // The same message twice in a row (a double click) is shown once.
    setList((l) => (l.some((t) => t.msg === msg && t.err === err) ? l : [...l, { id, msg, err }]));
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), err ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {list.map((t) => <div key={t.id} className={`toast${t.err ? ' err' : ''}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- date field ---------- */
/**
 * Every date in the app uses this. The browser's own date box lets a person type a 5 or 6 digit year
 * (22-02-222222); this one refuses anything that is not a four-digit year and keeps the date between 1900 and 2100.
 */
export function DateInput({ value, onChange, onBlur, min = '1900-01-01', max = '2100-12-31', ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'min' | 'max'> & { min?: string; max?: string }) {
  const good = String(value ?? '');
  const [text, setText] = useState(good);
  useEffect(() => setText(good), [good]);
  const inRange = (v: string) => v >= min && v <= max;
  return (
    <input
      {...rest}
      type="date"
      min={min}
      max={max}
      value={text}
      onChange={(e) => {
        const v = e.target.value;
        // Never more than a four-digit year.
        if (v !== '' && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && v <= '2100-12-31')) return;
        setText(v);
        // The form only ever hears about a date inside the allowed range. While typing 2025 the box passes through
        // 0002, 0020 and 0202; those stay in the box but are not handed on.
        if (v === '' || inRange(v)) onChange?.(e);
      }}
      onBlur={(e) => {
        // Leaving the box with a date outside the range puts back the last good one.
        if (text !== '' && !inRange(text)) setText(good);
        onBlur?.(e);
      }}
    />
  );
}

/* ---------- data loading ---------- */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) { setData(null); setLoading(false); return; }
    let live = true;
    setLoading(true);
    api<T>(path).then((d) => { if (live) { setData(d); setError(null); } }).catch((e) => { if (live) setError(errorMessage(e)); }).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [path, tick]);
  return { data, error, loading, reload: () => setTick((n) => n + 1) };
}

/** Runs an action, shows its failure as a toast, and tells the caller whether it worked. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, done?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (done) toast(done);
      return r;
    } catch (e) {
      toast(errorMessage(e), true);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}

/* ---------- layout bits ---------- */
export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="bar">
      <h1>{title}</h1>
      <span className="sp" />
      {children}
    </div>
  );
}

export function Stat({ label, value, warn, hero }: { label: string; value: ReactNode; warn?: boolean; hero?: boolean }) {
  return <div className={`stat${warn ? ' warn' : ''}${hero ? ' hero' : ''}`}><small>{label}</small><b>{value}</b></div>;
}

export function Loading({ error, loading, children }: { error: string | null; loading: boolean; children: ReactNode }) {
  if (error) return <div className="banner" role="alert">{error}</div>;
  if (loading) return <div className="empty" aria-busy="true">Loading…</div>;
  return <>{children}</>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Table({ head, children, empty }: { head: (string | { l: string; num?: boolean })[]; children: ReactNode; empty?: string }) {
  const has = Array.isArray(children) ? children.length > 0 : Boolean(children);
  if (!has && empty) return <Empty>{empty}</Empty>;
  return (
    <div className="tablewrap">
      <table>
        <thead><tr>{head.map((h, i) => typeof h === 'string' ? <th key={i}>{h}</th> : <th key={i} className={h.num ? 'num' : ''}>{h.l}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Row({ onOpen, children }: { onOpen?: () => void; children: ReactNode }) {
  if (!onOpen) return <tr>{children}</tr>;
  return <tr className="click" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}>{children}</tr>;
}

export function StateTag({ state }: { state: string }) {
  const label: Record<string, string> = { active: 'Active', expired: 'Expired', inactive: 'Inactive', new: 'No plan' };
  return <span className={`tag ${state}`}>{label[state] ?? state}</span>;
}

export function Tabs<T extends string>({ items, value, onChange }: { items: readonly T[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((t) => <button key={t} role="tab" aria-selected={t === value} onClick={() => onChange(t)}>{t}</button>)}
    </div>
  );
}

/* ---------- forms ---------- */
export function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span className="l">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Modal({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button.btn')?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); prev?.focus(); };
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <header><h2 id={id}>{title}</h2><button className="x" onClick={onClose} aria-label="Close">×</button></header>
        {children}
      </div>
    </div>
  );
}

export function Confirm({ title, message, action, danger, onYes, onClose }: { title: string; message: ReactNode; action: string; danger?: boolean; onYes: () => Promise<unknown> | void; onClose: () => void }) {
  const { run, busy } = useAction();
  return (
    <Modal title={title} onClose={onClose}>
      <div>{message}</div>
      <div className="bar">
        <span className="sp" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className={`btn ${danger ? 'danger' : 'p'}`} disabled={busy} onClick={async () => { await run(async () => { await onYes(); onClose(); }); }}>{action}</button>
      </div>
    </Modal>
  );
}

/** Type a name, phone or member ID; pick from the list. */
export interface MemberHit { id: string; memberCode: string; name: string; phone?: string; state: string; pendingPaise?: number; expiryDate?: string | null; trainerName?: string | null; packageName?: string | null; goal?: string | null; lastVisit?: string | null; hasWorkout?: boolean; hasDiet?: boolean; membershipId?: string | null; finalAmountPaise?: number | null; profileStatus?: string; trainerId?: string | null }

export function MemberPicker({ onPick, placeholder, autoFocus }: { onPick: (m: MemberHit) => void; placeholder?: string; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [hits, setHits] = useState<MemberHit[]>([]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (text.trim().length < 2) { setHits([]); setNote(''); return; }
    const t = setTimeout(() => {
      api<MemberHit[]>(`/members?limit=8&search=${encodeURIComponent(text.trim())}`).then((r) => { setHits(r); setOpen(true); setNote(r.length ? '' : 'No member found.'); }).catch((e) => setNote(errorMessage(e)));
    }, 200);
    return () => clearTimeout(t);
  }, [text]);
  const choose = (m: MemberHit) => { setOpen(false); setText(''); setHits([]); onPick(m); };
  return (
    <div className="pick">
      <input className="in" autoFocus={autoFocus} value={text} placeholder={placeholder ?? 'Name, phone or member ID'} aria-label="Find a member" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { e.preventDefault(); choose(hits[0]); } if (e.key === 'Escape') setOpen(false); }} />
      {open && hits.length > 0 && (
        <ul>
          {hits.map((m) => (
            <li key={m.id}><button type="button" onClick={() => choose(m)}><b>{m.memberCode}</b> {m.name}<StateTag state={m.state} /><small>{m.phone ?? ''}</small></button></li>
          ))}
        </ul>
      )}
      {note && <div className="hint ghost" style={{ marginTop: 4 }}>{note}</div>}
    </div>
  );
}

/** Rupee input that keeps what the person typed and gives paise to the caller. */
export function Money({ value, onChange, label, hint, max }: { value: string; onChange: (v: string) => void; label: string; hint?: string; max?: number }) {
  return (
    <Field label={label} hint={hint ?? (max !== undefined ? `Most you can enter: ${rupees(max)}` : undefined)}>
      <input inputMode="decimal" placeholder="0" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''))} />
    </Field>
  );
}

export { ApiError };
