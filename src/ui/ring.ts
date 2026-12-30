import { BINS, Mode, Status } from '../scan/session';

const GO = '#3ddc8e', TAU = Math.PI * 2;
const ease = (a: number, b: number, dt: number, ms: number) => a + (b - a) * (1 - Math.exp(-dt / ms));

/**
 * Sucherbild über der Kamera: abgedunkelter Rand, Oval für den Kopf und der Ring aus 48 Blickwinkeln.
 * Läuft in eigenem Takt, damit alles weich bleibt, auch wenn die Gesichtserkennung nur ein paar Bilder je Sekunde schafft.
 */
export class Ring {
  s: Status | null = null;
  private lit = new Float32Array(BINS);
  private prog = 0;
  private good = 0;
  private turn = 0;
  private wide = 0;
  private last = 0;
  private raf = 0;
  private ry = 0;
  private cy = 0;
  /** `room`: freier Platz zwischen Kopfzeile und Text (oben, unten) in Pixeln */
  constructor(private c: HTMLCanvasElement, private mode: Mode, private mirror: boolean, private room: () => number[]) {
    const tick = (t: number) => { this.raf = requestAnimationFrame(tick); this.draw(t, Math.min(100, t - this.last)); this.last = t; };
    this.raf = requestAnimationFrame(tick);
  }
  stop() { cancelAnimationFrame(this.raf); }

  private draw(t: number, dt: number) {
    const { c, s } = this, r = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, H = c.clientHeight, g = c.getContext('2d')!;
    if (!w || !H) return;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(H * r)) { c.width = Math.round(w * r); c.height = Math.round(H * r); }
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, w, H);
    const ph = s?.phase ?? 'front', turning = ph === 'turn' || ph === 'done', cx = w / 2, [top, bot] = this.room(), want = Math.max(90, Math.min((w / 2 - 48) / 0.77, (bot - top) / 2 - 60)), dir = this.mirror ? 1 : -1;
    this.ry = this.ry ? ease(this.ry, want, dt, 220) : want;
    this.cy = this.cy ? ease(this.cy, (top + bot) / 2, dt, 220) : (top + bot) / 2;
    const { ry, cy } = this, rx = ry * 0.77;
    this.prog = s ? (s.progress < this.prog - 0.3 ? s.progress : ease(this.prog, s.progress, dt, 120)) : 0;
    this.good = ease(this.good, s && !s.hint && s.face ? 1 : 0, dt, 160);
    this.wide = ease(this.wide, turning ? 1 : 0, dt, 260);
    if (s) this.turn = ease(this.turn, s.turn, dt, 90);

    // ---- Abdunklung mit weichem Rand
    const veil = () => { g.beginPath(); g.rect(0, 0, w, H); g.ellipse(cx, cy, rx, ry, 0, 0, TAU, true); g.fill(); };
    g.fillStyle = 'rgba(12,16,19,.62)';
    veil();

    // ---- Oval
    const k = this.wide;
    g.lineCap = 'round';
    if (k < 0.98) {
      g.globalAlpha = 1 - k;
      g.lineWidth = 3; g.strokeStyle = `rgba(255,255,255,${0.55 + 0.35 * this.good})`;
      g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, TAU); g.stroke();
      if (this.prog > 0.01) {
        g.lineWidth = 9; g.strokeStyle = GO;
        g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, this.prog)); g.stroke();
      }
      g.globalAlpha = 1;
    }
    /** drei laufende Pfeilspitzen */
    const arrows = (x: number, y: number, ang: number, size: number) => {
      g.save(); g.translate(x, y); g.rotate(ang); g.lineWidth = size * 0.3; g.lineJoin = 'round'; g.strokeStyle = '#fff';
      for (let i = 0; i < 3; i++) {
        const u = (t / 900 - i * 0.18) % 1;
        g.globalAlpha = 0.25 + 0.75 * Math.max(0, Math.sin(u * Math.PI)) ** 2;
        g.beginPath(); g.moveTo(size * (i * 0.95 - 1.4), -size * 0.62); g.lineTo(size * (i * 0.95 - 0.8), 0); g.lineTo(size * (i * 0.95 - 1.4), size * 0.62); g.stroke();
      }
      g.restore();
    };
    const z = ry * 0.085;
    if (ph === 'hairline') for (const e of [-1, 0, 1]) arrows(cx + e * rx * 0.42, cy - ry * (0.66 - Math.abs(e) * 0.08), -Math.PI / 2 + e * 0.35, z);
    if (ph === 'down') for (const e of [-1, 1]) arrows(cx + e * (rx + z * 2.6), cy + ry * 0.25, Math.PI / 2, z * 1.2);
    if (ph === 'top') arrows(cx, cy + ry * 0.55, Math.PI / 2, z * 1.3);
    if (k < 0.02 || !s) return;

    // ---- Ring von oben gesehen: vorn = unten
    const R0 = rx + 12, L = Math.min(30, w / 2 - R0 - 6), quick = this.mode === 'schnell';
    g.save(); g.translate(cx, cy); g.scale(1, ry / rx); g.globalAlpha = k;
    for (let i = 0; i < BINS; i++) {
      const deg = (i * 360) / BINS, side = deg > 180 ? 360 - deg : deg;
      if (quick && side > 80) continue;
      this.lit[i] = ease(this.lit[i], s.bins[i] ? 1 : 0, dt, 170);
      const v = this.lit[i], pop = Math.sin(Math.min(1, v) * Math.PI) * 7, len = L * (0.42 + 0.5 * v) + pop;
      g.save(); g.rotate(Math.PI / 2 + dir * ((deg * Math.PI) / 180));
      g.lineWidth = ((TAU * R0) / BINS) * 0.56;
      g.strokeStyle = v > 0.5 ? GO : `rgba(255,255,255,${0.34 + v})`;
      g.beginPath(); g.moveTo(R0 + 4, 0); g.lineTo(R0 + 4 + len, 0); g.stroke();
      g.restore();
    }
    // aktuelle Blickrichtung
    const a = Math.PI / 2 + dir * ((this.turn * Math.PI) / 180);
    g.rotate(a);
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(R0 - 3, 0); g.lineTo(R0 - 19, -10); g.lineTo(R0 - 19, 10); g.closePath(); g.fill();
    g.restore();
    if (quick && s.progress < 0.9) { arrows(cx + rx * 0.62, cy + ry * 0.78, 0, z * 0.8); arrows(cx - rx * 0.62, cy + ry * 0.78, Math.PI, z * 0.8); }
  }
}
