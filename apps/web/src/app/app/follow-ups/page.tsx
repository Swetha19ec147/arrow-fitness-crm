'use client';

import { useRouter } from 'next/navigation';
import { Loading, PageHead, Row, Table, useApi } from '@/components/ui';

export default function FollowUps() {
  const { data, error, loading } = useApi<{ followups: { id: string; name: string; memberCode: string; why: string }[] }>('/trainer/dashboard');
  const router = useRouter();
  return (
    <div className="pane">
      <PageHead title="Follow-ups" />
      <div className="note ok">Active members of yours with no assessment recorded in the last 30 days.</div>
      <Loading error={error} loading={loading}>
        <Table empty="No follow-ups due. Everyone has a recent assessment." head={['Member', 'Why', '']}>
          {data?.followups.map((f) => (
            <Row key={f.id} onOpen={() => router.push(`/app/members/${f.id}`)}><td><b>{f.memberCode}</b> {f.name}</td><td>{f.why}</td><td className="act"><button className="btn sm p">Open</button></td></Row>
          ))}
        </Table>
      </Loading>
    </div>
  );
}
