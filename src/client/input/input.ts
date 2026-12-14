import { clamp, wrapAngle } from '../../shared/math';
import { emptyInput, type InputCmd } from '../../shared/sim/types';

export interface InputSettings { sensitivity: number; invertY: boolean; padSensitivity: number }

/**
 * Unified input: keyboard + mouse (pointer lock), standard gamepads and touch.
 * Every device produces the same InputCmd used by bots and the server.
 */
export class InputManager {
  yaw = 0;
  pitch = 0;
  private keys = new Set<string>();
  private mouse = { left: false, right: false };
  private seq = 0;
  enabled = false;
  scoreboard = false;
  settings: InputSettings = { sensitivity: 1, invertY: false, padSensitivity: 1 };
  onPause: (() => void) | null = null;
  readonly touchMode: boolean;
  // touch state
  private touchMove = { x: 0, z: 0 };
  private touchBtn: Record<string, boolean> = {};
  private sprintToggle = false;
  private crouchToggle = false;
  private padPrev: boolean[] = [];
  lastDevice: 'kbm' | 'pad' | 'touch' = 'kbm';
  /** Selected weapon slot (0 primary, 1 secondary). */
  slot = 0;
  private lockedAt = 0;
  /** Optical zoom of the current sight: look sensitivity is divided by it so aiming stays precise. */
  zoom = 1;

  constructor(private canvas: HTMLCanvasElement) {
    this.touchMode = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    if (this.touchMode) this.lastDevice = 'touch';
    addEventListener('keydown', (e) => {
      if (e.code === 'Tab') { e.preventDefault(); this.scoreboard = true; }
      if (e.code === 'Escape' && this.enabled) this.onPause?.();
      if (this.enabled && !e.repeat) {
        if (e.code === 'Digit1') this.slot = 0;
        else if (e.code === 'Digit2') this.slot = 1;
      }
      this.keys.add(e.code); this.lastDevice = 'kbm';
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === 'Tab') this.scoreboard = false; });
    addEventListener('blur', () => { this.keys.clear(); this.mouse.left = this.mouse.right = false; });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (!this.locked && !this.touchMode) { this.lock(); return; }
      if (e.button === 0) this.mouse.left = true;
      if (e.button === 2) this.mouse.right = true;
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.left = false; if (e.button === 2) this.mouse.right = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => { if (this.enabled && this.locked && Math.abs(e.deltaY) > 2) this.slot = 1 - this.slot; }, { passive: true });
    addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      // browsers can report one huge bogus delta right after pointer lock engages: drop it
      if (performance.now() - this.lockedAt < 120 || Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      const s = (0.0022 * this.settings.sensitivity) / this.zoom;
      this.yaw = wrapAngle(this.yaw - e.movementX * s);
      this.pitch = clamp(this.pitch - e.movementY * s * (this.settings.invertY ? -1 : 1), -1.45, 1.45);
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.locked) this.lockedAt = performance.now();
      if (!this.locked && this.enabled && !this.touchMode) this.onPause?.();
    });
  }

  get locked(): boolean { return document.pointerLockElement === this.canvas; }
  lock() { if (!this.touchMode) this.canvas.requestPointerLock?.()?.catch?.(() => {}); }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  setLook(yaw: number, pitch: number) { this.yaw = yaw; this.pitch = pitch; }

  /** Build the input for one simulation tick. */
  sample(dt: number): InputCmd {
    const c = emptyInput();
    c.seq = ++this.seq;
    if (!this.enabled) { c.yaw = this.yaw; c.pitch = this.pitch; return c; }
    const k = this.keys;
    let mx = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    let mz = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    let fire = this.mouse.left, aim = this.mouse.right;
    let jump = k.has('Space'), sprint = k.has('ShiftLeft') || k.has('ShiftRight'), crouch = k.has('KeyC');
    let reload = k.has('KeyR'), volt = k.has('KeyQ'), gravity = k.has('KeyE'), fuse = k.has('KeyF');

    // gamepad (standard mapping)
    const pads = navigator.getGamepads?.() ?? [];
    for (const gp of pads) {
      if (!gp || gp.mapping !== 'standard') continue;
      const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
      const lx = dz(gp.axes[0]), ly = dz(gp.axes[1]), rx = dz(gp.axes[2]), ry = dz(gp.axes[3]);
      const b = (i: number) => !!gp.buttons[i]?.pressed;
      const any = lx || ly || rx || ry || gp.buttons.some((x) => x.pressed);
      if (any) this.lastDevice = 'pad';
      mx += lx; mz -= ly;
      const curve = (v: number) => Math.sign(v) * v * v;
      const ls = (3.2 * this.settings.padSensitivity * (b(6) ? 0.55 : 1)) / this.zoom;
      this.yaw = wrapAngle(this.yaw - curve(rx) * ls * dt);
      this.pitch = clamp(this.pitch - curve(ry) * ls * 0.75 * dt * (this.settings.invertY ? -1 : 1), -1.45, 1.45);
      fire ||= gp.buttons[7]?.value > 0.4; aim ||= gp.buttons[6]?.value > 0.4;
      jump ||= b(0); reload ||= b(2); volt ||= b(4); gravity ||= b(5); fuse ||= b(12); sprint ||= b(10); crouch ||= b(1); // B: crouch (hold)
      if (b(3) && !this.padPrev[3]) this.slot = 1 - this.slot; // Y swaps weapons
      if (b(8) !== this.scoreboard && (b(8) || this.padPrev[8])) this.scoreboard = b(8);
      if (b(9) && !this.padPrev[9]) this.onPause?.();
      this.padPrev = gp.buttons.map((x) => x.pressed);
      break;
    }
    // touch
    if (this.touchMode) {
      mx += this.touchMove.x; mz += this.touchMove.z;
      const t = this.touchBtn;
      fire ||= !!t.fire; aim ||= !!t.aim; jump ||= !!t.jump; reload ||= !!t.reload;
      volt ||= !!t.volt; gravity ||= !!t.gravity; fuse ||= !!t.fuse;
      if (t.swap) { this.slot = 1 - this.slot; t.swap = false; }
      sprint ||= this.sprintToggle && mz > 0.5;
      crouch ||= this.crouchToggle;
    }
    c.moveX = clamp(mx, -1, 1); c.moveZ = clamp(mz, -1, 1);
    c.yaw = this.yaw; c.pitch = this.pitch;
    c.fire = fire; c.aim = aim; c.jump = jump; c.crouch = crouch; c.sprint = sprint; c.reload = reload;
    c.volt = volt; c.gravity = gravity; c.fuse = fuse; c.slot = this.slot;
    return c;
  }

  /** Build on-screen touch controls (mobile). */
  mountTouch(root: HTMLElement) {
    if (!this.touchMode) return;
    const wrap = document.createElement('div');
    wrap.className = 'touch';
    wrap.innerHTML = `<div class="look"></div><div class="stick"><div class="nub"></div></div>`;
    const btns: [string, string, string, string][] = [
      ['fire', 'FIRE', 'right:7vw;bottom:14vh', 'fire'], ['aim', 'AIM', 'right:calc(7vw + 100px);bottom:8vh', ''],
      ['jump', 'JUMP', 'right:calc(7vw + 6px);bottom:calc(14vh + 100px)', ''], ['reload', 'RLD', 'right:calc(7vw + 100px);bottom:calc(8vh + 80px)', ''],
      ['volt', 'PWR Q', 'right:calc(7vw + 190px);bottom:calc(8vh + 20px)', ''], ['gravity', 'PWR E', 'right:calc(7vw + 190px);bottom:calc(8vh + 100px)', ''],
      ['fuse', 'STORM', 'right:calc(7vw + 110px);bottom:calc(8vh + 160px)', ''], ['swap', 'SWAP', 'right:calc(7vw + 20px);bottom:calc(14vh + 180px)', ''], ['sprint', 'RUN', 'left:calc(6vw + 160px);bottom:8vh', ''], ['crouch', 'CRCH', 'left:calc(6vw + 160px);bottom:calc(8vh + 80px)', ''],
    ];
    for (const [id, label, pos, cls] of btns) {
      const b = document.createElement('div');
      b.className = `tbtn ${cls}`; b.textContent = label; b.setAttribute('style', pos); b.dataset.tb = id;
      b.addEventListener('touchstart', (e) => {
        e.preventDefault();
        // RUN and CRCH are toggles, and turning one on turns the other off
        if (id === 'sprint' || id === 'crouch') {
          const on = !(id === 'sprint' ? this.sprintToggle : this.crouchToggle);
          this.sprintToggle = id === 'sprint' && on; this.crouchToggle = id === 'crouch' && on;
          wrap.querySelectorAll('[data-tb=sprint],[data-tb=crouch]').forEach((x) => x.classList.toggle('on', (x as HTMLElement).dataset.tb === id && on));
          return;
        }
        this.touchBtn[id] = true; b.classList.add('on');
      }, { passive: false });
      const up = (e: TouchEvent) => { e.preventDefault(); if (id !== 'sprint' && id !== 'crouch') { this.touchBtn[id] = false; b.classList.remove('on'); } };
      b.addEventListener('touchend', up, { passive: false }); b.addEventListener('touchcancel', up, { passive: false });
      wrap.appendChild(b);
    }
    const stick = wrap.querySelector('.stick') as HTMLElement, nub = stick.querySelector('.nub') as HTMLElement;
    let stickId = -1;
    const moveStick = (t: Touch) => {
      const r = stick.getBoundingClientRect();
      let dx = (t.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (t.clientY - (r.top + r.height / 2)) / (r.height / 2);
      const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
      this.touchMove.x = dx; this.touchMove.z = -dy;
      nub.style.transform = `translate(${dx * 45}px, ${dy * 45}px)`;
    };
    stick.addEventListener('touchstart', (e) => { e.preventDefault(); stickId = e.changedTouches[0].identifier; moveStick(e.changedTouches[0]); }, { passive: false });
    stick.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of Array.from(e.changedTouches)) if (t.identifier === stickId) moveStick(t); }, { passive: false });
    const endStick = (e: TouchEvent) => { for (const t of Array.from(e.changedTouches)) if (t.identifier === stickId) { stickId = -1; this.touchMove.x = this.touchMove.z = 0; nub.style.transform = ''; } };
    stick.addEventListener('touchend', endStick); stick.addEventListener('touchcancel', endStick);
    const look = wrap.querySelector('.look') as HTMLElement;
    let lookId = -1, lx = 0, ly = 0;
    look.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; lookId = t.identifier; lx = t.clientX; ly = t.clientY; }, { passive: true });
    look.addEventListener('touchmove', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== lookId) continue;
        const s = (0.006 * this.settings.sensitivity) / this.zoom;
        this.yaw = wrapAngle(this.yaw - (t.clientX - lx) * s);
        this.pitch = clamp(this.pitch - (t.clientY - ly) * s * (this.settings.invertY ? -1 : 1), -1.45, 1.45);
        lx = t.clientX; ly = t.clientY;
      }
    }, { passive: true });
    look.addEventListener('touchend', () => { lookId = -1; });
    root.appendChild(wrap);
    return wrap;
  }
}
