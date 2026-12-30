import { initPose, pitchOf, yawOf, focal } from '../core/camera';
import { Template } from '../core/head';
import { clamp } from '../core/math';
import { makeCanvas, Pic } from '../core/pic';

export type Mode = 'rundum' | 'schnell' | 'video';
export type Phase = 'front' | 'hairline' | 'down' | 'turn' | 'top' | 'done';
export const BINS = 48;

/** Ein gespeichertes Einzelbild: Ausschnitt um den Kopf + Landmarken im Ausschnitt */
export interface Key {
  pic: Pic;
  w: number;
  h: number;
  /** Bildmitte und Brennweite des Kamerabilds in Pixeln des Ausschnitts */
  f: number;
  cx: number;
  cy: number;
  lm: Float32Array | null;
  turn: number;
  role: 'turn' | 'hairline' | 'top';
  score: number;
  /** aufsummierter Bildfluss, für die spätere Winkelkorrektur */
  acc: number;
  t: number;
}
/** Live-Prüfung: -1 zu wenig, 0 gut, 1 zu viel */
export interface Checks { light: number; dist: number; mid: boolean; front: boolean }
export interface Status {
  phase: Phase;
  check: Checks;
  /** Gesicht im Kamerabild: Mitte und halbe Kopfhöhe in Pixeln */
  at: { x: number; y: number; r: number } | null;
  yaw: number;
  turn: number;
  bins: boolean[];
  coverage: number;
  face: boolean;
  /** Fortschritt innerhalb der Phase 0..1 */
  progress: number;
  hint: string;
}
/** Messfeld am Oberkopf: fein genug, um die Haarstruktur wandern zu sehen */
const A = 128, SPAN = 1.15;
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

export class Session {
  phase: Phase;
  keys: (Key | null)[] = new Array(BINS).fill(null);
  extra: Key[] = [];
  closed = false;
  private closedAt = 0;
  private pend: Promise<unknown>[] = [];
  private turn = 0;
  private acc = 0;
  private lost: { turn: number; acc: number; t: number } | null = null;
  private gain = { yaw: 0, flow: 0 };
  /** Vergleichsbild: bleibt mehrere Bilder stehen, damit auch langsame Drehung messbar ist */
  private ref: { G: Float32Array; s: number; age: number } | null = null;
  private back: Key[] = [];
  private backAt = { acc: 0, t: 0 };
  private box: { x: number; y: number; r: number } | null = null;
  private lastYaw: number | null = null;
  private yaw = 0;
  private pitch0 = 0;
  private hold = 0;
  private t0 = 0;
  private lastT = 0;
  private best: { score: number; key: Promise<Key> } | null = null;
  private g = makeCanvas(A, A).getContext('2d', { willReadFrequently: true })!;
  private luma = 128;
  private faceL = 128;
  private check: Checks = { light: 0, dist: 0, mid: false, front: false };

  constructor(readonly mode: Mode, private tp: Template) {
    this.phase = mode === 'video' ? 'turn' : 'front';
  }

  private pose(lm: Float32Array, w: number, h: number) {
    const uv = new Float32Array(956);
    for (let i = 0; i < 478; i++) { uv[i * 2] = lm[i * 3] * w; uv[i * 2 + 1] = lm[i * 3 + 1] * h; }
    const start = this.lastYaw === null ? undefined : [this.lastYaw, this.lastYaw > 0 ? -60 : 60];
    return initPose(this.tp.A, uv, ONES, focal(w, h), w / 2, h / 2, start);
  }

  /** Waagerechter Bildfluss am Oberkopf in Vielfachen des Kopfradius */
  private flow(src: CanvasImageSource, sharp: { v: number }): number {
    const b = this.box!, g = this.g, s = b.r * SPAN;
    g.drawImage(src, b.x - s / 2, b.y - b.r * 0.85, s, s, 0, 0, A, A);
    const d = g.getImageData(0, 0, A, A).data, L = new Float32Array(A * A), G = new Float32Array(A * A);
    let mean = 0;
    for (let i = 0; i < L.length; i++) { L[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11; mean += L[i]; }
    this.luma = mean / L.length;
    let e = 0;
    for (let y = 1; y < A - 1; y++) for (let x = 1; x < A - 1; x++) {
      const i = y * A + x, v = L[i] * 4 - L[i - 1] - L[i + 1] - L[i - A] - L[i + A];
      G[i] = clamp(v, -30, 30);
      e += v * v;
    }
    sharp.v = Math.sqrt(e / L.length) / (12 + this.luma * 0.1);
    // etwas glätten: Rauschen soll nicht mitzählen
    const S = new Float32Array(A * A);
    for (let y = 1; y < A - 1; y++) for (let x = 1; x < A - 1; x++) { const i = y * A + x; S[i] = (G[i] * 4 + (G[i - 1] + G[i + 1] + G[i - A] + G[i + A]) * 2 + G[i - A - 1] + G[i - A + 1] + G[i + A - 1] + G[i + A + 1]) / 16; }
    const r = this.ref;
    if (!r) { this.ref = { G: S, s: 0, age: 0 }; return 0; }
    const M = 20, cost: number[] = [];
    for (let k = -M; k <= M; k++) {
      let c = 0;
      for (let y = 4; y < 112; y += 2) for (let x = M; x < A - M; x++) c += Math.abs(S[y * A + x] - r.G[y * A + x - k]);
      cost.push(c);
    }
    let m = 0;
    cost.forEach((c, i) => { if (c < cost[m]) m = i; });
    let sub = 0;
    if (m > 0 && m < 2 * M) { const a = cost[m - 1], b2 = cost[m], c = cost[m + 1]; sub = clamp((a - c) / (2 * (a - 2 * b2 + c) || 1), -0.5, 0.5); }
    const cur = m - M + sub, dx = cur - r.s;
    r.s = cur;
    if (Math.abs(cur) > 8 || ++r.age > 6) this.ref = { G: S, s: 0, age: 0 };
    return dx * (SPAN / A);
  }

  push(src: HTMLVideoElement | HTMLCanvasElement, w: number, h: number, lm: Float32Array | null, t: number): Status {
    if (!this.t0) this.t0 = t;
    const dt = Math.min(200, this.lastT ? t - this.lastT : 33);
    this.lastT = t;
    let face = false, pitch = 0, size = 0;
    if (lm) {
      const r = this.pose(lm, w, h), y = yawOf(r.cam.R);
      size = r.cam.f / r.cam.t[2];
      face = r.err < size * 0.55 && Math.abs(y) < 82;
      if (face) { const o = this.yaw; this.yaw = y; face = this.skinny(src, w, h, lm); if (!face) this.yaw = o; }
      if (face) { this.yaw = y; pitch = pitchOf(r.cam.R); const c = r.cam; this.box = { x: (c.f * c.t[0]) / c.t[2] + c.cx, y: (c.f * c.t[1]) / c.t[2] + c.cy, r: size * 8.2 }; }
    }
    if (!this.box) return this.status(false, 0, 'Gesicht in den Rahmen halten');
    const sh = { v: 0 }, fl = this.flow(src, sh) * 57.3;
    this.acc += fl;
    let good = face && Math.abs(this.yaw) < 66;
    if (good && this.lost) good = this.real(t);
    else this.again = null;
    if (good) {
      if (this.lost) {
        const side = Math.sign(wrap(this.lost.turn)) || 1, other = Math.sign(this.yaw) === -side;
        if (other) {
          // Auf der anderen Seite wieder aufgetaucht = einmal herum. Winkel der Rückseite auf die wahre Drehung strecken.
          const l = this.lost, span = side * ((((this.yaw - l.turn) * side) % 360) + 360) % 360, full = this.acc - l.acc, w = clamp((Math.abs(full / span) - 0.45) / 0.3) * (full * span > 0 ? 1 : 0);
          for (const k of this.back) k.turn = l.turn + span * (((k.t - l.t) / Math.max(1, t - l.t)) * (1 - w) + (full ? clamp((k.acc - l.acc) / full) : 0) * w);
          this.keys = this.keys.map((k) => (k && !k.lm ? null : k));
          for (const k of this.back) this.keys.push(k);
          this.turn = l.turn + span;
          if (!this.closed) this.closedAt = t;
          this.closed = true;
        } else this.turn += wrap(this.yaw - this.turn);
        this.back = [];
        this.lost = null;
        this.rebin();
      } else {
        const d = this.lastYaw === null ? 0 : this.yaw - this.lastYaw;
        if (this.phase === 'turn' && Math.abs(d) > 0.35 && Math.abs(d) < 25) { this.move.deg += Math.abs(d); this.move.ms += dt; }
        if (Math.abs(this.yaw) < 45 && Math.abs(fl) > 0.3 && Math.sign(d) === Math.sign(fl)) { this.gain.yaw += Math.abs(d); this.gain.flow += Math.abs(fl); }
        this.turn += wrap(this.yaw - this.turn);
      }
      this.lastYaw = this.yaw;
    } else {
      if (!this.lost && this.lastYaw !== null && this.phase === 'turn') { this.lost = { turn: this.turn, acc: this.acc - fl, t };
        this.again = null; this.back = []; this.backAt = { acc: this.acc, t }; }
      const g = this.gain.flow > 25 ? clamp(this.gain.yaw / this.gain.flow, 0.6, 1.7) : 1.1;
      this.turn += fl * g;
    }
    const speed = Math.abs(fl) / Math.max(dt, 10) * 1000;
    const score = sh.v / (1 + (speed / 90) ** 2);
    return this.step(src, w, h, face ? lm : null, t, dt, score, speed, size, pitch, face);
  }

  private again: { n: number; yaw: number; edge: boolean } | null = null;
  private move = { deg: 0, ms: 0 };
  /**
   * Gesicht nach einer Lücke wirklich wieder da? Am Hinterkopf und im Profil erfindet die Erkennung
   * manchmal gespiegelte Gesichter. Deshalb: mehrere stimmige Bilder und genug Zeit für den Weg hintenherum.
   */
  private real(t: number): boolean {
    const l = this.lost!, a = this.again, side = Math.sign(wrap(l.turn)) || 1;
    if (Math.sign(this.yaw) === -side && Math.abs(this.yaw) > 20) {
      const gap = 360 - Math.abs(wrap(l.turn)) - Math.abs(this.yaw), w = this.move.ms > 300 ? this.move.deg / this.move.ms : 0;
      if (w && t - l.t < (0.45 * gap) / w) { this.again = null; return false; }
    }
    // Ein echtes Gesicht taucht am Rand (im Halbprofil) wieder auf, nicht plötzlich von vorn
    const n = a && Math.abs(this.yaw - a.yaw) < 22 ? a.n + 1 : 1, edge = (a && a.n ? a.edge : false) || Math.abs(this.yaw) > 32;
    this.again = { n, yaw: this.yaw, edge };
    return n >= (edge ? 3 : 14);
  }
  private tone: { c: number[]; n: number } | null = null;
  private tg = makeCanvas(24, 24).getContext('2d', { willReadFrequently: true })!;
  /** Ist unter den Gesichtspunkten wirklich Haut (wie im Frontbild) oder nur Haar? */
  private skinny(src: HTMLVideoElement | HTMLCanvasElement, w: number, h: number, lm: Float32Array): boolean {
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (let i = 0; i < 468; i++) { x0 = Math.min(x0, lm[i * 3]); x1 = Math.max(x1, lm[i * 3]); y0 = Math.min(y0, lm[i * 3 + 1]); y1 = Math.max(y1, lm[i * 3 + 1]); }
    this.tg.drawImage(src, x0 * w, y0 * h, Math.max(2, (x1 - x0) * w), Math.max(2, (y1 - y0) * h), 0, 0, 24, 24);
    const d = this.tg.getImageData(0, 0, 24, 24).data, m = [0, 0, 0], P = [50, 280, 205, 425, 1, 5, 151, 199, 117, 346];
    const c = P.map((p) => { const i = (clamp(Math.floor(((lm[p * 3 + 1] - y0) / (y1 - y0)) * 24), 0, 23) * 24 + clamp(Math.floor(((lm[p * 3] - x0) / (x1 - x0)) * 24), 0, 23)) * 4; return [d[i], d[i + 1], d[i + 2]]; }).sort((a, b) => a[1] - b[1]);
    // mittlere Hälfte: einzelne Punkte dürfen im Schatten oder unter Haaren liegen
    for (const q of c.slice(3, 8)) for (let k = 0; k < 3; k++) m[k] += q[k] / 5;
    this.faceL = this.faceL * 0.8 + ((m[0] + m[1] + m[2]) / 3) * 0.2;
    const t = this.tone;
    if (!t || t.n < 4) { if (Math.abs(this.yaw) < 45) this.tone = t ? { c: t.c.map((v, k) => (v * t.n + m[k]) / (t.n + 1)), n: t.n + 1 } : { c: m, n: 1 }; return true; }
    const sum = (v: number[]) => v[0] + v[1] + v[2] + 1, L = sum(m) / sum(t.c), dc = Math.hypot(...m.map((v, k) => v / sum(m) - t.c[k] / sum(t.c)));
    const ok = L > 0.55 && L < 1.8 && dc < 0.075;
    if (ok && Math.abs(this.yaw) < 30) t.c = t.c.map((v, k) => v * 0.96 + m[k] * 0.04);
    return ok;
  }

  private step(src: HTMLVideoElement | HTMLCanvasElement, w: number, h: number, lm: Float32Array | null, t: number, dt: number, score: number, speed: number, size: number, pitch: number, face: boolean): Status {
    const el = t - this.t0;
    let hint = '', prog = 0;
    const film = this.mode === 'video', rel = (size * 34) / h, b = this.box!, c = this.check;
    if (face) {
      c.light = this.faceL < 58 ? -1 : this.faceL > 238 ? 1 : 0;
      // etwas Spielraum, damit die Anzeige nicht flackert
      c.dist = rel > (c.dist > 0 ? 0.98 : 1.05) ? 1 : rel < (c.dist < 0 ? 0.37 : 0.33) ? -1 : 0;
      const tol = c.mid ? 0.2 : 0.16;
      c.mid = Math.abs(b.x - w / 2) < tol * Math.min(h, w * 1.4) && Math.abs(b.y - h * 0.44) < tol * 1.35 * h;
      c.front = Math.abs(this.yaw) < 11;
    } else if (this.phase === 'front') c.mid = c.front = false;
    if (!film) {
      if (this.luma < 28 || (face && c.light < 0)) hint = 'Zu dunkel, mehr Licht von vorn';
      else if (face && c.dist > 0) hint = 'Etwas weiter weg';
      else if (face && c.dist < 0) hint = 'Etwas näher ran';
      else if (face && !c.mid && this.phase !== 'top') hint = 'Rück in die Mitte';
    }
    switch (this.phase) {
      case 'front': {
        const ok = face && c.front && !hint && speed < 25;
        this.hold = ok ? this.hold + dt : Math.max(0, this.hold - dt * 2);
        prog = clamp(this.hold / 1300);
        if (ok) { this.pitch0 = pitch; this.store(src, w, h, lm, score); }
        if (!hint && !ok) hint = !face ? 'Gesicht in den Rahmen halten' : c.front ? 'Kurz stillhalten' : 'Gerade in die Kamera schauen';
        if (prog >= 1) this.go(this.mode === 'rundum' || this.mode === 'schnell' ? 'hairline' : 'turn', t);
        break;
      }
      case 'hairline': {
        const ok = face && Math.abs(this.yaw) < 14;
        this.hold = ok ? this.hold + dt : this.hold;
        prog = clamp(this.hold / 5200);
        if (ok && this.hold > 3200) this.candidate(src, w, h, lm, score, 'hairline');
        if (!hint) hint = ok ? '' : 'Gerade in die Kamera schauen';
        if (prog >= 1) { this.commit(); this.go('down', t); }
        break;
      }
      case 'down': {
        // Erst weiter, wenn die Hände unten sind, sonst landen sie in den Rundum-Fotos
        if (face && Math.abs(this.yaw) < 16) this.hold += dt;
        prog = clamp(this.hold / 2200);
        if (prog >= 1 || el > 7000) this.go('turn', t);
        break;
      }
      case 'turn': {
        this.store(src, w, h, lm, score);
        prog = this.coverage();
        if (speed > 75 && this.mode !== 'video') hint = 'Langsamer drehen';
        else if (!hint && this.closed && this.gap() > 2 && t - this.closedAt > 5000 && this.mode === 'rundum') hint = 'Noch ein Stück weiter, die hellen Felder fehlen';
        // Erst aufhören, wenn nirgends mehr als zwei Felder nebeneinander fehlen, sonst springt das Bild dort beim Drehen
        const need = this.mode === 'schnell' ? this.range() > 110 && this.sides() : this.closed && ((prog > 0.7 && this.gap() < 3) || (prog > 0.5 && t - this.closedAt > 16000));
        if (need && this.mode !== 'video') this.go('top', t);
        break;
      }
      case 'top': {
        const down = pitch - this.pitch0;
        if (face && down > 14) { this.hold += dt; this.candidate(src, w, h, lm, score * (1 + down / 40), 'top'); }
        prog = clamp(this.hold / 1400);
        if (!hint && prog === 0) hint = 'Kinn langsam zur Brust senken';
        if (prog >= 1 || el > 14000) { this.commit(); this.go('done', t); }
        break;
      }
    }
    return this.status(face, prog, hint);
  }

  /** nächste Phase */
  go(p: Phase, t = this.lastT) { this.phase = p; this.hold = 0; this.t0 = t; this.best = null; }
  skip() {
    if (this.phase === 'hairline') this.go('down');
    else if (this.phase === 'top') { this.commit(); this.go('done'); }
  }

  private snap(src: HTMLVideoElement | HTMLCanvasElement, w: number, h: number, lm: Float32Array | null, score: number, role: Key['role']): Promise<Key> {
    // Ausschnitt 46 × 58 cm um den Kopf, höchstens 24 Pixel je cm
    const b = this.box!, cm = b.r / 8.2, k = Math.min(1, 24 / cm);
    const x = Math.max(0, Math.round(b.x - 25 * cm)), y = Math.max(0, Math.round(b.y - 24 * cm)), x1 = Math.min(w, Math.round(b.x + 25 * cm)), y1 = Math.min(h, Math.round(b.y + 34 * cm));
    const W = Math.round((x1 - x) * k), H = Math.round((y1 - y) * k), c = makeCanvas(W, H), g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, x, y, x1 - x, y1 - y, 0, 0, W, H);
    const kx = W / (x1 - x), ky = H / (y1 - y);
    let l: Float32Array | null = null;
    if (lm) { l = lm.slice(); for (let i = 0; i < 478; i++) { l[i * 3] = ((lm[i * 3] * w - x) * kx) / W; l[i * 3 + 1] = ((lm[i * 3 + 1] * h - y) * ky) / H; } }
    const base = { w: W, h: H, f: focal(w, h) * kx, cx: (w / 2 - x) * kx, cy: (h / 2 - y) * ky, lm: l, turn: this.turn, role, score, acc: this.acc, t: this.lastT };
    const p = Pic.from(c, 0.94).then((pic) => ({ pic, ...base }));
    this.pend.push(p);
    return p;
  }
  private scores = new Float32Array(BINS);
  private seen: boolean[] = new Array(BINS).fill(false);
  private store(src: HTMLVideoElement | HTMLCanvasElement, w: number, h: number, lm: Float32Array | null, score: number) {
    if (this.phase !== 'turn' && this.phase !== 'front') return;
    if (this.mode === 'schnell' && !lm) return;
    if (this.lost) {
      // Rückseite: Winkel noch unsicher, deshalb erst einmal dicht nach Zeit/Bewegung sammeln
      const near = Math.abs(this.acc - this.backAt.acc) < 3.5 && this.lastT - this.backAt.t < 260;
      if (near && this.back.length) return;
      this.backAt = { acc: this.acc, t: this.lastT };
      const list = this.back;
      void this.snap(src, w, h, null, score, 'turn').then((k) => { list.push(k); if (list.length > 90) for (let i = list.length - 2; i > 0; i -= 2) list.splice(i, 1); });
      const j = this.bin(this.turn);
      this.seen[j] = true;
      return;
    }
    const i = this.bin(this.turn);
    if (score < this.scores[i] * 1.12 && this.keys[i]) return;
    if (this.scores[i] && score < this.scores[i] * 1.12) return;
    this.scores[i] = score;
    void this.snap(src, w, h, lm, score, 'turn').then((k) => { if (k.score >= this.scores[i] || !this.keys[i]) this.keys[i] = k; });
  }
  private candidate(src: HTMLVideoElement | HTMLCanvasElement, w: number, h: number, lm: Float32Array | null, score: number, role: Key['role']) {
    if (this.best && score < this.best.score * 1.1) return;
    this.best = { score, key: this.snap(src, w, h, lm, score, role) };
  }
  private commit() { if (this.best) { const k = this.best.key; this.pend.push(k.then((v) => this.extra.push(v))); this.best = null; } }
  private bin(t: number) { return Math.round(((((t % 360) + 360) % 360) / 360) * BINS) % BINS; }
  private rebin() {
    const all = this.keys.filter((k): k is Key => !!k);
    this.keys = new Array(BINS).fill(null);
    this.scores.fill(0);
    this.seen.fill(false);
    for (const k of all) { const i = this.bin(k.turn), o = this.keys[i]; if (!o || k.score > o.score) { this.keys[i] = k; this.scores[i] = k.score; } }
  }
  private coverage() { return this.keys.filter(Boolean).length / BINS; }
  /** längste Folge leerer Felder */
  private gap() {
    let m = 0;
    for (let i = 0, n = 0; i < BINS * 2; i++) { n = this.keys[i % BINS] ? 0 : n + 1; m = Math.max(m, n); }
    return m;
  }
  private yaws() { return this.keys.filter((k): k is Key => !!k).map((k) => wrap(k.turn)); }
  private range() { const y = this.yaws(); return y.length ? Math.max(...y) - Math.min(...y) : 0; }
  private sides() { const y = this.yaws(); return Math.max(...y) > 52 && Math.min(...y) < -52; }
  private status(face: boolean, progress: number, hint: string): Status {
    return { phase: this.phase, check: { ...this.check }, at: this.box && { ...this.box }, yaw: this.yaw, turn: this.turn, bins: this.keys.slice(0, BINS).map((k, i) => !!k || this.seen[i]), coverage: this.coverage(), face, progress, hint };
  }
  /** Genug für ein Ergebnis? */
  get usable() { return this.keys.filter((k) => k?.lm).length >= 1; }
  async result(): Promise<Key[]> {
    await Promise.all(this.pend);
    // Nicht geschlossene Runde: gesammelte Rückseite mit den geschätzten Winkeln übernehmen
    if (this.back.length && !this.closed && this.mode !== 'schnell') { for (const k of this.back) if (Math.abs(k.turn) < 175) this.keys.push(k); this.rebin(); }
    return [...this.keys.filter((k): k is Key => !!k), ...this.extra];
  }
}
const ONES = new Float32Array(478).fill(1);
