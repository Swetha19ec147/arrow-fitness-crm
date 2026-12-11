'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { CommandPalette } from '@/components/palette';
import { Toasts } from '@/components/ui';
import { ROLE_LABEL, ROLE_PAGE, type Role } from '@/lib/format';
import { useSession } from '@/lib/session';

type Item = [label: string, href: string];
type Group = { name?: string; items: Item[] };
const NAV: Record<Role, Group[]> = {
  owner: [
    { items: [['Dashboard', '/app']] },
    { name: 'People', items: [['Members', '/app/members'], ['Memberships', '/app/memberships'], ['Trainers', '/app/trainers'], ['Trainer assignment', '/app/assignment']] },
    { name: 'Money', items: [['Payments', '/app/payments'], ['Products & stock', '/app/products']] },
    { name: 'Training', items: [['Attendance', '/app/attendance'], ['Workout plans', '/app/plans/workout'], ['Diet plans', '/app/plans/diet'], ['Progress', '/app/plans/progress']] },
    { name: 'Growth', items: [['Renewals', '/app/renewals'], ['Inquiries', '/app/inquiries'], ['WhatsApp reminders', '/app/reminders']] },
    { name: 'Admin', items: [['Staff', '/app/staff'], ['Reports', '/app/reports'], ['Settings', '/app/settings']] },
  ],
  reception: [
    { items: [['Front desk', '/app'], ['New member', '/app/new-member'], ['Members', '/app/members'], ['Take payment', '/app/take-payment'], ['Sell products', '/app/sell'], ['Renewals', '/app/renewals'], ['Inquiries', '/app/inquiries']] },
  ],
  trainer: [
    { items: [['Dashboard', '/app'], ['My members', '/app/members'], ['Workout plans', '/app/plans/workout'], ['Diet plans', '/app/plans/diet'], ['Goals', '/app/plans/goals'],
      ['Progress', '/app/plans/progress'], ['Attendance', '/app/attendance'], ['Follow-ups', '/app/follow-ups'], ['My profile', '/app/profile']] },
  ],
  client: [{ items: [['My gym', '/app'], ['My trainer', '/app/my-trainer'], ['My profile', '/app/profile']] }],
};

/** The only pages a member can open. */
const MEMBER_PATHS = ['/app/my-trainer', '/app/profile'];
const memberMayOpen = (path: string) => path === '/app' || MEMBER_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { me, loading, signOut } = useSession();
  const router = useRouter();
  const path = usePathname();
  const [palette, setPalette] = useState(false);
  useEffect(() => { if (!loading && !me) router.replace('/login'); }, [me, loading, router]);
  // A member has two pages only; anything else in the address bar goes back to their own page.
  useEffect(() => { if (me?.user.role === 'client' && !memberMayOpen(path)) router.replace('/app'); }, [me, path, router]);
  useEffect(() => { if (me) document.title = `${ROLE_PAGE[me.user.role]} · ${me.business.name}`; }, [me]);
  // Ctrl/Cmd+K opens search from anywhere; "/" does too when you are not typing in a box.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '') || (e.target as HTMLElement)?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); }
      else if (e.key === '/' && !typing) { e.preventDefault(); setPalette(true); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const role = me?.user.role;
  const groups = useMemo(() => (role ? NAV[role] : []), [role]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  if (loading || !me || !role) return <div className="empty" style={{ margin: 40 }} aria-busy="true">Loading…</div>;
  // Do not even start a staff page for a member (it would only ask the server and be refused).
  const memberOffPage = role === 'client' && !memberMayOpen(path);

  const current = flat.filter(([, h]) => (h === '/app' ? path === '/app' : path === h || path.startsWith(`${h}/`))).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
  const initial = me.user.name.trim().charAt(0).toUpperCase() || '?';
  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

  return (
    <Toasts>
      <div className="frame">
        <aside className="side">
          <div className="logo"><i>A</i><span>Arrow <b>Fitness</b></span></div>
          <nav className="nav" aria-label="Main menu">
            {groups.map((g, gi) => (
              <div key={gi} style={{ display: 'contents' }}>
                {g.name && <div className="ng">{g.name}</div>}
                {g.items.map(([label, href]) => (
                  <Link key={href} href={href} aria-current={label === current ? 'page' : undefined}>{label}</Link>
                ))}
              </div>
            ))}
          </nav>
          <div className="foot">
            <div className="who">
              <span className="av" aria-hidden>{initial}</span>
              <span className="tx">
                <span className="nm">{me.user.name}</span>
                <span className="em">{me.user.email}</span>
              </span>
            </div>
            <div className="out">
              <span className={`rolebadge ${role}`} data-testid="role-badge">{ROLE_LABEL[role]}</span>
              <span style={{ flex: 1 }} />
              <button className="btn sm" onClick={() => { signOut(); router.replace('/login'); }}>Sign out</button>
            </div>
          </div>
        </aside>
        <div className="col">
          <header className="top">
            <div className="crumb">{me.business.name} <span aria-hidden>/</span> <b>{current ?? ''}</b></div>
            <span className="sp" />
            <button className="sbtn" onClick={() => setPalette(true)} aria-label="Search" aria-keyshortcuts="Control+K">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <span>{role === 'client' ? 'Search' : 'Search members or pages'}</span>
              <kbd>{isMac ? '⌘' : 'Ctrl'} K</kbd>
            </button>
          </header>
          <main className="main">
            {memberOffPage ? null : children}
          </main>
        </div>
      </div>
      {palette && <CommandPalette links={flat.map(([label, href]) => ({ label, href }))} members={role !== 'client'} onClose={() => setPalette(false)} />}
    </Toasts>
  );
}
