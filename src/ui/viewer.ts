import type { Head } from '../core/head';
import { clamp } from '../core/math';
import type { Hair } from '../hair/grow';
import { DrawOpts, Look, Stage } from '../hair/gl';
import type { Frame, Light } from '../photo/frame';

const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const FULL = 30;

/** Zeigt die echten Fotos rundum und zeichnet die Haare hinein; verfeinert das Bild, sobald man stillhält */
export class Viewer {
  readonly stage: Stage;
  frames: Frame[] = [];
  top: Frame | null = null;
  full = false;
  min = -180;
  max = 180;
  look: Look | null = null;
  exposure = 1;
  /** neue Ansicht liegt auf der Bühne */
  onFrame: (f: Frame) => void = () => {};
  onAngle: (a: number) => void = () => {};
  private light!: Light;
  private a = 0;
  private split = 0;
  private busy = false;
  private moved = 0;
  private raf = 0;
  private slow = 0;
  private lastT = 0;
  private showTop = false;
  private spin: { to: number; t: number; from: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas);
    const tick = (t: number) => { this.raf = requestAnimationFrame(tick); this.step(t); };
    this.raf = requestAnimationFrame(tick);
  }
  setScan(frames: Frame[], full: boolean, light: Light, head: Head) {
    this.frames = frames.filter((f) => f.role === 'turn');
    this.top = frames.find((f) => f.role === 'top') ?? null;
    this.full = full;
    const y = this.frames.map((f) => f.yaw);
    this.min = full ? -180 : Math.min(...y);
    this.max = full ? 180 : Math.max(...y);
    this.light = light;
    this.stage.setHead(head);
    this.showTop = false;
    this.angle = 0;
  }
  setHair(h: Hair) { this.stage.setHair(h); this.dirty(); }
  setLook(l: Look, exposure: number) { this.look = l; this.exposure = exposure; this.dirty(); }
  setSplit(s: number) { this.split = s; const f = this.frame; if (this.done && f) this.stage.resplit(f, s); }
  private done = 0;
  private shown: Frame | null = null;
  private dirty() { this.done = 0; }
  get angle() { return this.a; }
  set angle(v: number) {
    const n = this.full ? wrap(v) : clamp(v, this.min, this.max);
    if (n !== this.a || this.showTop) { const f = this.frame; this.a = n; this.showTop = false; if (this.frame !== f) this.dirty(); this.moved = performance.now(); }
    this.onAngle(n);
  }
  setTop(on: boolean) { if (this.top) { this.showTop = on; this.dirty(); } }
  /** sanft zu einem Winkel drehen */
  turnTo(v: number) { const d = this.full ? wrap(v - this.a) : v - this.a; this.spin = { from: this.a, to: this.a + d, t: performance.now() }; }
  stop() { this.spin = null; }

  nearest(a: number): Frame { let b = this.frames[0], m = 1e9; for (const f of this.frames) { const d = Math.abs(wrap(f.yaw - a)); if (d < m) { m = d; b = f; } } return b; }
  get frame(): Frame | null { return this.showTop && this.top ? this.top : this.frames.length ? this.nearest(this.a) : null; }

  private step(t: number) {
    const dt = t - this.lastT;
    this.lastT = t;
    if (this.spin) {
      const s = this.spin, k = clamp((performance.now() - s.t) / (260 + Math.abs(s.to - s.from) * 5)), e = k * k * (3 - 2 * k);
      this.angle = s.from + (s.to - s.from) * e;
      if (k >= 1) this.spin = null;
    }
    const f = this.frame;
    if (!f || !this.look || !this.stage.ready || this.busy || this.done >= FULL || document.hidden) return;
    if (!f.photo.now || !f.plate.now) {
      this.busy = true;
      void this.stage.load(f).catch(() => undefined).then(() => { this.busy = false; });
      return;
    }
    // Leistung beobachten: lange Bilder → weniger Durchgänge je Bild
    if (this.done) this.slow = this.slow * 0.8 + (dt > 45 ? 1 : 0) * 0.2;
    const moving = performance.now() - this.moved < 130, n = !this.done ? (this.slow > 0.5 ? 2 : 4) : this.slow > 0.5 ? 1 : 3;
    if (moving && this.done >= 4) return;
    this.done = this.stage.draw(f, this.light, this.look, { passes: n, split: this.split, exposure: this.exposure });
    if (f !== this.shown) { this.shown = f; this.onFrame(f); }
    if (this.done >= FULL) this.ahead();
  }
  /** Nachbaransichten vorab laden, damit das Drehen flüssig beginnt */
  private ahead() { for (const d of [8, -8, 16, -16]) { const f = this.nearest(this.a + d); void f.plate.get().catch(() => undefined); } }

  /** Fertiges Bild einer Ansicht als eigene Leinwand */
  async still(f: Frame, o: Partial<DrawOpts> = {}): Promise<HTMLCanvasElement> {
    this.busy = true;
    try {
      await this.stage.load(f);
      this.stage.invalidate();
      const N = o.passes ?? 22;
      for (let i = 0; i < N; i += 4) { this.stage.draw(f, this.light, this.look!, { passes: 4, split: o.split ?? 0, exposure: this.exposure }); await new Promise((r) => setTimeout(r)); }
      const c = document.createElement('canvas');
      c.width = this.stage.canvas.width; c.height = this.stage.canvas.height;
      c.getContext('2d')!.drawImage(this.stage.canvas, 0, 0);
      return c;
    } finally { this.busy = false; this.stage.invalidate(); this.dirty(); }
  }
  destroy() { cancelAnimationFrame(this.raf); }
}
