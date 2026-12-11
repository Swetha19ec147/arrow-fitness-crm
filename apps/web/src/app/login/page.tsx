'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import SignIn from '@/components/sign-in/SignIn';
import { errorMessage } from '@/lib/format';
import { useSession } from '@/lib/session';

export default function Login() {
  const { me, loading, signIn } = useSession();
  const router = useRouter();
  useEffect(() => { if (!loading && me) router.replace('/app'); }, [me, loading, router]);

  return (
    <SignIn
      brand="Arrow Fitness"
      onSubmit={async ({ email, password, remember }) => {
        try {
          await signIn(email, password, remember);
        } catch (x) {
          throw new Error(errorMessage(x));
        }
        router.replace('/app');
      }}
    />
  );
}
