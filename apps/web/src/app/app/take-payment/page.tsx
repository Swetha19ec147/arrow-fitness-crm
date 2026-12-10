'use client';

import { useState } from 'react';
import { PaymentModal } from '@/components/parts';
import { MemberPicker, PageHead, type MemberHit } from '@/components/ui';
import { rupees } from '@/lib/format';

export default function TakePayment() {
  const [m, setM] = useState<MemberHit | null>(null);
  return (
    <div className="pane">
      <PageHead title="Take payment" />
      <div className="card"><small>Find the member</small><MemberPicker onPick={setM} autoFocus /></div>
      {m && (
        <>
          <div className="banner warn">{m.name} · {m.memberCode}{m.pendingPaise ? ` · pending ${rupees(m.pendingPaise)}` : ''}</div>
          <PaymentModal member={m} onClose={() => setM(null)} />
        </>
      )}
    </div>
  );
}
