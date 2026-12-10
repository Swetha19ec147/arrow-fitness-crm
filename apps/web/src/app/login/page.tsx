'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { errorMessage } from '@/lib/format';
import { useSession } from '@/lib/session';

export default function Login() {
  const { me, loading, signIn } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!loading && me) router.replace('/app'); }, [me, loading, router]);

  return (
    <main className="login">
      <div className="art" role="img" aria-label="">
        <h1>Arrow <b>Fitness</b></h1>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setErr('');
          try { await signIn(email.trim(), password); router.replace('/app'); } catch (x) { setErr(errorMessage(x)); } finally { setBusy(false); }
        }}
      >
        <h2>Sign in</h2>
        <p style={{ margin: 0, color: 'var(--mid)' }}>Owner, reception and trainer logins all sign in here. Your menu shows which account you are using.</p>
        {err && <div className="banner" role="alert">{err}</div>}
        <label className="field"><span className="l">Email</span><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span className="l">Password</span><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="btn p" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="hint ghost" style={{ margin: 0, fontSize: 13 }}>Forgot your password? Ask the owner to reset it from Staff.</p>
      </form>
    </main>
  );
}
