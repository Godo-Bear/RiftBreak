/**
 * Player accounts: email + username + password, with server-side progress storage.
 * Transport- and storage-independent: the Node server backs it with a JSON file, the Cloudflare
 * Worker with Durable Object storage. Uses only WebCrypto, which both runtimes provide.
 *
 *   POST /api/register  {email, username, password}   -> {token, user, progress}
 *   POST /api/login     {login (email or username), password} -> {token, user, progress}
 *   GET  /api/me        (Authorization: Bearer <token>) -> {user, progress}
 *   PUT  /api/progress  {progress}                     -> {ok, savedAt}
 *   POST /api/logout                                   -> {ok}
 *
 * Passwords are hashed with PBKDF2-SHA256 (random 16-byte salt); session tokens are random 32-byte values
 * and only their SHA-256 hash is stored. There is no email service, so emails are not verified.
 */
export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface UserRecord {
  id: string;
  email: string;
  username: string;
  salt: string;
  hash: string;
  iterations: number;
  created: number;
  progress: unknown;
  savedAt: number;
}

export interface ApiRequest { method: string; path: string; auth: string | null; body: string; ip?: string }
export interface ApiResponse { status: number; body: unknown }

export const LIMITS = { email: 254, usernameMin: 3, usernameMax: 16, passwordMin: 8, passwordMax: 128, progressBytes: 64 * 1024, bodyBytes: 80 * 1024 };
const ITERATIONS = 100_000; // the Workers runtime caps PBKDF2 at 100k iterations
const SESSION_MS = 60 * 24 * 3600 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_RE = /^[A-Za-z0-9_-]+$/;

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function pbkdf2(password: string, saltHex: string, iterations: number) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

/** Constant-time string comparison (hex digests of equal length). */
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const publicUser = (u: UserRecord) => ({ id: u.id, email: u.email, username: u.username, created: u.created });
const err = (status: number, error: string): ApiResponse => ({ status, body: { error } });

export class Accounts {
  /** Failed logins per account/IP: lock for a while after too many. In memory only. */
  private fails = new Map<string, { n: number; until: number }>();
  private pending = new Set<string>();

  constructor(private kv: KV, private now: () => number = Date.now, private iterations = ITERATIONS) {}

  validate(email: string, username: string, password: string): string | null {
    if (typeof email !== 'string' || email.length > LIMITS.email || !EMAIL_RE.test(email)) return 'Enter a valid email address';
    if (typeof username !== 'string' || username.length < LIMITS.usernameMin || username.length > LIMITS.usernameMax || !USER_RE.test(username))
      return `Username must be ${LIMITS.usernameMin}-${LIMITS.usernameMax} letters, numbers, _ or -`;
    if (typeof password !== 'string' || password.length < LIMITS.passwordMin || password.length > LIMITS.passwordMax)
      return `Password must be ${LIMITS.passwordMin}-${LIMITS.passwordMax} characters`;
    return null;
  }

  async register(email: string, username: string, password: string, progress: unknown = null) {
    const bad = this.validate(email, username, password);
    if (bad) return err(400, bad);
    const em = email.trim().toLowerCase(), un = username.toLowerCase();
    if (await this.kv.get(`email:${em}`)) return err(409, 'An account with that email already exists');
    if (await this.kv.get(`name:${un}`)) return err(409, 'That username is taken');
    const prog = this.checkProgress(progress) ? progress : null;
    const salt = randomHex(16);
    const u: UserRecord = { id: randomHex(12), email: em, username, salt, hash: await pbkdf2(password, salt, this.iterations), iterations: this.iterations, created: this.now(), progress: prog, savedAt: prog ? this.now() : 0 };
    // reserve synchronously, then re-check after the slow hash, so simultaneous sign-ups cannot claim the same name
    if (this.pending.has(`e:${em}`) || this.pending.has(`n:${un}`)) return err(409, 'That username or email is being registered');
    this.pending.add(`e:${em}`); this.pending.add(`n:${un}`);
    try {
      if (await this.kv.get(`email:${em}`)) return err(409, 'An account with that email already exists');
      if (await this.kv.get(`name:${un}`)) return err(409, 'That username is taken');
      await this.kv.put(`user:${u.id}`, JSON.stringify(u));
      await this.kv.put(`email:${em}`, u.id);
      await this.kv.put(`name:${un}`, u.id);
    } finally { this.pending.delete(`e:${em}`); this.pending.delete(`n:${un}`); }
    return { status: 200, body: { token: await this.newSession(u.id), user: publicUser(u), progress: u.progress, savedAt: u.savedAt } };
  }

  async login(login: string, password: string, ip = '') {
    if (typeof login !== 'string' || typeof password !== 'string' || !login || password.length > LIMITS.passwordMax) return err(400, 'Enter your email or username and password');
    const key = login.trim().toLowerCase();
    for (const k of [`a:${key}`, `ip:${ip}`]) {
      const f = this.fails.get(k);
      if (f && f.until > this.now()) return err(429, 'Too many failed attempts. Try again in a few minutes.');
    }
    const id = await this.kv.get(key.includes('@') ? `email:${key}` : `name:${key}`);
    const u = id ? await this.user(id) : null;
    // hash even for unknown accounts so timing does not reveal which logins exist
    const h = await pbkdf2(password, u?.salt ?? '00'.repeat(16), u?.iterations ?? this.iterations);
    if (!u || !same(h, u.hash)) {
      this.fail(`a:${key}`, 8); if (ip) this.fail(`ip:${ip}`, 30);
      return err(401, 'Wrong email/username or password');
    }
    this.fails.delete(`a:${key}`);
    return { status: 200, body: { token: await this.newSession(u.id), user: publicUser(u), progress: u.progress, savedAt: u.savedAt } };
  }

  private fail(k: string, max: number) {
    const f = this.fails.get(k) ?? { n: 0, until: 0 };
    f.n++;
    if (f.n >= max) { f.until = this.now() + 5 * 60 * 1000; f.n = 0; }
    this.fails.set(k, f);
    if (this.fails.size > 10000) this.fails.clear();
  }

  private async newSession(uid: string) {
    const token = randomHex(32);
    await this.kv.put(`sess:${await sha256(token)}`, JSON.stringify({ uid, exp: this.now() + SESSION_MS }));
    return token;
  }

  private async user(id: string): Promise<UserRecord | null> {
    const s = await this.kv.get(`user:${id}`);
    return s ? (JSON.parse(s) as UserRecord) : null;
  }

  /** Resolve a bearer token to its user (null when missing, unknown or expired). */
  async authed(token: string | null): Promise<UserRecord | null> {
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
    const k = `sess:${await sha256(token)}`;
    const s = await this.kv.get(k);
    if (!s) return null;
    const { uid, exp } = JSON.parse(s) as { uid: string; exp: number };
    if (exp < this.now()) { await this.kv.delete(k); return null; }
    return this.user(uid);
  }

  async logout(token: string | null) {
    if (token && /^[0-9a-f]{64}$/.test(token)) await this.kv.delete(`sess:${await sha256(token)}`);
    return { status: 200, body: { ok: true } };
  }

  checkProgress(p: unknown) {
    return p !== null && typeof p === 'object' && !Array.isArray(p) && JSON.stringify(p).length <= LIMITS.progressBytes;
  }

  async saveProgress(token: string | null, progress: unknown) {
    const u = await this.authed(token);
    if (!u) return err(401, 'Not signed in');
    if (!this.checkProgress(progress)) return err(400, 'Invalid progress data');
    u.progress = progress; u.savedAt = this.now();
    await this.kv.put(`user:${u.id}`, JSON.stringify(u));
    return { status: 200, body: { ok: true, savedAt: u.savedAt } };
  }

  /** Route one /api request. */
  async handle(req: ApiRequest): Promise<ApiResponse> {
    try {
      if (req.body.length > LIMITS.bodyBytes) return err(413, 'Request too large');
      const token = req.auth?.startsWith('Bearer ') ? req.auth.slice(7).trim() : null;
      let b: Record<string, unknown> = {};
      if (req.body) { try { b = JSON.parse(req.body); } catch { return err(400, 'Malformed JSON'); } }
      if (!b || typeof b !== 'object') b = {};
      const route = `${req.method} ${req.path}`;
      switch (route) {
        case 'POST /api/register': return await this.register(b.email as string, b.username as string, b.password as string, b.progress);
        case 'POST /api/login': return await this.login(b.login as string, b.password as string, req.ip);
        case 'GET /api/me': {
          const u = await this.authed(token);
          return u ? { status: 200, body: { user: publicUser(u), progress: u.progress, savedAt: u.savedAt } } : err(401, 'Not signed in');
        }
        case 'PUT /api/progress': return await this.saveProgress(token, b.progress);
        case 'POST /api/logout': return await this.logout(token);
        default: return err(404, 'Not found');
      }
    } catch (e) {
      return err(500, 'Server error');
    }
  }
}

/** In-memory KV (tests), optionally persisted through `onChange`. */
export class MemoryKV implements KV {
  constructor(public data: Record<string, string> = {}, private onChange?: () => void) {}
  async get(k: string) { return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null; }
  async put(k: string, v: string) { this.data[k] = v; this.onChange?.(); }
  async delete(k: string) { delete this.data[k]; this.onChange?.(); }
}
