import * as THREE from 'three';
import type { Vec3 } from '../../shared/math';
import type { ViewField, ViewProjectile } from '../state';

const COL = { volt: 0x7fe3ff, gravity: 0xb06bff, storm: 0xffd34d, mine: 0xff5a2a } as const;
const TEAM_COL = [0x2fa8ff, 0xff7a1a];

interface Timed { obj: THREE.Object3D; life: number; max: number; update?: (k: number) => void }

/**
 * Visual effects with pooled / short-lived objects. Everything is additive
 * and unlit so it reads clearly and stays cheap on mobile GPUs.
 */
export class Effects {
  readonly root = new THREE.Group();
  private timed: Timed[] = [];
  private projMeshes = new Map<number, THREE.Object3D>();
  private fieldMeshes = new Map<number, THREE.Group>();
  private tracerGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 4, 1, true);
  private sparkGeo = new THREE.SphereGeometry(0.06, 6, 4);

  constructor(private glow: THREE.Texture, private quality: 'low' | 'medium' | 'high') {
    this.tracerGeo.rotateX(Math.PI / 2);
  }

  private sprite(color: number, size: number, opacity = 1): THREE.Sprite {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity }));
    s.scale.setScalar(size);
    return s;
  }

  tracer(from: Vec3, to: Vec3, team: number, hit: boolean) {
    const a = new THREE.Vector3(from.x, from.y - 0.12, from.z), b = new THREE.Vector3(to.x, to.y, to.z);
    const len = a.distanceTo(b);
    if (len < 0.5) return;
    const m = new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({ color: team === 0 ? 0x9fdcff : 0xffc28a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.position.copy(a).lerp(b, 0.5);
    m.lookAt(b);
    m.scale.set(1, 1, len);
    this.root.add(m);
    this.timed.push({ obj: m, life: 0.07, max: 0.07, update: (k) => { (m.material as THREE.MeshBasicMaterial).opacity = 0.85 * k; } });
    this.impact(to, hit ? 0xff5050 : 0xffd9a0, hit ? 0.35 : 0.25);
  }

  impact(p: Vec3, color: number, size: number) {
    const s = this.sprite(color, size);
    s.position.set(p.x, p.y, p.z);
    this.root.add(s);
    this.timed.push({ obj: s, life: 0.12, max: 0.12, update: (k) => { s.material.opacity = k; s.scale.setScalar(size * (1.5 - k * 0.5)); } });
    if (this.quality !== 'low') {
      for (let i = 0; i < 3; i++) {
        const sp = new THREE.Mesh(this.sparkGeo, new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true }));
        sp.position.set(p.x, p.y, p.z);
        const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(4);
        this.root.add(sp);
        this.timed.push({ obj: sp, life: 0.25, max: 0.25, update: (k) => { sp.position.addScaledVector(v, 0.016); v.y -= 0.3; sp.scale.setScalar(k); (sp.material as THREE.MeshBasicMaterial).opacity = k; } });
      }
    }
  }

  burst(kind: 'volt' | 'gravity' | 'storm' | 'mine', p: Vec3) {
    const col = COL[kind];
    const size = kind === 'volt' ? 2.6 : kind === 'gravity' ? 4 : kind === 'mine' ? 4.5 : 5;
    const s = this.sprite(col, size);
    s.position.set(p.x, p.y, p.z);
    this.root.add(s);
    this.timed.push({ obj: s, life: 0.35, max: 0.35, update: (k) => { s.material.opacity = k; s.scale.setScalar(size * (1.6 - k * 0.6)); } });
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, wireframe: kind === 'volt', toneMapped: false }));
    shell.position.set(p.x, p.y, p.z);
    const r = kind === 'volt' ? 2.5 : kind === 'gravity' ? 7 : kind === 'mine' ? 4 : 8;
    this.root.add(shell);
    this.timed.push({ obj: shell, life: 0.4, max: 0.4, update: (k) => {
      // gravity implodes (shrinks), others expand
      shell.scale.setScalar(kind === 'gravity' ? r * k : r * (1 - k * k));
      (shell.material as THREE.MeshBasicMaterial).opacity = 0.35 * k;
    } });
    if (kind === 'volt') this.lightningBall(p, 2.2, col, 0.25);
  }

  /** PHASE DASH streak, MEND pulse and SHROUD shimmer. */
  ability(kind: 'dash' | 'mend' | 'shroud', p: Vec3, team: number) {
    const col = kind === 'mend' ? 0x5dffa0 : kind === 'shroud' ? 0xc8d8ff : TEAM_COL[team] ?? 0xffffff;
    if (kind === 'mend') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 48), new THREE.MeshBasicMaterial({ color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      ring.rotation.x = Math.PI / 2; ring.position.set(p.x, p.y + 0.15, p.z);
      this.root.add(ring);
      this.timed.push({ obj: ring, life: 0.6, max: 0.6, update: (k) => { ring.scale.setScalar(0.5 + (1 - k) * 7); (ring.material as THREE.MeshBasicMaterial).opacity = k; } });
      const s = this.sprite(col, 2.5); s.position.set(p.x, p.y + 1, p.z); this.root.add(s);
      this.timed.push({ obj: s, life: 0.5, max: 0.5, update: (k) => { s.material.opacity = k; } });
      return;
    }
    const n = kind === 'dash' ? 6 : 10;
    for (let i = 0; i < n; i++) {
      const s = this.sprite(col, kind === 'dash' ? 0.9 : 0.6, 0.8);
      s.position.set(p.x + (Math.random() - 0.5) * 0.8, p.y + 0.3 + Math.random() * 1.4, p.z + (Math.random() - 0.5) * 0.8);
      this.root.add(s);
      const life = 0.25 + Math.random() * 0.2;
      this.timed.push({ obj: s, life, max: life, update: (k) => { s.material.opacity = 0.8 * k; s.position.y += 0.01; } });
    }
  }

  /** Jagged chain-lightning arcs between points. */
  chain(pts: Vec3[]) {
    for (let i = 0; i < pts.length - 1; i++) this.arc(pts[i], pts[i + 1], COL.volt, 0.25);
  }

  private arc(a: Vec3, b: Vec3, color: number, life: number) {
    const segs = 8;
    const positions: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const j = i === 0 || i === segs ? 0 : 0.35;
      positions.push(a.x + (b.x - a.x) * t + (Math.random() - 0.5) * j, a.y + (b.y - a.y) * t + (Math.random() - 0.5) * j, a.z + (b.z - a.z) * t + (Math.random() - 0.5) * j);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.root.add(line);
    this.timed.push({ obj: line, life, max: life, update: (k) => { (line.material as THREE.LineBasicMaterial).opacity = k; } });
  }

  private lightningBall(c: Vec3, r: number, color: number, life: number) {
    for (let i = 0; i < 5; i++) {
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(r);
      this.arc(c, { x: c.x + d.x, y: c.y + d.y, z: c.z + d.z }, color, life);
    }
  }

  /** Sync projectile visuals with the current state. */
  syncProjectiles(list: ViewProjectile[], t: number) {
    const seen = new Set<number>();
    for (const p of list) {
      seen.add(p.id);
      let o = this.projMeshes.get(p.id);
      if (!o) {
        o = new THREE.Group();
        const col = COL[p.kind];
        if (p.kind === 'mine') {
          o.add(this.minePuck(p.team), this.sprite(col, 0.7, 0.8));
          this.root.add(o); this.projMeshes.set(p.id, o);
          o.position.set(p.pos.x, p.pos.y, p.pos.z);
          continue;
        }
        const core = new THREE.Mesh(new THREE.SphereGeometry(p.kind === 'volt' ? 0.12 : 0.2, 12, 8), new THREE.MeshBasicMaterial({ color: p.kind === 'gravity' ? 0x1a0830 : 0xffffff, toneMapped: false }));
        o.add(core, this.sprite(col, p.kind === 'volt' ? 1.0 : 1.5));
        if (p.kind !== 'volt') {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.025, 6, 20), new THREE.MeshBasicMaterial({ color: col, toneMapped: false }));
          ring.name = 'ring'; o.add(ring);
        }
        if (this.quality === 'high') o.add(new THREE.PointLight(col, 6, 7, 2));
        this.root.add(o);
        this.projMeshes.set(p.id, o);
      }
      o.position.set(p.pos.x, p.pos.y, p.pos.z);
      const ring = o.getObjectByName('ring');
      if (ring) { ring.rotation.x = t * 6; ring.rotation.y = t * 4; }
      if (p.kind === 'volt' && Math.random() < 0.3) this.lightningBall(p.pos, 0.6, COL.volt, 0.06);
    }
    for (const [id, o] of this.projMeshes) if (!seen.has(id)) { this.root.remove(o); this.projMeshes.delete(id); }
  }

  syncFields(list: ViewField[], t: number) {
    const seen = new Set<number>();
    for (const f of list) {
      seen.add(f.id);
      let g = this.fieldMeshes.get(f.id);
      if (f.kind === 'mine') { this.syncMine(f, g, t); continue; }
      const col = f.kind === 'gravity' ? COL.gravity : COL.storm;
      if (!g) {
        g = new THREE.Group();
        const disc = new THREE.Mesh(new THREE.CircleGeometry(f.radius, 48), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
        disc.rotation.x = -Math.PI / 2; disc.position.y = -0.9; disc.name = 'disc';
        const rim = new THREE.Mesh(new THREE.TorusGeometry(f.radius, 0.05, 6, 64), new THREE.MeshBasicMaterial({ color: col, toneMapped: false, transparent: true }));
        rim.rotation.x = Math.PI / 2; rim.position.y = -0.85; rim.name = 'rim';
        const vortex = new THREE.Mesh(new THREE.CylinderGeometry(f.radius * 0.25, f.radius * 0.9, 3.2, 24, 4, true), new THREE.MeshBasicMaterial({ color: col, wireframe: true, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
        vortex.position.y = 0.6; vortex.name = 'vortex';
        const core = this.sprite(f.kind === 'gravity' ? 0x8f4bff : 0xfff0a0, 2.2);
        core.position.y = 0.4;
        g.add(disc, rim, vortex, core);
        if (this.quality !== 'low') g.add(Object.assign(new THREE.PointLight(col, 18, f.radius * 2.2, 1.5), { position: new THREE.Vector3(0, 1, 0) }));
        this.root.add(g);
        this.fieldMeshes.set(f.id, g);
      }
      g.position.set(f.pos.x, f.pos.y, f.pos.z);
      const k = Math.max(0, f.life / f.maxLife);
      const vortex = g.getObjectByName('vortex')!;
      vortex.rotation.y = t * (f.kind === 'gravity' ? 8 : 3);
      vortex.scale.setScalar(f.kind === 'gravity' ? 0.4 + 0.6 * k : 1);
      ((g.getObjectByName('rim') as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.6 * k;
      if (f.kind === 'storm' && Math.random() < 0.35) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * f.radius;
        this.arc({ x: f.pos.x, y: f.pos.y + 0.5, z: f.pos.z }, { x: f.pos.x + Math.cos(a) * r, y: f.pos.y - 0.6, z: f.pos.z + Math.sin(a) * r }, COL.volt, 0.08);
      }
    }
    for (const [id, g] of this.fieldMeshes) if (!seen.has(id)) { this.root.remove(g); this.fieldMeshes.delete(id); }
  }

  /** Small disc with a team-coloured light. */
  private minePuck(team: number): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.09, 14), new THREE.MeshStandardMaterial({ color: 0x23282e, roughness: 0.5, metalness: 0.8 }));
    const led = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.04, 10), new THREE.MeshBasicMaterial({ color: TEAM_COL[team] ?? 0xffffff, toneMapped: false }));
    led.position.y = 0.06; led.name = 'led';
    const prongs = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.02, 4, 16), new THREE.MeshBasicMaterial({ color: COL.mine, toneMapped: false }));
    prongs.rotation.x = Math.PI / 2; prongs.position.y = 0.05;
    g.add(body, led, prongs);
    return g;
  }

  private syncMine(f: ViewField, g: THREE.Group | undefined, t: number) {
    if (!g) {
      g = new THREE.Group();
      g.add(this.minePuck(f.team));
      // faint trigger radius so everyone can learn to spot and avoid mines
      const ring = new THREE.Mesh(new THREE.RingGeometry(f.radius - 0.04, f.radius, 48), new THREE.MeshBasicMaterial({ color: TEAM_COL[f.team] ?? 0xffffff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; ring.name = 'ring';
      const blink = this.sprite(TEAM_COL[f.team] ?? 0xffffff, 0.6); blink.position.y = 0.15; blink.name = 'blink';
      g.add(ring, blink);
      this.root.add(g);
      this.fieldMeshes.set(f.id, g);
    }
    g.position.set(f.pos.x, f.pos.y, f.pos.z);
    const armed = f.maxLife - f.life > 0.8;
    (g.getObjectByName('blink') as THREE.Sprite).material.opacity = armed ? (Math.sin(t * 6 + f.id) > 0.6 ? 1 : 0.15) : 0.4;
  }

  update(dt: number) {
    const keep: Timed[] = [];
    for (const e of this.timed) {
      e.life -= dt;
      if (e.life <= 0) {
        this.root.remove(e.obj);
        const m = (e.obj as THREE.Mesh).material as THREE.Material | undefined;
        m?.dispose();
        if (e.obj instanceof THREE.Line) e.obj.geometry.dispose();
        continue;
      }
      e.update?.(e.life / e.max);
      keep.push(e);
    }
    this.timed = keep;
  }

  clear() {
    for (const e of this.timed) this.root.remove(e.obj);
    this.timed = [];
    for (const o of this.projMeshes.values()) this.root.remove(o);
    for (const o of this.fieldMeshes.values()) this.root.remove(o);
    this.projMeshes.clear(); this.fieldMeshes.clear();
  }
}
