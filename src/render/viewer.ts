import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LIGHT } from './lights';

export type ViewName = 'front' | 'left' | 'right' | 'back' | 'top' | 'three';

export class Viewer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  head: THREE.Object3D | null = null;
  hair: THREE.Object3D | null = null;
  target = new THREE.Vector3(0, 3.2, -3.4);
  private anim: { from: THREE.Vector3; to: THREE.Vector3; t: number } | null = null;
  private dirty = true;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(28, 1, 1, 500);
    this.camera.position.set(0, 5, 74);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.minDistance = 26;
    this.controls.maxDistance = 120;
    this.controls.minPolarAngle = 0.05;
    this.controls.maxPolarAngle = 1.85;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => (this.dirty = true));
    this.controls.addEventListener('start', () => (this.anim = null));
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.setView('three', false);
    const loop = () => {
      requestAnimationFrame(loop);
      this.tick();
    };
    loop();
  }

  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Auf schmalen Bildschirmen weiter weg, damit der ganze Kopf sichtbar ist
    this.camera.fov = w / h < 0.8 ? 36 : 28;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  set(group: 'head' | 'hair', obj: THREE.Object3D | null) {
    const old = this[group];
    if (old) this.scene.remove(old);
    this[group] = obj;
    if (obj) this.scene.add(obj);
    this.dirty = true;
  }

  invalidate() {
    this.dirty = true;
  }

  setView(v: ViewName, animate = true) {
    const d = this.camera.position.distanceTo(this.controls.target) || 74;
    const dirs: Record<ViewName, THREE.Vector3> = {
      front: new THREE.Vector3(0, 0.06, 1),
      left: new THREE.Vector3(1, 0.06, 0.02),
      right: new THREE.Vector3(-1, 0.06, 0.02),
      back: new THREE.Vector3(0, 0.12, -1),
      top: new THREE.Vector3(0, 1, 0.35),
      three: new THREE.Vector3(0.62, 0.16, 0.78),
    };
    const to = this.controls.target.clone().add(dirs[v].normalize().multiplyScalar(d));
    if (!animate) {
      this.camera.position.copy(to);
      this.controls.update();
      this.dirty = true;
      return;
    }
    this.anim = { from: this.camera.position.clone(), to, t: 0 };
  }

  autoRotate(on: boolean) {
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 1.6;
  }

  private tick() {
    if (this.anim) {
      this.anim.t = Math.min(1, this.anim.t + 0.06);
      const e = 1 - Math.pow(1 - this.anim.t, 3);
      // auf Kugel interpolieren
      const c = this.controls.target;
      const a = this.anim.from.clone().sub(c), b = this.anim.to.clone().sub(c);
      const r = THREE.MathUtils.lerp(a.length(), b.length(), e);
      const dir = a.normalize().lerp(b.normalize(), e);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      this.camera.position.copy(c).add(dir.normalize().multiplyScalar(r));
      if (this.anim.t >= 1) this.anim = null;
      this.dirty = true;
    }
    const moving = this.controls.update();
    if (moving || this.controls.autoRotate) this.dirty = true;
    if (!this.dirty) return;
    // Studiolicht: oben rechts vor der Kamera
    const q = this.camera.quaternion;
    LIGHT.key.set(0.55, 0.7, 0.75).applyQuaternion(q).normalize();
    LIGHT.fill.set(-0.8, 0.05, 0.45).applyQuaternion(q).normalize();
    this.renderer.render(this.scene, this.camera);
    this.dirty = false;
  }

  snapshot(w = 480): string {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const c = document.createElement('canvas');
    const k = w / src.width;
    c.width = w;
    c.height = Math.round(src.height * k);
    const g = c.getContext('2d')!;
    g.fillStyle = getComputedStyle(this.host).getPropertyValue('--stage').trim() || '#e9e6e1';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }
}
