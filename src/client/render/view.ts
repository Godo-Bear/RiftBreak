import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { World } from '../../shared/world/world';
import { PLAYER, POWERS } from '../../shared/config';
import { reloadTime, weaponIn, WEAPONS, type WeaponId } from '../../shared/loadout';
import { decodeCosmetic } from '../../shared/cosmetics';
import type { MapDef, ZoneDef } from '../../shared/map/types';
import { v3, type Vec3 } from '../../shared/math';
import type { MatchDriver, ViewPlayer } from '../state';
import { Effects } from './effects';
import { buildMap, type MapVisual } from './mapBuilder';
import { weaponModelVersion } from './weaponSlots';
import { eyeHeightOf } from '../../shared/sim/movement';
import { animateOperator, buildOperator, buildViewModel, setRigWeapon, type CharacterRig, type ViewModel } from './models';
import { glowTexture } from './textures';

export type Quality = 'low' | 'medium' | 'high';

/** `armor` holds the build key (team, armour and look): the rig is rebuilt when it changes. */
interface Avatar { rig: CharacterRig; last: Vec3; speed: number; armor: string; cloak: string }
const avatarKey = (p: { team: number; cosmetic: number }) => { const c = decodeCosmetic(p.cosmetic); return `${p.team}:${c.armor}:${c.look}`; };

const CLOAK = {
  ally: new THREE.MeshBasicMaterial({ color: 0x9fc8ff, transparent: true, opacity: 0.28, depthWrite: false }),
  near: new THREE.MeshBasicMaterial({ color: 0xc8d8ff, transparent: true, opacity: 0.16, depthWrite: false }),
  far: new THREE.MeshBasicMaterial({ color: 0xc8d8ff, transparent: true, opacity: 0.035, depthWrite: false }),
};

/** Menu backdrop shots per map: [camera, look-at, push-in metres]. Positions are in open space. */
type Shot = [[number, number, number], [number, number, number], number];
const SHOT_SECONDS = 11;
const MENU_SHOTS: Record<string, Shot[]> = {
  ashfall: [[[-6, 1.7, -9], [10, 1.2, 4], 3], [[10, 2, 30], [-4, 1.5, 0], 4], [[-4, 1.7, -30], [2, 1.5, 0], 4]],
  kingsway: [[[-3, 1.7, -32], [0, 2, 0], 4], [[-18, 6.1, -2], [10, 4, 2], 3], [[0, 8, 42], [0, 1, 0], 4], [[5, 1.7, -12], [-2, 1.5, 8], 3]],
  grove: [[[-3, 1.7, -26], [0, 1.5, 0], 4], [[24, 9, -34], [0, 0, 2], 4], [[18, 2, -22], [0, 1, 4], 2]],
};

export class SceneView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private viewScene = new THREE.Scene();
  private viewCam: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private mapVis: MapVisual;
  readonly effects: Effects;
  private avatars = new Map<number, Avatar>();
  private vm: ViewModel | null = null;
  private vmKey = '';
  /** Equipped reticle cosmetic (local only). */
  reticle = 0;
  /** Current ADS magnification (1 = none); the input scales look sensitivity by it. */
  zoom = 1;
  /** Fully aimed through a scope: the HUD draws the scope overlay and the gun is hidden. */
  scoped = false;
  private drawK = 1;
  private vmSlot = -1;
  private slashT = 0;
  private glow: THREE.Texture;
  private hemi = new THREE.HemisphereLight(0x9cc4ff, 0x2a2420, 0.6);
  private ambient = new THREE.AmbientLight(0x404a58, 0.4);
  private sun = new THREE.DirectionalLight(0xdfe9ff, 1.1);
  private bloom: UnrealBloomPass | null = null;
  private t = 0;
  private exposure = 1.15;
  fov = 78;
  // viewmodel animation state
  private recoil = 0;
  private kick = 0;
  private bobPhase = 0;
  private swayX = 0; private swayY = 0;
  private lastYaw = 0; private lastPitch = 0;
  private adsK = 0;
  private flashT = 0;
  private sprintK = 0;
  spectateTarget = -1;
  private deathCamT = 0;
  /** Collision world, used to keep third-person / death cameras out of walls. */
  private world: World;

  constructor(canvas: HTMLCanvasElement, public map: MapDef, readonly quality: Quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality !== 'low', powerPreference: 'high-performance' });
    this.maxRatio = this.ratio = Math.min(devicePixelRatio, quality === 'high' ? 2 : quality === 'medium' ? 1.5 : 1);
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.05, 260);
    this.viewCam = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
    this.glow = glowTexture();

    this.scene.background = new THREE.Color(0x070b11);
    this.scene.fog = new THREE.FogExp2(0x070b11, 0.009);
    // Image-based lighting: without an environment, metallic panels only respond to the few point
    // lights and read as pure black. A prefiltered neutral room gives every surface soft fill light.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.3;
    this.scene.add(this.hemi, this.ambient);
    const sun = this.sun;
    sun.position.set(20, 40, 12);
    if (quality === 'high') {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const c = sun.shadow.camera as THREE.OrthographicCamera;
      c.left = -58; c.right = 58; c.top = 58; c.bottom = -58; c.near = 1; c.far = 180;
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.03;
    }
    this.scene.add(sun, sun.target);
    this.world = new World(map);
    this.mapVis = buildMap(map, quality);
    this.scene.add(this.mapVis.root);
    this.applyTheme(map);
    this.effects = new Effects(this.glow, quality);
    this.scene.add(this.effects.root);

    // viewmodel lighting (rendered in its own pass so it never clips into walls)
    // metallic guns need an environment to reflect, otherwise they render as black silhouettes
    this.viewScene.environment = env;
    this.viewScene.environmentIntensity = 0.55;
    this.viewScene.add(new THREE.HemisphereLight(0xbfd8ff, 0x202020, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(1, 2, 1); this.viewScene.add(key);
    this.viewScene.add(this.viewCam);

    if (quality !== 'low') {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), quality === 'high' ? 0.7 : 0.55, 0.5, 0.82);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.applyTheme(map);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.camera.aspect = this.viewCam.aspect = w / h;
    this.camera.updateProjectionMatrix(); this.viewCam.updateProjectionMatrix();
  }

  private avatar(p: ViewPlayer): Avatar {
    let a = this.avatars.get(p.id);
    if (!a) {
      const c = decodeCosmetic(p.cosmetic);
      a = { rig: buildOperator(p.team, c.armor, c.look), last: v3(p.pos.x, p.pos.y, p.pos.z), speed: 0, armor: avatarKey(p), cloak: 'none' };
      this.scene.add(a.rig.root);
      this.avatars.set(p.id, a);
    }
    return a;
  }

  /** Switch the level: rebuilds the map visuals and collision used by the cameras. */
  setMap(map: MapDef) {
    if (map === this.map) return;
    this.scene.remove(this.mapVis.root);
    this.mapVis.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      // materials are shared per map build; dispose them with it
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => {
        const tm = x as THREE.MeshStandardMaterial;
        for (const t of [tm.map, tm.roughnessMap, tm.bumpMap]) t?.dispose();
        x.dispose();
      });
    });
    this.map = map;
    this.world = new World(map);
    this.mapVis = buildMap(map, this.quality);
    this.scene.add(this.mapVis.root);
    this.applyTheme(map);
  }

  private applyTheme(map: MapDef) {
    const th = map.theme;
    (this.scene.background as THREE.Color).setHex(th?.background ?? 0x070b11);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.setHex(th?.fog ?? 0x070b11);
    fog.density = (th?.fogDensity ?? 0.009) * (this.quality === 'low' ? 1.3 : 1);
    // lighting rig: outdoor maps bring their own sun and sky light, indoor maps use the facility rig
    const o = th?.outdoor;
    this.hemi.color.setHex(o?.hemiSky ?? 0x9cc4ff); this.hemi.groundColor.setHex(o?.hemiGround ?? 0x2a2420); this.hemi.intensity = o?.hemi ?? 0.6;
    this.ambient.color.setHex(o ? 0xffffff : 0x404a58); this.ambient.intensity = o?.ambient ?? 0.4;
    this.sun.color.setHex(o?.sun ?? 0xdfe9ff); this.sun.intensity = o?.sunIntensity ?? 1.1;
    if (o) this.sun.position.set(...o.sunDir).normalize().multiplyScalar(90); else this.sun.position.set(20, 40, 12);
    this.scene.environmentIntensity = o ? 0.55 : 0.3;
    this.renderer.toneMappingExposure = this.exposure = o ? 1.0 : 1.15;
    // bright skies must not bloom; emissive lamps and fire still do
    if (this.bloom) { this.bloom.threshold = o ? 0.97 : 0.82; this.bloom.strength = (this.quality === 'high' ? 0.7 : 0.55) * (o ? 0.6 : 1); }
  }

  private vmCache = new Map<string, ViewModel>();
  private ensureViewModel(me: ViewPlayer) {
    const weapon = weaponIn(me.loadout, me.slot);
    const c = decodeCosmetic(me.cosmetic);
    const key = `${me.team}:${weapon}:${c.skin}:${c.armor}:${c.look}:${this.reticle}:${weaponModelVersion()}`;
    if (this.vm && this.vmKey === key) return;
    if (this.vm) this.viewCam.remove(this.vm.root);
    // keep built viewmodels: swapping weapons must not rebuild (and leak) a gun every time
    let vm = this.vmCache.get(key);
    if (!vm) { vm = buildViewModel({ team: me.team, weapon, skin: c.skin, armor: c.armor, reticle: this.reticle, look: c.look }, this.glow, this.quality === 'high'); this.vmCache.set(key, vm); }
    this.vm = vm;
    this.vmKey = key;
    this.viewCam.add(this.vm.root);
  }

  /** SHROUD: cloaked operators are drawn as a faint shimmer (near-invisible to enemies beyond range). */
  private applyCloak(av: Avatar, p: ViewPlayer, friendly: boolean, dist: number) {
    const state = !p.cloaked || !p.alive ? 'none' : friendly ? 'ally' : dist > POWERS.shroud.range ? 'far' : 'near';
    if (state === av.cloak) return;
    av.cloak = state;
    av.rig.root.traverse((o) => {
      const mm = o as THREE.Mesh;
      if (!mm.isMesh) return;
      if (state === 'none') { if (mm.userData.mat) mm.material = mm.userData.mat; }
      else { if (!mm.userData.mat) mm.userData.mat = mm.material; mm.material = CLOAK[state as keyof typeof CLOAK]; }
    });
  }

  /** Fixed camera for the menu backdrop (used by the map screenshot tool). */
  debugCam: { pos: [number, number, number]; look: [number, number, number] } | null = null;

  /** Menu backdrop: slow street-level push-in shots on the real-world maps (fade through black
   *  between shots); other maps get a slow orbit. */
  renderMenu(dt: number) {
    this.t += dt;
    const shots = MENU_SHOTS[this.map.id];
    let fade = 1;
    if (this.debugCam) {
      const c = this.debugCam;
      this.camera.position.set(c.pos[0], c.pos[1], c.pos[2]); this.camera.lookAt(c.look[0], c.look[1], c.look[2]);
    } else if (shots) {
      const i = Math.floor(this.t / SHOT_SECONDS) % shots.length, k = (this.t % SHOT_SECONDS) / SHOT_SECONDS;
      const [pos, look, push] = shots[i];
      const dx = look[0] - pos[0], dy = look[1] - pos[1], dz = look[2] - pos[2], len = Math.hypot(dx, dy, dz) || 1;
      const d = k * (2 - k) * push * 0.5 + k * push * 0.5; // forward only, easing out
      this.camera.position.set(pos[0] + (dx / len) * d, pos[1] + (dy / len) * d + Math.sin(this.t * 0.7) * 0.04, pos[2] + (dz / len) * d);
      this.camera.lookAt(look[0], look[1], look[2]);
      const edge = Math.min(k, 1 - k) * SHOT_SECONDS; // seconds from a cut
      fade = Math.min(1, edge / 0.6);
    } else {
      const a = this.t * 0.06;
      this.camera.position.set(Math.sin(a) * 26, 9 + Math.sin(this.t * 0.2) * 1.5, Math.cos(a) * 26);
      this.camera.lookAt(0, 1, 0);
    }
    this.renderer.toneMappingExposure = this.exposure * fade;
    this.camera.fov = 55; this.camera.updateProjectionMatrix();
    this.mapVis.update(this.t, []);
    for (const av of this.avatars.values()) av.rig.root.visible = false;
    this.draw(false);
    this.renderer.toneMappingExposure = this.exposure;
  }

  renderMatch(dt: number, d: MatchDriver, look: { yaw: number; pitch: number }) {
    this.t += dt;
    const st = d.state;
    const tmp = v3();
    const me = d.localId >= 0 ? st.players.get(d.localId) : undefined;

    // characters
    const myTeam = me ? me.team : -1;
    for (const p of st.players.values()) {
      let av = this.avatar(p);
      if (avatarKey(p) !== av.armor) { this.scene.remove(av.rig.root); this.avatars.delete(p.id); av = this.avatar(p); }
      setRigWeapon(av.rig, weaponIn(p.loadout, p.slot), decodeCosmetic(p.cosmetic).skin);
      d.renderPos(p.id, tmp);
      const moved = Math.hypot(tmp.x - av.last.x, tmp.z - av.last.z);
      av.speed = av.speed * 0.8 + (dt > 0 ? Math.min(12, moved / dt) : 0) * 0.2;
      av.last.x = tmp.x; av.last.y = tmp.y; av.last.z = tmp.z;
      const firstPerson = p.id === d.localId && p.alive;
      const spectated = p.id === this.spectateTarget && p.alive;
      av.rig.root.visible = !firstPerson && !spectated && (p.alive || p.respawnTimer > 1.5);
      av.rig.root.position.set(tmp.x, tmp.y, tmp.z);
      av.rig.root.rotation.y = p.yaw;
      animateOperator(av.rig, dt, av.speed, p.pitch, p.sprinting, p.grounded, p.alive, p.crouchT);
      if (av.rig.root.visible) {
        const cp = this.camera.position;
        this.applyCloak(av, p, myTeam < 0 || p.team === myTeam, Math.hypot(tmp.x - cp.x, tmp.y - cp.y, tmp.z - cp.z));
      }
    }
    for (const [id, av] of this.avatars) if (!st.players.has(id)) { this.scene.remove(av.rig.root); this.avatars.delete(id); }

    // effects from events
    for (const e of st.events) {
      if (e.t === 'shot') {
        const shooter = st.players.get(e.id);
        const W = shooter ? WEAPONS[weaponIn(shooter.loadout, shooter.slot)] : null;
        if (W?.melee) { if (e.id === d.localId) this.slashT = 0.28; continue; }
        if (e.id === d.localId) { this.recoil = Math.min(1.4, this.recoil + 0.3 * (W?.kick ?? 1) * (1 - this.adsK * 0.45)); this.flashT = 0.05; }
        this.effects.tracer(e.from, e.to, shooter?.team ?? 0, e.hit >= 0);
      } else if (e.t === 'burst') this.effects.burst(e.kind, e.pos);
      else if (e.t === 'chain') this.effects.chain(e.pts);
      else if (e.t === 'ability') { const ap = st.players.get(e.id); if (ap) this.effects.ability(e.kind, ap.pos, ap.team); }
    }
    this.effects.syncProjectiles(st.projectiles, this.t);
    this.effects.syncFields(st.fields, this.t);
    this.effects.update(dt);
    this.mapVis.update(this.t, st.stations);

    // camera
    let fpv = false;
    if (me && me.alive) {
      d.renderPos(me.id, tmp);
      this.camera.position.set(tmp.x, tmp.y + eyeHeightOf(me), tmp.z);
      this.camera.rotation.set(look.pitch, look.yaw, 0, 'YXZ');
      fpv = true;
      this.deathCamT = 0;
      this.updateViewModel(dt, me, look);
    } else if (me && !me.alive) {
      // death cam: rise and look down at where we fell
      this.deathCamT = Math.min(1, this.deathCamT + dt * 0.8);
      d.renderPos(me.id, tmp);
      const a = look.yaw + this.deathCamT * 0.6;
      this.placeOrbitCam(tmp.x, tmp.y + 1.6, tmp.z, Math.sin(a) * 4 * this.deathCamT, 3 * this.deathCamT, Math.cos(a) * 4 * this.deathCamT);
      this.camera.lookAt(tmp.x, tmp.y + 0.5, tmp.z);
    } else {
      // spectator: follow a player (first-person over the shoulder) or overview
      const target = st.players.get(this.spectateTarget);
      if (target && target.alive) {
        d.renderPos(target.id, tmp);
        const back = 3.2;
        const yaw = target.yaw;
        this.placeOrbitCam(tmp.x, tmp.y + 1.7, tmp.z, Math.sin(yaw) * back, 0.6, Math.cos(yaw) * back);
        this.camera.lookAt(tmp.x - Math.sin(yaw) * 6, tmp.y + 1.3 + Math.sin(target.pitch) * 4, tmp.z - Math.cos(yaw) * 6);
        const av = this.avatars.get(target.id); if (av) av.rig.root.visible = true;
      } else {
        const a = this.t * 0.05;
        this.camera.position.set(Math.sin(a) * 30, 22, Math.cos(a) * 30);
        this.camera.lookAt(0, 0, 0);
      }
    }
    // true optical zoom: the magnification of the held sight, eased in with the ADS amount
    const W = me && me.alive ? WEAPONS[weaponIn(me.loadout, me.slot)] : null;
    this.zoom = W ? 1 + (W.adsZoom - 1) * this.adsK : 1;
    if (!fpv) this.adsK = 0;
    const targetFov = (2 * Math.atan(Math.tan((this.fov * Math.PI) / 360) / this.zoom) * 180) / Math.PI;
    if (Math.abs(this.camera.fov - targetFov) > 0.01) { this.camera.fov = targetFov; this.camera.updateProjectionMatrix(); }
    this.draw(fpv);
  }

  private updateViewModel(dt: number, me: ViewPlayer, look: { yaw: number; pitch: number }) {
    this.ensureViewModel(me);
    const vm = this.vm!;
    const W = WEAPONS[vm.id as WeaponId];
    const speed = Math.hypot(me.vel.x, me.vel.z);
    // weapon swap: lower the old one off-screen and raise the new one over its draw time
    if (me.slot !== this.vmSlot) { if (this.vmSlot >= 0) this.drawK = 0; this.vmSlot = me.slot; }
    this.drawK = Math.min(1, this.drawK + dt / Math.max(0.15, W.drawTime));
    const canAim = !W.melee && me.reloadTimer <= 0 && this.drawK > 0.8 && !me.sprinting;
    this.adsK += ((me.aiming && canAim ? 1 : 0) - this.adsK) * Math.min(1, dt * (2.2 / Math.max(0.08, W.adsTime)));
    if (this.adsK > 0.995) this.adsK = 1;
    this.sprintK += ((me.sprinting ? 1 : 0) - this.sprintK) * Math.min(1, dt * 8);
    this.bobPhase += dt * (me.grounded ? speed * 1.6 : 0);
    const bob = Math.min(1, speed / 6) * (1 - this.adsK * 0.9);
    // sway follows look delta (much steadier when aimed)
    const steady = 1 - this.adsK * 0.75;
    const dy = (look.yaw - this.lastYaw), dp = look.pitch - this.lastPitch;
    this.lastYaw = look.yaw; this.lastPitch = look.pitch;
    this.swayX += (Math.max(-0.06, Math.min(0.06, dy * 0.6)) * steady - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (Math.max(-0.06, Math.min(0.06, dp * 0.6)) * steady - this.swayY) * Math.min(1, dt * 10);
    this.recoil = Math.max(0, this.recoil - dt * 6);
    this.kick += (this.recoil - this.kick) * Math.min(1, dt * 30);
    // reload choreography: tilt, drop the magazine (or work the pump), seat a fresh one
    let reloadTilt = 0, magDrop = 0;
    if (me.reloadTimer > 0) {
      const k = 1 - me.reloadTimer / reloadTime(me.loadout, me.slot);
      reloadTilt = Math.sin(Math.min(1, k * 1.15) * Math.PI) * 0.55;
      magDrop = k < 0.35 ? k / 0.35 : k < 0.55 ? 1 : Math.max(0, 1 - (k - 0.55) / 0.3);
    }
    // hip position per weapon class; ADS puts the sight centre exactly on the screen centre
    const sgt = vm.weapon.sight;
    const hip = W.melee ? new THREE.Vector3(0.17, -0.15, -0.33) : vm.id === 'p4' ? new THREE.Vector3(0.17, -0.17, -0.38) : new THREE.Vector3(0.2, -0.2, -0.42);
    const ads = new THREE.Vector3(0, -sgt.y, -sgt.eye - sgt.z);
    const p = hip.lerp(ads, this.adsK);
    p.x += Math.sin(this.bobPhase) * 0.012 * bob - this.swayX * 0.4;
    p.y += Math.abs(Math.cos(this.bobPhase)) * 0.012 * bob + this.swayY * 0.3 - this.sprintK * 0.08 - reloadTilt * 0.06 - (1 - this.drawK) * 0.35;
    p.z += this.kick * (0.06 - this.adsK * 0.03);
    vm.root.position.copy(p);
    let rx = this.kick * (0.12 - this.adsK * 0.07) + this.swayY - this.sprintK * 0.35 + reloadTilt * 0.4 - (1 - this.drawK) * 0.6;
    let ry = this.swayX + this.sprintK * 0.55, rz = -reloadTilt * 0.9 + this.sprintK * 0.25;
    // knife slash: a quick diagonal swipe across the screen
    this.slashT = Math.max(0, this.slashT - dt);
    if (W.melee) {
      const k = this.slashT > 0 ? 1 - this.slashT / 0.28 : 0;
      const sw = this.slashT > 0 ? Math.sin(k * Math.PI) : 0;
      rx += 0.35 - sw * 0.6; ry += 0.35 + (k - 0.5) * sw * 2.2; rz += 0.15 - sw * 0.9;
      vm.root.position.x -= sw * 0.18; vm.root.position.z -= sw * 0.12;
    }
    vm.root.rotation.set(rx, ry, rz);
    if (vm.mag) {
      if (vm.id === 'bv12') { vm.mag.position.z = vm.weapon.magRest.z + magDrop * 0.08; }
      else { vm.mag.position.y = vm.weapon.magRest.y - magDrop * 0.35; vm.mag.visible = magDrop < 0.95; }
    }
    // a scope fills the screen at full aim; the HUD draws the scope overlay
    this.scoped = W.sight === 'scope' && this.adsK > 0.85;
    vm.root.visible = !this.scoped;
    // muzzle flash (dimmer when aimed so it does not hide the target)
    this.flashT -= dt;
    const on = this.flashT > 0;
    vm.flash.material.opacity = on ? 1 - this.adsK * 0.6 : 0;
    vm.flash.material.rotation = Math.random() * 6;
    if (vm.flashLight) vm.flashLight.intensity = on ? 8 : 0;
  }

  // ---- adaptive resolution: weak GPUs drop render resolution instead of frame rate
  private maxRatio = 1;
  private ratio = 1;
  private frameAcc = 0; private frameN = 0;
  /** Feed real frame times; every ~2 s the render resolution steps down when below ~50 fps and back up above ~58. */
  adaptResolution(dt: number) {
    this.frameAcc += dt; this.frameN++;
    if (this.frameAcc < 2) return;
    const fps = this.frameN / this.frameAcc;
    this.frameAcc = 0; this.frameN = 0;
    const min = Math.min(0.6, this.maxRatio);
    let r = this.ratio;
    if (fps < 50 && r > min) r = Math.max(min, r - 0.15);
    else if (fps > 58 && r < this.maxRatio) r = Math.min(this.maxRatio, r + 0.1);
    if (r !== this.ratio) { this.ratio = r; this.renderer.setPixelRatio(r); this.composer?.setPixelRatio(r); this.resize(); }
  }

  private draw(withViewModel: boolean) {
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
    if (withViewModel && this.vm) {
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(this.viewScene, this.viewCam);
      this.renderer.autoClear = true;
    }
  }

  /** Put the camera at pivot + offset, pulled in so it never ends up inside level geometry. */
  private placeOrbitCam(px: number, py: number, pz: number, ox: number, oy: number, oz: number) {
    const len = Math.hypot(ox, oy, oz);
    let k = 1;
    if (len > 1e-3) {
      const dir = v3(ox / len, oy / len, oz / len);
      const hit = this.world.raycast(v3(px, py, pz), dir, len + 0.35);
      if (hit < len + 0.35) k = Math.max(0, hit - 0.35) / len;
    }
    this.camera.position.set(px + ox * k, py + oy * k, pz + oz * k);
  }

  /** Project a world point to screen pixels (null if behind the camera). */
  project(p: Vec3, out: { x: number; y: number }): boolean {
    const v = new THREE.Vector3(p.x, p.y, p.z).project(this.camera);
    if (v.z > 1 || v.z < -1) return false;
    out.x = (v.x * 0.5 + 0.5) * innerWidth; out.y = (-v.y * 0.5 + 0.5) * innerHeight;
    return true;
  }

  private zoneMark: THREE.Group | null = null;
  /** Campaign hold objective: a glowing translucent fence around the zone (null removes it). */
  setZone(z: ZoneDef | null, color = 0xffd34d) {
    if (this.zoneMark) { this.scene.remove(this.zoneMark); this.zoneMark.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } }); this.zoneMark = null; }
    if (!z) return;
    const g = new THREE.Group();
    const w = z.max[0] - z.min[0], d = z.max[1] - z.min[1], h = 1.6; // a knee-to-chest band, not a wall
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const cx = (z.min[0] + z.max[0]) / 2, cz = (z.min[1] + z.max[1]) / 2, cy = z.yMin + 0.6 + h / 2;
    for (const [len, x, zz, rot] of [[w, cx, z.min[1], 0], [w, cx, z.max[1], 0], [d, z.min[0], cz, Math.PI / 2], [d, z.max[0], cz, Math.PI / 2]] as const) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, h), mat.clone());
      m.position.set(x, cy, zz); m.rotation.y = rot; g.add(m);
    }
    g.userData.zone = true;
    this.zoneMark = g;
    this.scene.add(g);
  }
  /** Pulse / recolour the zone fence: 'capturing' (gold), 'contested' (red) or idle (dim). */
  zoneState(state: 'idle' | 'capturing' | 'contested', t: number) {
    if (!this.zoneMark) return;
    const col = state === 'contested' ? 0xff4a4a : 0xffd34d;
    const op = state === 'idle' ? 0.06 : 0.09 + 0.05 * Math.sin(t * 6);
    for (const c of this.zoneMark.children) { const m = (c as THREE.Mesh).material as THREE.MeshBasicMaterial; m.color.setHex(col); m.opacity = op; }
  }

  clearMatch() {
    this.setZone(null);
    for (const av of this.avatars.values()) this.scene.remove(av.rig.root);
    this.avatars.clear();
    this.effects.clear();
    this.adsK = 0; this.zoom = 1; this.scoped = false; this.vmSlot = -1; this.drawK = 1;
  }

  get adsAmount() { return this.adsK; }
}
