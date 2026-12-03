import type { Profile, Progress } from './progress';

/**
 * Client side of player accounts. Progress always lives in localStorage too (so offline play works);
 * when signed in, every save is uploaded (debounced) and the account copy is loaded on sign-in.
 *  - Guest progress is set aside while signed in and restored on sign-out.
 *  - A brand-new account starts from the guest's progress; signing in to an existing account with no saved
 *    progress uploads the local progress.
 *  - Unsent changes are flagged (rb_dirty) and uploaded on the next start instead of being overwritten.
 */
export interface AccountUser { id: string; email: string; username: string; created: number }
type Status = 'guest' | 'synced' | 'saving' | 'offline';

const TOKEN = 'rb_session', USER = 'rb_account', GUEST = 'rb_profile_guest', DIRTY = 'rb_dirty';

/** Same origin as the page, except the Vite dev server (talks to the Node server on :8787) and ?server=. */
export function apiBase(): string {
  const q = new URLSearchParams(location.search).get('server');
  const proto = location.protocol === 'https:' ? 'https' : 'http';
  if (q) return q.startsWith('http') ? q.replace(/\/$/, '') : q.startsWith('ws') ? q.replace(/^ws/, 'http').replace(/\/ws$/, '') : `${proto}://${q}`;
  if (location.port === '5173' || location.port === '4173') return `${proto}://${location.hostname}:8787`;
  return '';
}

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export class Account {
  user: AccountUser | null = null;
  status: Status = 'guest';
  lastError = '';
  onChange: (() => void) | null = null;
  private token: string | null = ls.get(TOKEN);
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private progress: Progress) {
    try { this.user = JSON.parse(ls.get(USER) ?? 'null'); } catch { this.user = null; }
    if (!this.token) this.user = null;
    if (this.user) this.status = 'offline';
    progress.onSave = (p) => this.queueSave(p);
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.flush(true); });
  }

  get signedIn() { return !!this.user; }

  private async api(method: string, path: string, body?: unknown, keepalive = false): Promise<{ status: number; data: any }> {
    const res = await fetch(`${apiBase()}${path}`, {
      method, keepalive,
      headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data: any = {};
    try { data = await res.json(); } catch { /* empty */ }
    return { status: res.status, data };
  }

  private set(s: Status) { this.status = s; this.onChange?.(); }

  /** On start: refresh the signed-in user and reconcile progress with the server. */
  async resume() {
    if (!this.token) return;
    try {
      const r = await this.api('GET', '/api/me');
      if (r.status === 401) { this.dropSession(); return; }
      if (r.status !== 200) { this.set('offline'); return; }
      this.adopt(r.data.user);
      if (ls.get(DIRTY) || !r.data.progress) await this.flush();
      else { this.progress.replace(r.data.progress); this.set('synced'); }
    } catch { this.set('offline'); }
  }

  async register(email: string, username: string, password: string): Promise<string | null> {
    try {
      const guest = this.progress.isFresh ? undefined : this.progress.p;
      const r = await this.api('POST', '/api/register', { email, username, password, progress: guest });
      if (r.status !== 200) return r.data.error ?? `Sign-up failed (${r.status})`;
      this.begin(r.data);
      return null;
    } catch { return 'Account server not reachable'; }
  }

  async login(login: string, password: string): Promise<string | null> {
    try {
      const r = await this.api('POST', '/api/login', { login, password });
      if (r.status !== 200) return r.data.error ?? `Sign-in failed (${r.status})`;
      const hadServerProgress = !!r.data.progress;
      this.begin(r.data);
      if (!hadServerProgress) await this.flush(); // empty account: keep what this device has
      return null;
    } catch { return 'Account server not reachable'; }
  }

  async logout() {
    await this.flush();
    try { await this.api('POST', '/api/logout', {}); } catch { /* the token expires anyway */ }
    this.dropSession();
  }

  private begin(d: { token: string; user: AccountUser; progress: unknown }) {
    if (!this.user) ls.set(GUEST, JSON.stringify(this.progress.p)); // set the guest profile aside
    this.token = d.token; ls.set(TOKEN, d.token);
    this.adopt(d.user);
    if (d.progress) this.progress.replace(d.progress);
    ls.del(DIRTY);
    this.set('synced');
  }

  private adopt(u: AccountUser) { this.user = u; ls.set(USER, JSON.stringify(u)); }

  private dropSession() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.token = null; this.user = null;
    ls.del(TOKEN); ls.del(USER); ls.del(DIRTY);
    let guest: unknown = null;
    try { guest = JSON.parse(ls.get(GUEST) ?? 'null'); } catch { /* ignore */ }
    this.progress.replace(guest); // restores the guest profile (a fresh one if there was none)
    ls.del(GUEST);
    this.set('guest');
  }

  private queueSave(_p: Profile) {
    if (!this.user) return;
    ls.set(DIRTY, '1');
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 1500);
    if (this.status !== 'offline') this.set('saving');
  }

  /** Upload progress now. */
  async flush(keepalive = false) {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.user || !this.token) return;
    try {
      const r = await this.api('PUT', '/api/progress', { progress: this.progress.p }, keepalive);
      if (r.status === 401) { this.lastError = 'Session expired - sign in again'; this.dropSession(); return; }
      if (r.status !== 200) { this.lastError = r.data.error ?? 'Save failed'; this.set('offline'); return; }
      ls.del(DIRTY);
      this.set('synced');
    } catch { this.set('offline'); }
  }
}
