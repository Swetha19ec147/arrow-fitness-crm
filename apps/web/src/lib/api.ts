'use client';

/** The one place the web app talks to the Arrow Fitness API. The sign-in token lives in this browser only. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4102/api/v1';
const TOKEN_KEY = 'arrow.token';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly data: Record<string, unknown> = {}) {
    super(message);
  }
}

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY); } catch { return null; }
};
/** remember: true keeps the sign-in after the browser closes, false only for this tab. Left out, it keeps whichever the person chose at sign-in. */
export const setToken = (t: string | null, remember?: boolean) => {
  try {
    const keepLocal = remember ?? localStorage.getItem(TOKEN_KEY) !== null;
    localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY);
    if (t) (keepLocal ? localStorage : sessionStorage).setItem(TOKEN_KEY, t);
  } catch { /* private mode: stays signed in for this tab only */ }
};

type Options = { method?: string; body?: unknown };

export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method: options.method ?? (body ? 'POST' : 'GET'), headers, body });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the Arrow Fitness server. Check the connection and try again.');
  }
  const ct = res.headers.get('content-type') ?? '';
  const json = ct.includes('json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const j = (typeof json === 'object' ? json : {}) as Record<string, unknown>;
    // A rejected token means the session ended (password changed, account removed): go back to sign in.
    if (res.status === 401 && path !== '/auth/login' && typeof window !== 'undefined') {
      setToken(null);
      window.dispatchEvent(new Event('arrow:signed-out'));
    }
    throw new ApiError(res.status, String(j.code ?? 'ERROR'), String(j.message ?? 'Something went wrong. Please try again.'), j);
  }
  return json as T;
}

/** Downloads a file (CSV) with the sign-in token. */
export async function download(path: string, fileName: string) {
  const res = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${getToken() ?? ''}` } });
  if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD', 'The download failed. Please try again.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
