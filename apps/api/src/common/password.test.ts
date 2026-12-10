import { describe, expect, it } from 'vitest';
import { hashPassword, passwordProblem, signToken, verifyPassword, verifyToken } from './password';

const SECRET = 'x'.repeat(40);

describe('passwords', () => {
  it('accepts the right password and refuses a wrong one', async () => {
    const h = await hashPassword('Gym-owner-2026');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('Gym-owner-2026', h)).toBe(true);
    expect(await verifyPassword('gym-owner-2026', h)).toBe(false);
  });
  it('salts every hash', async () => {
    expect(await hashPassword('same-pass-1234')).not.toBe(await hashPassword('same-pass-1234'));
  });
  it('rejects a damaged stored hash', async () => {
    expect(await verifyPassword('abc', 'nonsense')).toBe(false);
  });
  it('asks for a reasonable password', () => {
    expect(passwordProblem('short1')).toMatch(/10/);
    expect(passwordProblem('onlyletterslong')).toMatch(/number/);
    expect(passwordProblem('Letters12345')).toBeNull();
  });
});

describe('login tokens', () => {
  it('round-trips', () => {
    const t = signToken(SECRET, { sub: 'u1', tv: 2 }, 60);
    expect(verifyToken(SECRET, t)).toMatchObject({ sub: 'u1', tv: 2 });
  });
  it('refuses a different secret, a changed body, and an expired token', () => {
    const t = signToken(SECRET, { sub: 'u1', tv: 0 }, 60);
    expect(verifyToken('y'.repeat(40), t)).toBeNull();
    const [h, , s] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'owner', tv: 0, exp: 9999999999 })).toString('base64url');
    expect(verifyToken(SECRET, `${h}.${forged}.${s}`)).toBeNull();
    expect(verifyToken(SECRET, t, Date.now() + 120_000)).toBeNull();
  });
  it('refuses the "none" algorithm and junk', () => {
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"u","tv":0,"exp":9999999999}').toString('base64url')}.`;
    expect(verifyToken(SECRET, none)).toBeNull();
    expect(verifyToken(SECRET, 'a.b')).toBeNull();
    expect(verifyToken('short', 'a.b.c')).toBeNull();
  });
});
