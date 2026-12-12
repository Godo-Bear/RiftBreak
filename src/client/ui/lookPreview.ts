import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { animateOperator, buildOperator, setRigWeapon, type CharacterRig } from '../render/models';

/**
 * Turntable preview of an operator for the Appearance screen: its own small renderer, so the menu
 * backdrop keeps running behind it. Drag to turn. Call dispose() when the screen closes.
 */
export class LookPreview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  private rig: CharacterRig | null = null;
  private yaw = -0.45;
  private drag: number | null = null;
  private raf = 0;
  private last = performance.now();

  private spin: boolean;
  private rest = -0.45;
  private weapon: string = 'vk7';
  private skin = 0;

  /** `stage`: draw the floor disc. `spin`: turn slowly on its own. `yaw`: starting angle. */
  constructor(private canvas: HTMLCanvasElement, opts: { stage?: boolean; spin?: boolean; yaw?: number } = {}) {
    this.spin = opts.spin ?? true;
    if (opts.yaw !== undefined) this.yaw = this.rest = opts.yaw;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pm.dispose();
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3430, 1.2));
    const key = new THREE.DirectionalLight(0xfff1e0, 2.2); key.position.set(2, 3, -2); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc8ff, 1.2); rim.position.set(-2, 2, 2); this.scene.add(rim);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(0.7, 40), new THREE.MeshStandardMaterial({ color: 0x1a1f26, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; if (opts.stage ?? true) this.scene.add(floor);
    this.camera.position.set(0, 1.15, -4.1); this.camera.lookAt(0, 0.95, 0);
    canvas.addEventListener('pointerdown', (e) => { this.drag = e.clientX; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => { if (this.drag !== null) { this.yaw += (e.clientX - this.drag) * 0.012; this.drag = e.clientX; } });
    canvas.addEventListener('pointerup', () => { this.drag = null; });
    const loop = () => { this.raf = requestAnimationFrame(loop); this.frame(); };
    loop();
  }

  set(team: number, armor: number, look: number, skin: number, weapon = this.weapon) {
    this.weapon = weapon; this.skin = skin;
    if (this.rig) this.scene.remove(this.rig.root);
    this.rig = buildOperator(team, armor, look);
    setRigWeapon(this.rig, weapon as Parameters<typeof setRigWeapon>[1], skin);
    this.scene.add(this.rig.root);
  }

  private frame() {
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w && h && (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.round(h * this.renderer.getPixelRatio()))) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    }
    if (this.drag === null) {
      if (this.spin) this.yaw += dt * 0.35;
      else this.yaw += (this.rest - this.yaw) * Math.min(1, dt * 1.5); // drift back to the pose
    }
    if (this.rig) {
      setRigWeapon(this.rig, this.weapon as Parameters<typeof setRigWeapon>[1], this.skin); // no-op unless a weapon model just loaded
      this.rig.root.rotation.y = this.yaw;
      animateOperator(this.rig, dt, 0, -0.15, false, true, true);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
