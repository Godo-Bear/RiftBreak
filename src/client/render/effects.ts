import * as THREE from 'three';
import type { Vec3 } from '../../shared/math';
import type { ViewField, ViewProjectile } from '../state';

const COL = { volt: 0x7fe3ff, gravity: 0xb06bff, storm: 0xffd34d, mine: 0xff5a2a } as const;
const TEAM_COL = [0x2fa8ff, 0xff7a1a];
/** Lights shared by all projectiles / fields. A fixed count, so shaders never recompile. */
const FX_LIGHTS = 3;

type Basic = THREE.MeshBasicMaterial;
interface Timed { obj: THREE.Object3D; life: number; max: number; update?: (k: number) => void; free: () => void }

/**
 * Visual effects. Every short-lived object (tracers, sparks, glows, arcs, bursts) comes from a
 * pool and goes back to it: nothing is created or disposed per shot. Disposing the last material
 * that uses a shader makes three.js throw the compiled program away, so the next shot had to
 * recompile it - a GPU stall on nearly every burst of fire. Dynamic lights come from a fixed pool
 * for the same reason (changing the number of lights in a scene recompiles every material).
 */
export class Effects {
  readonly root = new THREE.Group();
  private timed: Timed[] = [];
  private projMeshes = new Map<number, THREE.Group>();
  private fieldMeshes = new Map<number, THREE.Group>();
  private lights: THREE.PointLight[] = [];
  // shared geometry (unit sized, scaled per use)
  private geo = {
    tracer: new THREE.CylinderGeometry(0.012, 0.012, 1, 4, 1, true).rotateX(Math.PI / 2),
    spark: new THREE.SphereGeometry(0.06, 6, 4),
    shell: new THREE.SphereGeometry(1, 16, 10),
    torus: new THREE.TorusGeometry(1, 0.06, 6, 48),
    ball: new THREE.SphereGeometry(1, 12, 8),
    projRing: new THREE.TorusGeometry(0.32, 0.025, 6, 20),
    disc: new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
    rim: new THREE.TorusGeometry(1, 0.012, 6, 64).rotateX(Math.PI / 2),
    vortex: new THREE.CylinderGeometry(0.25, 0.9, 3.2, 24, 4, true),
    mineBody: new THREE.CylinderGeometry(0.22, 0.26, 0.09, 14),
    mineLed: new THREE.CylinderGeometry(0.07, 0.07, 0.04, 10),
    mineProngs: new THREE.TorusGeometry(0.2, 0.02, 4, 16).rotateX(Math.PI / 2),
    mineRing: new THREE.RingGeometry(0.96, 1, 48).rotateX(-Math.PI / 2),
  };
  private pools = new Map<string, THREE.Object3D[]>();
  private mineBodyMat = new THREE.MeshStandardMaterial({ color: 0x23282e, roughness: 0.5, metalness: 0.8 });

  constructor(private glow: THREE.Texture, private quality: 'low' | 'medium' | 'high') {
    if (quality !== 'low') {
      for (let i = 0; i < FX_LIGHTS; i++) {
        const l = new THREE.PointLight(0xffffff, 0, 10, 1.6);
        l.position.set(0, -100, 0);
        this.lights.push(l); this.root.add(l);
      }
    }
  }

  // ------------------------------------------------------------------ pooling
  private take<T extends THREE.Object3D>(key: string, make: () => T): T {
    const o = (this.pools.get(key)?.pop() as T | undefined) ?? make();
    o.visible = true;
    this.root.add(o);
    return o;
  }
  private give(key: string, o: THREE.Object3D) {
    this.root.remove(o);
    let p = this.pools.get(key);
    if (!p) { p = []; this.pools.set(key, p); }
    if (p.length < 160) p.push(o);
  }
  private add(obj: THREE.Object3D, key: string, life: number, update?: (k: number) => void) {
    this.timed.push({ obj, life, max: life, update, free: () => this.give(key, obj) });
  }
  private additive(color: number, opts: THREE.MeshBasicMaterialParameters = {}): Basic {
    return new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, ...opts });
  }

  private sprite(color: number, size: number, opacity = 1): THREE.Sprite {
    const s = this.take('sprite', () => new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })));
    s.material.color.setHex(color); s.material.opacity = opacity;
    s.scale.setScalar(size);
    return s;
  }
  private timedSprite(color: number, size: number, life: number, update: (s: THREE.Sprite, k: number) => void, opacity = 1) {
    const s = this.sprite(color, size, opacity);
    this.add(s, 'sprite', life, (k) => update(s, k));
    return s;
  }

  // ------------------------------------------------------------------ one-shot effects
  tracer(from: Vec3, to: Vec3, team: number, hit: boolean) {
    const a = new THREE.Vector3(from.x, from.y - 0.12, from.z), b = new THREE.Vector3(to.x, to.y, to.z);
    const len = a.distanceTo(b);
    if (len < 0.5) return;
    const m = this.take('tracer', () => new THREE.Mesh(this.geo.tracer, this.additive(0xffffff)));
    const mat = m.material as Basic;
    mat.color.setHex(team === 0 ? 0x9fdcff : 0xffc28a); mat.opacity = 0.85;
    m.position.copy(a).lerp(b, 0.5);
    m.lookAt(b);
    m.scale.set(1, 1, len);
    this.add(m, 'tracer', 0.06, (k) => { mat.opacity = 0.85 * k; });
    this.impact(to, hit ? 0xff5050 : 0xffd9a0, hit ? 0.35 : 0.25);
  }

  impact(p: Vec3, color: number, size: number) {
    this.timedSprite(color, size, 0.12, (s, k) => { s.material.opacity = k; s.scale.setScalar(size * (1.5 - k * 0.5)); }).position.set(p.x, p.y, p.z);
    if (this.quality === 'low') return;
    for (let i = 0; i < 3; i++) {
      const sp = this.take('spark', () => new THREE.Mesh(this.geo.spark, new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true })));
      const mat = sp.material as Basic;
      mat.color.setHex(color); mat.opacity = 1;
      sp.position.set(p.x, p.y, p.z); sp.scale.setScalar(1);
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(4);
      this.add(sp, 'spark', 0.25, (k) => { sp.position.addScaledVector(v, 0.016); v.y -= 0.3; sp.scale.setScalar(k); mat.opacity = k; });
    }
  }

  burst(kind: 'volt' | 'gravity' | 'storm' | 'mine', p: Vec3) {
    const col = COL[kind];
    const size = kind === 'volt' ? 2.6 : kind === 'gravity' ? 4 : kind === 'mine' ? 4.5 : 5;
    this.timedSprite(col, size, 0.35, (s, k) => { s.material.opacity = k; s.scale.setScalar(size * (1.6 - k * 0.6)); }).position.set(p.x, p.y, p.z);
    const key = kind === 'volt' ? 'shellWire' : 'shell';
    const shell = this.take(key, () => new THREE.Mesh(this.geo.shell, this.additive(0xffffff, { wireframe: kind === 'volt' })));
    const mat = shell.material as Basic;
    mat.color.setHex(col);
    shell.position.set(p.x, p.y, p.z);
    const r = kind === 'volt' ? 2.5 : kind === 'gravity' ? 7 : kind === 'mine' ? 4 : 8;
    const upd = (k: number) => {
      // gravity implodes (shrinks), others expand
      shell.scale.setScalar(Math.max(0.01, kind === 'gravity' ? r * k : r * (1 - k * k)));
      mat.opacity = 0.35 * k;
    };
    upd(1);
    this.add(shell, key, 0.4, upd);
    if (kind === 'volt') this.lightningBall(p, 2.2, col, 0.25);
  }

  /** PHASE DASH streak, MEND pulse and SHROUD shimmer. */
  ability(kind: 'dash' | 'mend' | 'shroud', p: Vec3, team: number) {
    const col = kind === 'mend' ? 0x5dffa0 : kind === 'shroud' ? 0xc8d8ff : TEAM_COL[team] ?? 0xffffff;
    if (kind === 'mend') {
      const ring = this.take('torus', () => new THREE.Mesh(this.geo.torus, this.additive(0xffffff)));
      const mat = ring.material as Basic;
      mat.color.setHex(col); mat.opacity = 1;
      ring.rotation.set(Math.PI / 2, 0, 0); ring.position.set(p.x, p.y + 0.15, p.z); ring.scale.setScalar(0.5);
      this.add(ring, 'torus', 0.6, (k) => { ring.scale.setScalar(0.5 + (1 - k) * 7); mat.opacity = k; });
      this.timedSprite(col, 2.5, 0.5, (s, k) => { s.material.opacity = k; }).position.set(p.x, p.y + 1, p.z);
      return;
    }
    const n = kind === 'dash' ? 6 : 10;
    for (let i = 0; i < n; i++) {
      const life = 0.25 + Math.random() * 0.2;
      const s = this.timedSprite(col, kind === 'dash' ? 0.9 : 0.6, life, (sp, k) => { sp.material.opacity = 0.8 * k; sp.position.y += 0.01; }, 0.8);
      s.position.set(p.x + (Math.random() - 0.5) * 0.8, p.y + 0.3 + Math.random() * 1.4, p.z + (Math.random() - 0.5) * 0.8);
    }
  }

  /** Jagged chain-lightning arcs between points. */
  chain(pts: Vec3[]) {
    for (let i = 0; i < pts.length - 1; i++) this.arc(pts[i], pts[i + 1], COL.volt, 0.25);
  }

  private arc(a: Vec3, b: Vec3, color: number, life: number) {
    const segs = 8;
    const line = this.take('arc', () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((segs + 1) * 3), 3));
      return new THREE.Line(g, new THREE.LineBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, toneMapped: false }));
    });
    const pos = line.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const j = i === 0 || i === segs ? 0 : 0.35;
      pos.setXYZ(i, a.x + (b.x - a.x) * t + (Math.random() - 0.5) * j, a.y + (b.y - a.y) * t + (Math.random() - 0.5) * j, a.z + (b.z - a.z) * t + (Math.random() - 0.5) * j);
    }
    pos.needsUpdate = true;
    line.geometry.computeBoundingSphere();
    const mat = line.material as THREE.LineBasicMaterial;
    mat.color.setHex(color); mat.opacity = 1;
    this.add(line, 'arc', life, (k) => { mat.opacity = k; });
  }

  private lightningBall(c: Vec3, r: number, color: number, life: number) {
    for (let i = 0; i < 5; i++) {
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(r);
      this.arc(c, { x: c.x + d.x, y: c.y + d.y, z: c.z + d.z }, color, life);
    }
  }

  // ------------------------------------------------------------------ persistent objects
  /** Sync projectile visuals with the current state. */
  syncProjectiles(list: ViewProjectile[], t: number) {
    const seen = new Set<number>();
    for (const p of list) {
      seen.add(p.id);
      let o = this.projMeshes.get(p.id);
      if (!o) {
        const key = `proj:${p.kind}:${p.team}`;
        o = this.take(key, () => this.buildProjectile(p));
        o.userData.key = key;
        this.projMeshes.set(p.id, o);
      }
      o.position.set(p.pos.x, p.pos.y, p.pos.z);
      const ring = o.getObjectByName('ring');
      if (ring) { ring.rotation.x = t * 6; ring.rotation.y = t * 4; }
      if (p.kind === 'volt' && Math.random() < 0.3) this.lightningBall(p.pos, 0.6, COL.volt, 0.06);
    }
    for (const [id, o] of this.projMeshes) if (!seen.has(id)) { this.give(o.userData.key, o); this.projMeshes.delete(id); }
  }

  private buildProjectile(p: ViewProjectile): THREE.Group {
    const o = new THREE.Group();
    const col = COL[p.kind];
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: p.kind === 'mine' ? 0.8 : 1 }));
    if (p.kind === 'mine') { glow.scale.setScalar(0.7); o.add(this.minePuck(p.team), glow); return o; }
    glow.scale.setScalar(p.kind === 'volt' ? 1.0 : 1.5);
    const core = new THREE.Mesh(this.geo.ball, new THREE.MeshBasicMaterial({ color: p.kind === 'gravity' ? 0x1a0830 : 0xffffff, toneMapped: false }));
    core.scale.setScalar(p.kind === 'volt' ? 0.12 : 0.2);
    o.add(core, glow);
    if (p.kind !== 'volt') {
      const ring = new THREE.Mesh(this.geo.projRing, new THREE.MeshBasicMaterial({ color: col, toneMapped: false }));
      ring.name = 'ring'; o.add(ring);
    }
    return o;
  }

  syncFields(list: ViewField[], t: number) {
    const seen = new Set<number>();
    for (const f of list) {
      seen.add(f.id);
      let g = this.fieldMeshes.get(f.id);
      if (!g) {
        const key = f.kind === 'mine' ? `mine:${f.team}` : `field:${f.kind}`;
        g = this.take(key, () => (f.kind === 'mine' ? this.buildMine(f.team) : this.buildField(f.kind as 'gravity' | 'storm')));
        g.userData.key = key;
        this.fieldMeshes.set(f.id, g);
      }
      g.position.set(f.pos.x, f.pos.y, f.pos.z);
      if (f.kind === 'mine') {
        g.getObjectByName('ring')!.scale.set(f.radius, 1, f.radius);
        const armed = f.maxLife - f.life > 0.8;
        (g.getObjectByName('blink') as THREE.Sprite).material.opacity = armed ? (Math.sin(t * 6 + f.id) > 0.6 ? 1 : 0.15) : 0.4;
        continue;
      }
      const k = Math.max(0, f.life / f.maxLife);
      g.getObjectByName('disc')!.scale.set(f.radius, 1, f.radius);
      const rim = g.getObjectByName('rim') as THREE.Mesh;
      rim.scale.set(f.radius, 4, f.radius);
      (rim.material as Basic).opacity = 0.4 + 0.6 * k;
      const vortex = g.getObjectByName('vortex')!;
      vortex.rotation.y = t * (f.kind === 'gravity' ? 8 : 3);
      const vs = f.kind === 'gravity' ? 0.4 + 0.6 * k : 1;
      vortex.scale.set(f.radius * vs, vs, f.radius * vs);
      if (f.kind === 'storm' && Math.random() < 0.35) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * f.radius;
        this.arc({ x: f.pos.x, y: f.pos.y + 0.5, z: f.pos.z }, { x: f.pos.x + Math.cos(a) * r, y: f.pos.y - 0.6, z: f.pos.z + Math.sin(a) * r }, COL.volt, 0.08);
      }
    }
    for (const [id, g] of this.fieldMeshes) if (!seen.has(id)) { this.give(g.userData.key, g); this.fieldMeshes.delete(id); }
    this.assignLights(list);
  }

  private buildField(kind: 'gravity' | 'storm'): THREE.Group {
    const col = kind === 'gravity' ? COL.gravity : COL.storm;
    const g = new THREE.Group();
    const disc = new THREE.Mesh(this.geo.disc, this.additive(col, { opacity: 0.16, side: THREE.DoubleSide }));
    disc.position.y = -0.9; disc.name = 'disc';
    const rim = new THREE.Mesh(this.geo.rim, new THREE.MeshBasicMaterial({ color: col, toneMapped: false, transparent: true }));
    rim.position.y = -0.85; rim.name = 'rim';
    const vortex = new THREE.Mesh(this.geo.vortex, this.additive(col, { wireframe: true, opacity: 0.25 }));
    vortex.position.y = 0.6; vortex.name = 'vortex';
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: kind === 'gravity' ? 0x8f4bff : 0xfff0a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    core.scale.setScalar(2.2); core.position.y = 0.4;
    g.add(disc, rim, vortex, core);
    return g;
  }

  /** Small disc with a team-coloured light. */
  private minePuck(team: number): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(this.geo.mineBody, this.mineBodyMat);
    const led = new THREE.Mesh(this.geo.mineLed, new THREE.MeshBasicMaterial({ color: TEAM_COL[team] ?? 0xffffff, toneMapped: false }));
    led.position.y = 0.06; led.name = 'led';
    const prongs = new THREE.Mesh(this.geo.mineProngs, new THREE.MeshBasicMaterial({ color: COL.mine, toneMapped: false }));
    prongs.position.y = 0.05;
    g.add(body, led, prongs);
    return g;
  }

  private buildMine(team: number): THREE.Group {
    const g = new THREE.Group();
    g.add(this.minePuck(team));
    // faint trigger radius so everyone can learn to spot and avoid mines
    const ring = new THREE.Mesh(this.geo.mineRing, new THREE.MeshBasicMaterial({ color: TEAM_COL[team] ?? 0xffffff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    ring.position.y = 0.03; ring.name = 'ring';
    const blink = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: TEAM_COL[team] ?? 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    blink.scale.setScalar(0.6); blink.position.y = 0.15; blink.name = 'blink';
    g.add(ring, blink);
    return g;
  }

  /** Point the fixed light pool at the gravity / storm fields (others stay dark). */
  private assignLights(fields: ViewField[]) {
    if (!this.lights.length) return;
    const lit = fields.filter((f) => f.kind !== 'mine');
    this.lights.forEach((l, i) => {
      const f = lit[i];
      if (!f) { l.intensity = 0; return; }
      l.color.setHex(f.kind === 'gravity' ? COL.gravity : COL.storm);
      l.intensity = 18 * Math.max(0.3, f.life / f.maxLife);
      l.distance = f.radius * 2.2;
      l.position.set(f.pos.x, f.pos.y + 1, f.pos.z);
    });
  }

  update(dt: number) {
    let w = 0;
    for (const e of this.timed) {
      e.life -= dt;
      if (e.life <= 0) { e.free(); continue; }
      e.update?.(e.life / e.max);
      this.timed[w++] = e;
    }
    this.timed.length = w;
  }

  clear() {
    for (const e of this.timed) e.free();
    this.timed = [];
    for (const o of this.projMeshes.values()) this.give(o.userData.key, o);
    for (const o of this.fieldMeshes.values()) this.give(o.userData.key, o);
    this.projMeshes.clear(); this.fieldMeshes.clear();
    for (const l of this.lights) l.intensity = 0;
  }
}
