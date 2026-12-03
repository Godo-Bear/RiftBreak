import { describe, expect, it } from 'vitest';
import { Accounts, MemoryKV } from '../src/server/accounts';

const mk = () => { const kv = new MemoryKV(); let t = 1_000_000; const a = new Accounts(kv, () => t, 1000); return { kv, a, adv: (ms: number) => { t += ms; } }; };
const call = (a: Accounts, method: string, path: string, body?: unknown, token?: string) =>
  a.handle({ method, path, auth: token ? `Bearer ${token}` : null, body: body === undefined ? '' : JSON.stringify(body), ip: '1.2.3.4' }) as Promise<{ status: number; body: any }>;

describe('accounts', () => {
  it('registers, signs in by email or username, and syncs progress', async () => {
    const { a, kv } = mk();
    const r = await call(a, 'POST', '/api/register', { email: 'Ava@Example.com', username: 'Ava_01', password: 'correct horse' });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ email: 'ava@example.com', username: 'Ava_01' });
    expect(r.body.token).toMatch(/^[0-9a-f]{64}$/);
    // no plaintext password or token is stored
    const dump = JSON.stringify(kv.data);
    expect(dump).not.toContain('correct horse');
    expect(dump).not.toContain(r.body.token);

    expect((await call(a, 'PUT', '/api/progress', { progress: { credits: 500, story: { '1-1': 3 } } }, r.body.token)).status).toBe(200);
    for (const login of ['ava@example.com', 'ava_01', 'AVA_01']) {
      const l = await call(a, 'POST', '/api/login', { login, password: 'correct horse' });
      expect(l.status, login).toBe(200);
      expect(l.body.progress).toEqual({ credits: 500, story: { '1-1': 3 } });
    }
    const me = await call(a, 'GET', '/api/me', undefined, r.body.token);
    expect(me.body.user.username).toBe('Ava_01');
  });

  it('rejects duplicates and invalid input', async () => {
    const { a } = mk();
    await call(a, 'POST', '/api/register', { email: 'a@b.co', username: 'neo', password: 'password1' });
    expect((await call(a, 'POST', '/api/register', { email: 'A@B.CO', username: 'other', password: 'password1' })).status).toBe(409);
    expect((await call(a, 'POST', '/api/register', { email: 'x@b.co', username: 'NEO', password: 'password1' })).status).toBe(409);
    expect((await call(a, 'POST', '/api/register', { email: 'nope', username: 'x1x', password: 'password1' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/register', { email: 'c@b.co', username: 'a b', password: 'password1' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/register', { email: 'c@b.co', username: 'cee', password: 'short' })).status).toBe(400);
    expect((await call(a, 'POST', '/api/register', 'garbage')).status).toBe(400);
    expect((await a.handle({ method: 'POST', path: '/api/login', auth: null, body: '{bad' })).status).toBe(400);
  });

  it('simultaneous sign-ups cannot claim the same username', async () => {
    const { a } = mk();
    const rs = await Promise.all([0, 1, 2].map((i) => call(a, 'POST', '/api/register', { email: `u${i}@b.co`, username: 'same', password: 'password1' })));
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
  });

  it('wrong passwords fail, repeated failures lock the account for a while', async () => {
    const { a, adv } = mk();
    await call(a, 'POST', '/api/register', { email: 'a@b.co', username: 'neo', password: 'password1' });
    expect((await call(a, 'POST', '/api/login', { login: 'neo', password: 'wrong-one' })).status).toBe(401);
    expect((await call(a, 'POST', '/api/login', { login: 'ghost', password: 'password1' })).status).toBe(401);
    for (let i = 0; i < 8; i++) await call(a, 'POST', '/api/login', { login: 'neo', password: 'wrong-one' });
    expect((await call(a, 'POST', '/api/login', { login: 'neo', password: 'password1' })).status).toBe(429);
    adv(6 * 60 * 1000);
    expect((await call(a, 'POST', '/api/login', { login: 'neo', password: 'password1' })).status).toBe(200);
  });

  it('tokens: logout revokes, expiry is enforced, progress needs a valid token and size limit', async () => {
    const { a, adv } = mk();
    const r = await call(a, 'POST', '/api/register', { email: 'a@b.co', username: 'neo', password: 'password1' });
    expect((await call(a, 'PUT', '/api/progress', { progress: { x: 1 } })).status).toBe(401);
    expect((await call(a, 'PUT', '/api/progress', { progress: { x: 'y'.repeat(70000) } }, r.body.token)).status).toBe(400);
    expect((await call(a, 'PUT', '/api/progress', { progress: [1] }, r.body.token)).status).toBe(400);
    await call(a, 'POST', '/api/logout', {}, r.body.token);
    expect((await call(a, 'GET', '/api/me', undefined, r.body.token)).status).toBe(401);
    const l = await call(a, 'POST', '/api/login', { login: 'neo', password: 'password1' });
    adv(61 * 24 * 3600 * 1000);
    expect((await call(a, 'GET', '/api/me', undefined, l.body.token)).status).toBe(401);
  });

  it('guest progress can be carried into a new account', async () => {
    const { a } = mk();
    const r = await call(a, 'POST', '/api/register', { email: 'a@b.co', username: 'neo', password: 'password1', progress: { credits: 42 } });
    expect(r.body.progress).toEqual({ credits: 42 });
  });
});
