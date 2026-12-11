'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { inter, serif } from '@/lib/fonts';

export type SignInValues = { email: string; password: string; remember: boolean };

export type SignInProps = {
  /** Name shown top left. */
  brand: string;
  /** Called with the form values. Throw an Error to show its message under the button. */
  onSubmit: (values: SignInValues) => Promise<void>;
  title?: string;
  subtitle?: string;
  /** Shown when "Forgot password?" is opened. */
  forgotHelp?: string;
  emailPlaceholder?: string;
  footer?: string;
  defaultRemember?: boolean;
};

/** Bubbles per depth layer: left %, size px, rise seconds, start delay s, blur px, opacity. */
const LAYERS: [number, number, number, number, number, number][][] = [
  [[6, 22, 44, -12, 1.5, 0.8], [18, 36, 52, -30, 1.5, 0.7], [29, 14, 40, -5, 1, 0.9], [61, 28, 48, -22, 1.5, 0.75], [72, 18, 42, -36, 1, 0.85], [84, 40, 56, -18, 2, 0.65], [93, 16, 38, -9, 1, 0.9]],
  [[12, 70, 34, -14, 0, 0.95], [33, 52, 30, -26, 0, 0.9], [56, 90, 38, -6, 0, 0.9], [79, 64, 32, -20, 0, 0.95]],
  [[-5, 300, 66, -28, 5, 0.55], [86, 250, 60, -8, 4, 0.5], [70, 170, 62, -44, 3, 0.5]],
];
const SHIFT = [10, 26, 54]; // px the three depths move against the pointer

/** Fixed pseudo-random specks, so the server and the browser draw the same page. */
function dust(seed: number, n: number) {
  let a = seed;
  const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return Array.from({ length: n }, () => `radial-gradient(circle at ${(rnd() * 96 + 2).toFixed(0)}% ${(rnd() * 96 + 2).toFixed(0)}%,rgba(255,235,215,${(rnd() * 0.5 + 0.35).toFixed(2)}) 0 ${(rnd() * 0.8 + 0.8).toFixed(1)}px,transparent ${(rnd() * 1 + 1.9).toFixed(1)}px)`).join(',');
}
const DUST_A = dust(7, 26);

const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function SignIn({
  brand, onSubmit, title = 'Sign in', subtitle = 'Use the email your gym registered you with.',
  forgotHelp = 'Staff: ask the owner to reset it from Staff. Members: ask reception.',
  emailPlaceholder = 'you@gym.example', footer = 'Private to this gym.', defaultRemember = true,
}: SignInProps) {
  const id = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(defaultRemember);
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [help, setHelp] = useState(false);
  const [touched, setTouched] = useState({ email: false, password: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [still, setStill] = useState(false);
  const [m, setM] = useState({ x: 0, y: 0 });
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setStill(true); }, []);

  const emailErr = !touched.email ? '' : !email.trim() ? 'Enter your email.' : !EMAIL_OK.test(email.trim()) ? 'That email is missing an @ or a domain.' : '';
  const pwErr = !touched.password ? '' : !password ? 'Enter your password.' : '';
  const tr = (k: number) => `translate3d(${(-m.x * k).toFixed(1)}px,${(-m.y * k * 0.7).toFixed(1)}px,0)`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || done) return;
    setTouched({ email: true, password: true });
    if (!EMAIL_OK.test(email.trim())) { emailRef.current?.focus(); return; }
    if (!password) return;
    setBusy(true); setErr('');
    try {
      await onSubmit({ email: email.trim(), password, remember });
      if (live.current) setDone(true);
    } catch (x) {
      if (live.current) setErr(x instanceof Error && x.message ? x.message : 'Sign in failed. Try again.');
    } finally {
      if (live.current) setBusy(false);
    }
  }

  return (
    <main
      className={`wb ${inter.variable} ${serif.variable}${still ? ' wb-still' : ''}`}
      onMouseMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setM({ x: (e.clientX - b.left) / b.width - 0.5, y: (e.clientY - b.top) / b.height - 0.5 }); }}
    >
      <div aria-hidden className="wb-rays" />
      <div aria-hidden className="wb-dust" style={{ background: DUST_A }} />
      {LAYERS.map((layer, li) => (
        <div aria-hidden className="wb-lay" key={li} style={{ transform: tr(SHIFT[li]) }}>
          {layer.map(([left, size, dur, delay, blur, op], i) => (
            <div className="wb-b" key={i} style={{ left: `${left}%`, width: size, height: size, animationDuration: `${dur}s`, animationDelay: `${delay}s`, filter: `blur(${blur}px)`, opacity: op }} />
          ))}
        </div>
      ))}
      <div aria-hidden className="wb-vig" />
      <div className="wb-top"><span className="wb-brand"><i aria-hidden>{brand.charAt(0)}</i>{brand}</span></div>
      <div className="wb-wrap">
        <form className="wb-card" onSubmit={submit} noValidate aria-busy={busy}>
          <div>
            <h1>{title}</h1>
            <p className="wb-sub">{subtitle}</p>
          </div>
          <div className="wb-f">
            <label htmlFor={`${id}-em`}>Email</label>
            <input
              id={`${id}-em`} ref={emailRef} className="wb-fld" type="email" name="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false}
              placeholder={emailPlaceholder} autoFocus value={email} disabled={busy}
              aria-invalid={!!emailErr} aria-describedby={emailErr ? `${id}-em-e` : undefined}
              onChange={(e) => { setEmail(e.target.value); if (err) setErr(''); }} onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            />
            {emailErr && <small id={`${id}-em-e`} className="wb-bad">{emailErr}</small>}
          </div>
          <div className="wb-f">
            <div className="wb-row">
              <label htmlFor={`${id}-pw`}>Password</label>
              <button type="button" className="wb-eye" aria-pressed={show} onClick={() => setShow((v) => !v)}>{show ? 'Hide' : 'Show'}</button>
            </div>
            <input
              id={`${id}-pw`} className="wb-fld" type={show ? 'text' : 'password'} name="password" autoComplete="current-password"
              value={password} disabled={busy} aria-invalid={!!pwErr} aria-describedby={pwErr ? `${id}-pw-e` : caps ? `${id}-pw-c` : undefined}
              onChange={(e) => { setPassword(e.target.value); if (err) setErr(''); }} onBlur={() => { setTouched((t) => ({ ...t, password: true })); setCaps(false); }}
              onKeyUp={(e) => setCaps(e.getModifierState('CapsLock'))}
            />
            {pwErr && <small id={`${id}-pw-e`} className="wb-bad">{pwErr}</small>}
            {!pwErr && caps && <small id={`${id}-pw-c`} role="status" className="wb-note">Caps Lock is on.</small>}
          </div>
          <div className="wb-row wb-opt">
            <label className="wb-chk"><input type="checkbox" checked={remember} disabled={busy} onChange={(e) => setRemember(e.target.checked)} />Keep me signed in</label>
            <button type="button" className="wb-a" aria-expanded={help} onClick={() => setHelp((v) => !v)}>Forgot password?</button>
          </div>
          {help && <p className="wb-help" role="note">{forgotHelp}</p>}
          <button type="submit" className="wb-cta" disabled={busy || done}>{busy ? 'Signing in…' : done ? 'Signed in' : 'Sign in'}</button>
          <p className="wb-status" role={err ? 'alert' : 'status'}>{err || (done ? 'Signed in. Opening your dashboard…' : '')}</p>
        </form>
      </div>
      <div className="wb-foot">
        <span>{brand} CRM. {footer}</span>
        <button type="button" aria-pressed={still} onClick={() => setStill((v) => !v)}>{still ? 'Play motion' : 'Pause motion'}</button>
      </div>
    </main>
  );
}
