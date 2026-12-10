export const rupees = (paise: number | string | null | undefined) =>
  paise === null || paise === undefined ? '—' : `₹${(Number(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** "2026-12-31" or an ISO time to "31-12-2026". */
export const dmy = (d: string | null | undefined) => {
  if (!d) return '—';
  const s = String(d).slice(0, 10);
  const [y, m, day] = s.split('-');
  return y && m && day ? `${day}-${m}-${y}` : s;
};
export const hm = (d: string | null | undefined) => (d ? new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
export const todayISO = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
/** Rupee text typed by a person ("1,500.50") to paise, or null if it is not a number. */
export const toPaise = (v: string) => {
  const n = Number(v.replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
export const METHODS = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank_transfer', 'Bank transfer']] as const;
export const methodLabel = (m: string) => METHODS.find((x) => x[0] === m)?.[1] ?? m;
export const minutes = (m: number | null) => (m === null || m === undefined ? 'inside' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} m`);

export type Role = 'owner' | 'reception' | 'trainer' | 'client';
/** The plain name shown to staff, so nobody has to guess which kind of login they are in. */
export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner account', reception: 'Reception account', trainer: 'Trainer account', client: 'Member account' };
export const ROLE_PAGE: Record<Role, string> = { owner: 'Owner page', reception: 'Reception page', trainer: 'Trainer page', client: 'Member page' };
