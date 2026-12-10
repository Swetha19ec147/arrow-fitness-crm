'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Toasts } from '@/components/ui';
import { ROLE_LABEL, ROLE_PAGE, type Role } from '@/lib/format';
import { useSession } from '@/lib/session';

type Item = [label: string, href: string];
const NAV: Record<Role, Item[]> = {
  owner: [
    ['Dashboard', '/app'], ['Members', '/app/members'], ['Memberships', '/app/memberships'], ['Trainers', '/app/trainers'], ['Trainer assignment', '/app/assignment'],
    ['Payments', '/app/payments'], ['Products & stock', '/app/products'], ['Attendance', '/app/attendance'], ['Workout plans', '/app/plans/workout'], ['Diet plans', '/app/plans/diet'],
    ['Progress', '/app/plans/progress'], ['Inquiries', '/app/inquiries'], ['WhatsApp reminders', '/app/reminders'], ['Staff', '/app/staff'], ['Reports', '/app/reports'], ['Settings', '/app/settings'],
  ],
  reception: [
    ['Front desk', '/app'], ['New member', '/app/new-member'], ['Members', '/app/members'], ['Take payment', '/app/take-payment'], ['Sell products', '/app/sell'], ['Inquiries', '/app/inquiries'],
  ],
  trainer: [
    ['Dashboard', '/app'], ['My members', '/app/members'], ['Workout plans', '/app/plans/workout'], ['Diet plans', '/app/plans/diet'], ['Goals', '/app/plans/goals'],
    ['Progress', '/app/plans/progress'], ['Attendance', '/app/attendance'], ['Follow-ups', '/app/follow-ups'], ['My profile', '/app/profile'],
  ],
  client: [['My gym', '/app'], ['My trainer', '/app/my-trainer'], ['My profile', '/app/profile']],
};

/** The only pages a member can open. */
const MEMBER_PATHS = ['/app/my-trainer', '/app/profile'];
const memberMayOpen = (path: string) => path === '/app' || MEMBER_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { me, loading, signOut } = useSession();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => { if (!loading && !me) router.replace('/login'); }, [me, loading, router]);
  // A member has two pages only; anything else in the address bar goes back to their own page.
  useEffect(() => { if (me?.user.role === 'client' && !memberMayOpen(path)) router.replace('/app'); }, [me, path, router]);
  useEffect(() => { if (me) document.title = `${ROLE_PAGE[me.user.role]} · ${me.business.name}`; }, [me]);
  if (loading || !me) return <div className="empty" style={{ margin: 40 }} aria-busy="true">Loading…</div>;
  // Do not even start a staff page for a member (it would only ask the server and be refused).
  const memberOffPage = me.user.role === 'client' && !memberMayOpen(path);

  const role = me.user.role;
  const items = NAV[role];
  const current = items.filter(([, h]) => (h === '/app' ? path === '/app' : path === h || path.startsWith(`${h}/`))).sort((a, b) => b[1].length - a[1].length)[0]?.[0];

  return (
    <Toasts>
      <div className="frame">
        <aside className="side">
          <div className="logo">Arrow <b>Fitness</b></div>
          <div className="who">
            <span className="nm">{me.user.name}</span>
            <span className="em">{me.user.email}</span>
            <span className={`rolebadge ${role}`} data-testid="role-badge">{ROLE_LABEL[role]}</span>
          </div>
          <nav className="nav" aria-label="Main menu">
            {items.map(([label, href]) => (
              <Link key={href} href={href} aria-current={label === current ? 'page' : undefined}>{label}</Link>
            ))}
          </nav>
          <div className="out">
            <button className="btn sm" onClick={() => { signOut(); router.replace('/login'); }}>Sign out</button>
          </div>
        </aside>
        <main className="main">
          {memberOffPage ? null : children}
        </main>
      </div>
    </Toasts>
  );
}
