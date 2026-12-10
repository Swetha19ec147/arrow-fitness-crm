'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { DietPanel, GoalsPanel, ProgressPanel, WorkoutPanel } from '@/components/plans';
import { MemberPicker, PageHead, type MemberHit } from '@/components/ui';
import { useSession } from '@/lib/session';

const TITLES: Record<string, string> = { workout: 'Workout plans', diet: 'Diet plans', goals: 'Goals', progress: 'Progress' };

export default function PlansPage() {
  const { kind } = useParams<{ kind: string }>();
  const { me } = useSession();
  const [m, setM] = useState<MemberHit | null>(null);
  const canEdit = me!.user.role !== 'reception';
  return (
    <div className="pane">
      <PageHead title={TITLES[kind] ?? 'Plans'} />
      <div className="card">
        <small>{me!.user.role === 'trainer' ? 'Choose one of your members' : 'Choose a member'}</small>
        <MemberPicker onPick={setM} autoFocus />
      </div>
      {m && (
        <div className="pane" key={m.id}>
          <div className="bar"><h2>{m.name}</h2><b>{m.memberCode}</b></div>
          {kind === 'workout' && <WorkoutPanel memberId={m.id} canEdit={canEdit} />}
          {kind === 'diet' && <DietPanel memberId={m.id} canEdit={canEdit} />}
          {kind === 'goals' && <GoalsPanel memberId={m.id} canEdit={canEdit} />}
          {kind === 'progress' && <ProgressPanel memberId={m.id} canEdit={canEdit} />}
        </div>
      )}
    </div>
  );
}
