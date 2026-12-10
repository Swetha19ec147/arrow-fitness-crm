'use client';

import { PasswordForm } from '@/components/parts';
import { PageHead } from '@/components/ui';
import { ROLE_LABEL, ROLE_PAGE } from '@/lib/format';
import { useSession } from '@/lib/session';

export default function Profile() {
  const { me } = useSession();
  const u = me!.user;
  return (
    <div className="pane">
      <PageHead title="My profile" />
      <div className="card">
        <div className="form">
          <div><small className="lab">Name</small>{u.name}</div>
          <div><small className="lab">Email (your login)</small>{u.email}</div>
          <div><small className="lab">Account type</small><span className={`rolebadge ${u.role}`} style={{ marginTop: 0 }}>{ROLE_LABEL[u.role]}</span></div>
          <div><small className="lab">You are on</small>{ROLE_PAGE[u.role]} · {me!.business.name}</div>
        </div>
      </div>
      <div className="card pane"><h3>Change my password</h3><PasswordForm /></div>
    </div>
  );
}
