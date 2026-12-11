'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';
import type { Role } from './format';

export interface Me {
  user: { id: string; name: string; email: string; role: Role };
  business: { name: string; phone: string | null; city: string | null; settings: { receptionCanAssign?: boolean } };
}

interface Session {
  me: Me | null;
  loading: boolean;
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  signOut: () => void;
  refresh: () => Promise<void>;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) { setMe(null); setLoading(false); return; }
    try { setMe(await api<Me>('/me')); } catch { setMe(null); }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const out = () => setMe(null);
    window.addEventListener('arrow:signed-out', out);
    return () => window.removeEventListener('arrow:signed-out', out);
  }, [refresh]);

  const signIn = useCallback(async (email: string, password: string, remember = true) => {
    const r = await api<{ token: string }>('/auth/login', { body: { email, password } });
    setToken(r.token, remember);
    await refresh();
  }, [refresh]);

  const signOut = useCallback(() => { setToken(null); setMe(null); }, []);

  return <Ctx.Provider value={{ me, loading, signIn, signOut, refresh }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}
