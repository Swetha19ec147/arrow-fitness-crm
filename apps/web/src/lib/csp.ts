/**
 * Content Security Policy: tells the browser which addresses a page may load code from or talk to, so a script injected by an
 * attacker (cross-site scripting) cannot run or send gym data anywhere else.
 *
 * Scripts: only the ones carrying this request's one-time `nonce` (Next.js adds it to its own scripts), and the scripts those
 * load ('strict-dynamic'). Styles allow inline `style=""` because React sets them on many elements; styles cannot run code.
 * The only place the browser may send data to is this site and the gym's own API.
 */

export interface CspOptions {
  nonce: string;
  /** `next dev` needs eval for hot reload and talks to localhost. */
  dev: boolean;
  /** Where the web app calls the API (NEXT_PUBLIC_API_URL). */
  apiUrl: string | undefined;
}

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function buildCsp({ nonce, dev, apiUrl }: CspOptions): string {
  const api = originOf(apiUrl);
  const connect = ["'self'", ...(api ? [api] : [])];
  if (dev) connect.push('http://localhost:*', 'ws://localhost:*', 'http://127.0.0.1:*');

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    // The fonts are bundled by next/font and served from our own domain.
    'font-src': ["'self'"],
    'connect-src': connect,
    'frame-src': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'manifest-src': ["'self'"],
  };
  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(' ')}`);
  if (!dev) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}
