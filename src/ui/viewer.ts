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
  onAngle: (a: number) => void = () => {};
  private light!: Light;
  private a = 0;
  private split = 0;
  private busy = false;
  private moved = 0;
  private raf = 0;
  private slow = 0;
  /** im letzten Takt Haare gezeichnet? */
  private drew = false;
  private lastT = 0;
  private showTop = false;
  private spin: { to: number; t: number; from: number; ms: number } | null = null;
  private done = 0;
  /** scharfe Fassung der gezeigten Ansicht liegt schon im Bild */
  private crisp = false;
  private run = 0;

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
    this.stage.dropSmall();
    this.showTop = false;
    this.spin = null;
    this.angle = 0;
    this.warm();
  }
  setHair(l: Hair[], parts?: number) { this.stage.setHair(l, parts); this.dirty(); }
  addHair(h: Hair) { this.stage.addHair(h); if (this.done > 12) this.done = 12; }
  setLook(l: Look, exposure: number) { this.look = l; this.exposure = exposure; this.dirty(); }
  setSplit(s: number) {
    const only = this.split >= 1, swap = s > 0 !== this.split > 0 || s >= 1 !== only;
    this.split = s;
    if (swap) { this.crisp = false; this.warm(); }
    const f = this.frame;
    if (this.done && f && !only && s < 1 && this.stage.has(f, s)) this.stage.resplit(f, s); else this.dirty();
  }
  private dirty() { this.done = 0; }
  get angle() { return this.a; }
  set angle(v: number) {
    const n = this.full ? wrap(v) : clamp(v, this.min, this.max);
    if (n !== this.a || this.showTop) { const f = this.frame; this.a = n; this.showTop = false; if (this.frame !== f) { this.dirty(); this.crisp = false; } this.moved = performance.now(); }
    this.onAngle(n);
  }
  setTop(on: boolean) { if (this.top) { this.showTop = on; this.crisp = false; this.dirty(); } }
  /** sanft zu einem Winkel drehen */
  turnTo(v: number) { const d = this.full ? wrap(v - this.a) : clamp(v, this.min, this.max) - this.a; this.spin = { from: this.a, to: this.a + d, t: performance.now(), ms: 260 + Math.abs(d) * 5 }; }
  /** einmal rundherum zeigen (oder zur einen und anderen Seite) */
  async show(ms = 5200) {
    const s = async (to: number, t: number) => { const me = { from: this.a, to, t: performance.now(), ms: t }; this.spin = me; while (this.spin === me) await new Promise((r) => setTimeout(r, 40)); return performance.now() - me.t >= t - 20; };
    if (this.full) return void (await s(360, ms));
    if (await s(this.min * 0.8, ms * 0.3) && await s(this.max * 0.8, ms * 0.45)) await s(0, ms * 0.25);
  }
  stop() { this.spin = null; }

  nearest(a: number): Frame { let b = this.frames[0], m = 1e9; for (const f of this.frames) { const d = Math.abs(wrap(f.yaw - a)); if (d < m) { m = d; b = f; } } return b; }
  get frame(): Frame | null { return this.showTop && this.top ? this.top : this.frames.length ? this.nearest(this.a) : null; }

  /** Alle Ansichten klein vorladen, von der aktuellen aus nach außen */
  private warm() {
    const me = ++this.run, a = this.a, list = [...this.frames].sort((x, y) => Math.abs(wrap(x.yaw - a)) - Math.abs(wrap(y.yaw - a)));
    void (async () => {
      for (const f of list) for (const p of [this.split < 1 ? f.plate : null, this.split > 0 ? f.photo : null]) {
        if (!p || this.stage.hasSmall(p)) continue;
        await this.stage.preload(p).catch(() => undefined);
        if (me !== this.run) return;
        // Bedienung geht vor
        await new Promise((r) => setTimeout(r, performance.now() - this.moved < 200 ? 30 : 4));
      }
    })();
  }

  private step(t: number) {
    const dt = t - this.lastT;
    this.lastT = t;
    if (this.spin) {
      const s = this.spin, k = clamp((performance.now() - s.t) / s.ms), e = k * k * (3 - 2 * k);
      this.angle = s.from + (s.to - s.from) * e;
      if (k >= 1) this.spin = null;
    }
    const f = this.frame;
    if (!f || !this.look || !this.stage.ready || this.busy || document.hidden) return;
    const still = performance.now() - this.moved > 110;
    // Nichts da: entpacken. Kleine Fassung da: sofort zeichnen, die scharfe kommt nach, sobald man stillhält.
    if (!this.crisp && (still || !this.stage.has(f, this.split))) {
      if (this.stage.sharp(f, this.split)) { this.crisp = true; if (this.split >= 1) this.dirty(); else if (this.done) this.stage.resplit(f, this.split); }
      else {
        this.busy = true;
        void this.stage.load(f, this.split).catch(() => undefined).then(() => { this.busy = false; });
        return;
      }
    }
    if (this.done >= FULL) return;
    // Leistung beobachten: Folgt auf gezeichnete Bilder ein langes Bild, dann weniger Durchgänge
    if (this.drew) this.slow = this.slow * 0.8 + (dt > 30 ? 1 : 0) * 0.2;
    this.drew = false;
    if (!still && this.done >= 4) return;
    const lazy = this.slow > 0.45, n = !still ? (lazy ? 1 : 3) : !this.done ? (lazy ? 2 : 4) : lazy ? 1 : 3;
    this.drew = this.split < 1;
    this.done = this.split >= 1 ? this.photoOnly(f) : this.stage.draw(f, this.light, this.look, { passes: n, split: this.split, exposure: this.exposure });
  }
  /** Nur das echte Foto zeigen: keine Haare rechnen */
  private photoOnly(f: Frame) { this.stage.photo(f); return FULL; }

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
