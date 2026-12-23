import { Cam, project } from '../core/camera';
import { Head, skullRadius } from '../core/head';
import { clamp, lerp, quantile, smooth, solve, toLin, toSrgb } from '../core/math';
import { Pic } from '../core/pic';
import { raster } from '../core/raster';
import type { Shot } from '../scan/reconstruct';
import { Masks, SEG } from '../vision/models';
import { boxBlur, dilate, guided, pushPull } from './filters';

/** Alle Ansichten haben dasselbe Format, der Kopf sitzt immer an derselben Stelle */
export const FW = 880;
export const FH = 1100;
/** Halbe Auflösung für Masken und Füllungen */
export const HW = FW / 2;
export const HH = FH / 2;
const PXCM = 21.5;

export interface Frame {
  photo: Pic;
  cam: Cam;
  /** Foto ohne die alten Haare */
  plate: Pic;
  /** Haar-, Haut-, Kleidungsanteil 0..255 in halber Auflösung */
  hair: Uint8Array;
  skin: Uint8Array;
  body: Uint8Array;
  yaw: number;
  role: Shot['role'];
  /** Pixel je cm im Originalfoto: sagt, wie fein Details aufgelöst sind */
  detail: number;
}

/** Ansicht während der Berechnung (unkomprimiert) */
export interface Work extends Omit<Frame, 'photo' | 'plate' | 'hair' | 'skin' | 'body'> {
  photo: HTMLCanvasElement;
  plate: HTMLCanvasElement | null;
  hair: Float32Array;
  skin: Float32Array;
  body: Float32Array;
}
export async function pack(w: Work): Promise<Frame> {
  const q = (a: Float32Array) => Uint8Array.from(a, (v) => clamp(v) * 255), photo = await Pic.from(w.photo, 0.93), plate = w.plate ? await Pic.from(w.plate, 0.93) : photo;
  // Safari gibt Leinwände sonst zu spät frei und liefert dann leere Bilder
  for (const c of [w.photo, w.plate]) if (c) c.width = c.height = 0;
  return { ...w, photo, plate, hair: q(w.hair), skin: q(w.skin), body: q(w.body) };
}

/** Kopf ausschneiden und auf festes Format bringen */
export function makeFrame(s: Shot, yaw: number): Work {
  const c = s.cam!, o = project(c, [0, -2.2, 0]), k = PXCM / (c.f / o[2]);
  const ox = FW / 2 - o[0] * k, oy = FH * 0.47 - o[1] * k;
  const photo = document.createElement('canvas');
  photo.width = FW;
  photo.height = FH;
  const g = photo.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  // Rand außerhalb des Fotos: Bildkante fortsetzen
  const w = s.w * k, h = s.h * k;
  if (ox > 0) g.drawImage(s.canvas, 0, 0, 2, s.h, 0, oy, ox + 1, h);
  if (ox + w < FW) g.drawImage(s.canvas, s.w - 2, 0, 2, s.h, ox + w - 1, oy, FW - ox - w + 1, h);
  g.drawImage(s.canvas, ox, oy, w, h);
  if (oy > 0) g.drawImage(photo, 0, Math.ceil(oy) + 1, FW, 2, 0, 0, FW, oy + 1);
  if (oy + h < FH) g.drawImage(photo, 0, Math.floor(oy + h) - 3, FW, 2, 0, oy + h - 1, FW, FH - oy - h + 1);
  const cam: Cam = { f: c.f * k, cx: c.cx * k + ox, cy: c.cy * k + oy, R: c.R, t: c.t };
  const up = (ch: 'hair' | 'skin' | 'body') => {
    const a = upMask(s.mask!, s.mask![ch], k, ox, oy);
    if (!s.low) return a;
    const b = upMask(s.low, s.low[ch], k, ox, oy), y0 = ((s.mask!.y + s.mask!.s * 0.86) * k + oy) / 2, y1 = ((s.mask!.y + s.mask!.s * 0.97) * k + oy) / 2;
    for (let i = 0; i < a.length; i++) a[i] = lerp(a[i], b[i], smooth(y0, y1, (i / HW) | 0));
    return a;
  };
  const d = g.getImageData(0, 0, FW, FH).data, I = new Float32Array(HW * HH);
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    let v = 0;
    for (const q of [0, 1, FW, FW + 1]) { const i = (y * 2 * FW + x * 2 + q) * 4; v += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; }
    I[y * HW + x] = v / 1020;
  }
  const raw = up('hair'), hair = guided(I, raw, HW, HH, 7, 4e-4);
  for (let i = 0; i < hair.length; i++) hair[i] = smooth(0.06, 0.9, hair[i]) * smooth(0, 0.04, raw[i] + 0.02);
  return { photo, cam, plate: null, hair, skin: guided(I, up('skin'), HW, HH, 5, 1e-3), body: guided(I, up('body'), HW, HH, 6, 1e-3), yaw, role: s.role, detail: PXCM / k };
}

function upMask(m: Masks, a: Uint8Array, k: number, ox: number, oy: number): Float32Array {
  const o = new Float32Array(HW * HH);
  for (let y = 0; y < HH; y++) {
    const v = clamp((((y * 2 + 1 - oy) / k - m.y) / m.s) * SEG - 0.5, 0, SEG - 1.001), j = v | 0, fv = v - j;
    for (let x = 0; x < HW; x++) {
      const u = clamp((((x * 2 + 1 - ox) / k - m.x) / m.s) * SEG - 0.5, 0, SEG - 1.001), i = u | 0, fu = u - i, q = j * SEG + i;
      o[y * HW + x] = ((a[q] * (1 - fu) + a[q + 1] * fu) * (1 - fv) + (a[q + SEG] * (1 - fu) + a[q + SEG + 1] * fu) * fv) / 255;
    }
  }
  return o;
}

/** Licht im Raum: Helligkeit = L0 + Lx·nx + Ly·ny + Lz·nz (Kamera-Koordinaten), auf Mittel 1 normiert */
export interface Light {
  sh: [number, number, number, number];
  /** Lichtrichtung (zum Licht hin) und Anteil des gerichteten Lichts */
  dir: [number, number, number];
  key: number;
  /** mittlere lineare Hautfarbe */
  skin: [number, number, number];
}
export const shadeOf = (l: Light, x: number, y: number, z: number) => Math.max(0.28, l.sh[0] + l.sh[1] * x + l.sh[2] * y + l.sh[3] * z);

function halfLinear(c: HTMLCanvasElement): Float32Array {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, FW, FH).data, o = new Float32Array(HW * HH * 3);
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) for (let k = 0; k < 3; k++) {
    let v = 0;
    for (const q of [0, 1, FW, FW + 1]) v += LIN[d[(y * 2 * FW + x * 2 + q) * 4 + k]];
    o[(y * HW + x) * 3 + k] = v / 4;
  }
  return o;
}
const LIN = Float32Array.from({ length: 256 }, (_, i) => toLin(i / 255));

/** Hautbereiche ohne Augen, Brauen, Mund, Bart */
const cleanSkin = (y: number, z: number) => (y > 0.8 || (y > -7.5 && z < 6.2) || z < -1) && y > -16;

export function fitLight(frames: Work[], head: Head): Light {
  const H = new Array(16).fill(0), g = [0, 0, 0, 0], sum = [0, 0, 0];
  let n = 0;
  const rows: number[][] = [];
  for (const f of frames.filter((q) => q.role === 'turn').slice(0, 40)) {
    const b = raster(head, f.cam, HW >> 2, HH >> 2, 1 / 8), L = halfLinear(f.photo);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      const k = y * b.w + x, q = y * 4 * HW + x * 4 + 2 + 2 * HW;
      if (!b.Z[k] || f.skin[q] < 0.9 || f.hair[q] > 0.03 || -b.N[k * 3 + 2] < 0.25 || !cleanSkin(b.P[k * 3 + 1], b.P[k * 3 + 2])) continue;
      const c = [L[q * 3], L[q * 3 + 1], L[q * 3 + 2]];
      rows.push([b.N[k * 3], b.N[k * 3 + 1], b.N[k * 3 + 2], 0.25 * c[0] + 0.65 * c[1] + 0.1 * c[2]]);
      for (let a = 0; a < 3; a++) sum[a] += c[a];
      n++;
    }
  }
  if (n < 80) return { sh: [0.8, 0, -0.18, -0.28], dir: [0.2, -0.75, -0.63], key: 0.45, skin: [0.42, 0.25, 0.17] };
  const mean = rows.reduce((s, r) => s + r[3], 0) / n;
  let x = [mean, 0, 0, 0];
  for (let it = 0; it < 4; it++) {
    H.fill(0); g.fill(0);
    for (const r of rows) {
      const v = [1, r[0], r[1], r[2]], e = r[3] - (x[0] + x[1] * r[0] + x[2] * r[1] + x[3] * r[2]), w = it ? 1 / (1 + (e / (0.15 * mean)) ** 2) : 1;
      for (let a = 0; a < 4; a++) { g[a] += w * v[a] * r[3]; for (let c = 0; c < 4; c++) H[a * 4 + c] += w * v[a] * v[c]; }
    }
    const reg = n * 0.03;
    for (let a = 1; a < 4; a++) H[a * 5] += reg;
    g[3] -= reg * 0.22 * mean; g[2] -= reg * 0.12 * mean;
    x = solve(H.slice(), g.slice(), 4);
  }
  // Auf Helligkeit 1 bei frontaler Normale beziehen
  const k = 1 / Math.max(x[0] - x[3] * 0.85, 0.3 * mean), sh = x.map((v) => v * k) as Light['sh'];
  const l = Math.hypot(sh[1], sh[2], sh[3]) || 1;
  // Schatten sollen nie von unten kommen
  let d = [sh[1] / l, Math.min(sh[2] / l, -0.25), sh[3] / l];
  const dl = Math.hypot(...d);
  d = d.map((v) => v / dl);
  return { sh, dir: d as Light['dir'], key: clamp(l / (sh[0] + l), 0.15, 0.7), skin: sum.map((v) => v / n) as Light['skin'] };
}


const BROW = [46, 53, 52, 65, 55, 70, 63, 105, 66, 107, 276, 283, 282, 295, 285, 300, 293, 334, 296, 336];

/** Alte Haare entfernen: Kopfhaut aus Stirnfarbe + Raumlicht, Hintergrund weich aufgefüllt */
export function makePlate(f: Work, head: Head, light: Light) {
  const n = HW * HH, L = halfLinear(f.photo), b = raster(head, f.cam, HW, HH, 0.5);
  const cover = new Float32Array(n);
  for (let i = 0; i < n; i++) cover[i] = b.Z[i] ? 1 : 0;
  const er = dilate(f.hair, HW, HH, 5), tight = dilate(f.hair, HW, HH, 1), far = dilate(f.hair, HW, HH, 13);
  // Außerhalb des Kopfes großzügiger löschen: feine abstehende Spitzen
  for (let i = 0; i < n; i++) if (!cover[i] && f.skin[i] < 0.3 && f.body[i] < 0.3 && ((i / HW) | 0) < HH * 0.45) er[i] = Math.max(er[i], far[i]);
  // Haarspitzen, die die Maske übersehen hat: nahe am Haar, haarfarben und deutlich anders als der Hintergrund dort
  {
    const Y = new Float32Array(n), w = new Float32Array(n), zone = dilate(er, HW, HH, 20), cand = new Float32Array(n);
    let hs = 0, hn = 0, any = false;
    for (let i = 0; i < n; i++) {
      Y[i] = 0.25 * L[i * 3] + 0.65 * L[i * 3 + 1] + 0.1 * L[i * 3 + 2] + 0.004;
      if (f.hair[i] > 0.9) { hs += Math.log(Y[i]); hn++; }
      w[i] = er[i] < 0.05 && !cover[i] ? 1 : 0;
    }
    if (hn > 200) {
      const hl = hs / hn, a = boxBlur(Y.map((v, i) => Math.log(v) * w[i]), HW, HH, 34), q = boxBlur(w, HW, HH, 34);
      for (let i = 0; i < HW * Math.round(HH * 0.45); i++) {
        if (!w[i] || zone[i] < 0.5 || q[i] < 0.1 || f.skin[i] > 0.3 || f.body[i] > 0.3) continue;
        const v = Math.log(Y[i]), d = Math.abs(v - a[i] / q[i]);
        if (d > 0.45 && Math.abs(v - hl) < Math.min(0.4, d * 0.6)) { cand[i] = 1; any = true; }
      }
      if (any) { const c = dilate(cand, HW, HH, 4); for (let i = 0; i < n; i++) if (!cover[i] && f.skin[i] < 0.3) er[i] = Math.max(er[i], c[i]); }
    }
  }
  const browDist = (x: number, y: number, z: number) => {
    let m = 9;
    for (const q of BROW) m = Math.min(m, Math.hypot(head.lm[q * 3] - x, head.lm[q * 3 + 1] - y, head.lm[q * 3 + 2] - z));
    return m;
  };
  // Stirn und Schläfen: feine Strähnen neben der Maske mit entfernen
  const wide = dilate(f.hair, HW, HH, 11);
  for (let i = 0; i < n; i++) if (cover[i] && b.P[i * 3 + 2] > 0) {
    const x = Math.abs(b.P[i * 3]), y = b.P[i * 3 + 1];
if (y > 1.6 || (y > -3.5 && x > 4.6 && browDist(b.P[i * 3], y, b.P[i * 3 + 2]) > 0.95 && !(x < 6.3 && y < -0.9))) er[i] = Math.max(er[i], wide[i]);
  }
  // Ohren schützen: dort nur löschen, was wirklich Haar ist
  for (let i = 0; i < n; i++) if (cover[i] && Math.abs(b.P[i * 3]) > 6.4 && b.P[i * 3 + 1] < 1.2 && b.P[i * 3 + 1] > -8 && f.skin[i] > 0.4) er[i] = tight[i];
  for (let i = 0; i < n; i++) if (cover[i] && b.P[i * 3 + 1] < -5 && f.skin[i] > 0.6) er[i] = tight[i];
  // Nacken: die Vorlage kann breiter sein als der echte Hals; Umriss aus der Umgebung fortsetzen
  const kn = new Float32Array(n), sk = new Float32Array(n);
  for (let i = 0; i < n; i++) { kn[i] = er[i] < 0.05 ? 1 : 0; sk[i] = f.skin[i]; }
  const nk = pushPull(sk, kn, HW, HH, 1);
  // Hals nur dort ergänzen, wo er sein kann; Schultern gehören zu Kleidung oder Foto
  const room = new Float32Array(n);
  for (let i = 0; i < n; i++) if (b.Z[i]) { const x = b.P[i * 3], y = b.P[i * 3 + 1], z = b.P[i * 3 + 2]; room[i] = y > -12 || (y > -19 && Math.hypot(x, z + 2) < 5.4) ? 1 : 0; if (y < -7 && Math.hypot(x, z + 2) > lerp(8.2, 5.4, smooth(-7, -11, y))) room[i] = 0; if (!room[i]) cover[i] = 0; }
  // Ohren der Vorlage: wo das Foto das echte Ohr zeigt, dort kein zweites aus Haut dazumalen
  const lobe = new Float32Array(n).fill(1);
  let lobes = false;
  for (const sd of [-1, 1]) {
    const ear: number[] = [];
    let real = 0;
    for (let i = 0; i < n; i++) if (b.Z[i]) {
      const x = b.P[i * 3], y = b.P[i * 3 + 1], z = b.P[i * 3 + 2];
      if (x * sd < 6 || y > 1.5 || y < -7.5 || z < -2.5 || Math.hypot(x, y, z) < skullRadius(head.R, x, y, z) + 0.35) continue;
      ear.push(i);
      if (f.skin[i] > 0.6) real++;
    }
    if (real > ear.length * 0.35) for (const i of ear) if (f.skin[i] < 0.75) { lobe[i] = 0; lobes = true; }
  }
  // Kopfumriss und Schattierung hinter dem Ohr aus der Umgebung fortsetzen
  if (lobes) { const c = pushPull(cover, lobe, HW, HH, 1); for (let i = 0; i < n; i++) if (!lobe[i]) cover[i] = smooth(0.4, 0.6, c[i]); }
  const near = dilate(room, HW, HH, 3);
  const y0 = project(f.cam, [0, -4.5, -2])[1] / 2, y1 = project(f.cam, [0, -7, -2])[1] / 2;
  for (let y = Math.max(0, y0 | 0); y < HH; y++) for (let x = 0; x < HW; x++) {
    const i = y * HW + x, t = smooth(y0, y1, y), k = smooth(0.3, 0.6, nk[i]) * near[i];
    if (cover[i] || nk[i] > 0.3) cover[i] = lerp(cover[i], k, b.P[i * 3 + 2] > 3 && b.Z[i] ? 0 : t);
  }
  const erase = boxBlur(er, HW, HH, 3);
  // 1) Haut: Verhältnis Foto/Schattierung an bekannten Stellen, auf den Haarbereich ausgedehnt
  const shade = new Float32Array(n).fill(0.72), ratio = new Float32Array(n * 3), wk = new Float32Array(n), er2 = dilate(er, HW, HH, 4);
  let known = 0;
  for (let i = 0; i < n; i++) {
    if (!b.Z[i]) continue;
    const l = Math.hypot(b.N[i * 3], b.N[i * 3 + 1], b.N[i * 3 + 2]) || 1;
    shade[i] = shadeOf(light, b.N[i * 3] / l, b.N[i * 3 + 1] / l, b.N[i * 3 + 2] / l);
    const front = -b.N[i * 3 + 2] / l;
    if (f.skin[i] > 0.8 && er2[i] < 0.06 && front > 0.2 && cleanSkin(b.P[i * 3 + 1], b.P[i * 3 + 2])) {
      wk[i] = 0.2 + front;
      known++;
      for (let k = 0; k < 3; k++) ratio[i * 3 + k] = L[i * 3 + k] / shade[i];
    }
  }
  if (lobes) { const w = lobe.map((v, i) => (b.Z[i] ? v : 0)), c = pushPull(shade, w, HW, HH, 1); for (let i = 0; i < n; i++) if (!lobe[i]) { shade[i] = c[i]; wk[i] = 0; } }
  const lum = (r: ArrayLike<number>, i = 0) => 0.25 * r[i] + 0.65 * r[i + 1] + 0.1 * r[i + 2];
  // Ausreißer (Schatten unter Haaren, Glanz) dämpfen
  const ls: number[] = [];
  for (let i = 0; i < n; i += 7) if (wk[i]) ls.push(lum(ratio, i * 3));
  const mid = known > 300 ? quantile(ls, 0.55) : lum(light.skin), lo = mid * 0.62, hi = mid * 1.4;
  for (let i = 0; i < n; i++) {
    if (!wk[i]) continue;
    const v = lum(ratio, i * 3), t = clamp(v, lo, hi) / v;
    if (v < lo * 0.8 || v > hi * 1.3) { wk[i] = 0; continue; }
    for (let k = 0; k < 3; k++) ratio[i * 3 + k] *= t;
  }
  const mean = light.skin.map((v) => (v / lum(light.skin)) * mid);
  // schwacher Halt an der mittleren Hautfarbe, damit große Flächen nicht wegdriften
  for (let y = 4; y < HH; y += 24) for (let x = 4; x < HW; x += 24) {
    const i = y * HW + x;
    if (!wk[i]) { wk[i] = 0.06; for (let k = 0; k < 3; k++) ratio[i * 3 + k] = mean[k]; }
  }
  for (let i = 0; i < n; i++) wk[i] = Math.min(1, wk[i]);
  const rf = pushPull(ratio, wk, HW, HH, 3);
  // Kopfhaut hat den Ton der Stirn, nicht den geröteter Wangen
  const fh = [0, 0, 0];
  let nf = 0;
  for (let i = 0; i < n; i++) if (wk[i] > 0.1 && b.Z[i] && b.P[i * 3 + 1] > 0.9 && b.P[i * 3 + 2] > 3) { nf++; for (let k = 0; k < 3; k++) fh[k] += ratio[i * 3 + k]; }
  const tone = nf > 150 ? fh.map((v) => v / lum(fh)) : null;
  for (let i = 0; i < n; i++) { const l = lum(rf, i * 3); for (let k = 0; k < 3; k++) rf[i * 3 + k] = lerp(tone ? lerp(rf[i * 3 + k], l * tone[k], 0.75) : rf[i * 3 + k], l, 0.13); }
  const soft = [0, 1, 2].map((k) => { const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = rf[i * 3 + k]; return boxBlur(boxBlur(c, HW, HH, 6), HW, HH, 6); });
  // 2) Hintergrund/Kleidung hinter den Haaren
  const bw = new Float32Array(n), er3 = dilate(er, HW, HH, 6), cov2 = dilate(cover, HW, HH, 3);
  for (let i = 0; i < n; i++) bw[i] = er3[i] < 0.04 && !cov2[i] && f.skin[i] < 0.15 ? 1 : 0;
  // Kleidung und Hintergrund getrennt fortsetzen, sonst verlaufen sie ineinander
  const cw = new Float32Array(n), aw = new Float32Array(n);
  let nc = 0, na = 0;
  for (let i = 0; i < n; i++) if (bw[i]) { if (f.body[i] > 0.75) { cw[i] = 1; nc++; } else if (f.body[i] < 0.2) { aw[i] = 1; na++; } }
  const bg = pushPull(L, na > 400 ? aw : bw, HW, HH, 3);
  if (nc > 400) {
    const cl = pushPull(L, cw, HW, HH, 3), which = boxBlur(pushPull(f.body, bw, HW, HH, 1), HW, HH, 2), sl = shoulders(f, er);
      for (let i = 0; i < n; i++) { const t = Math.max(smooth(0.42, 0.62, which[i]), smooth(-3, 3, ((i / HW) | 0) - sl[i % HW])); if (t) for (let k = 0; k < 3; k++) bg[i * 3 + k] = lerp(bg[i * 3 + k], cl[i * 3 + k], t); }
  }
  const cs = boxBlur(cover, HW, HH, 1);
  // 3) In voller Auflösung zusammensetzen, Bildrauschen des Fotos nachahmen
  const plate = document.createElement('canvas');
  plate.width = FW;
  plate.height = FH;
  const g = plate.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(f.photo, 0, 0);
  const im = g.getImageData(0, 0, FW, FH), d = im.data;
  const up = (a: Float32Array, x: number, y: number) => {
    const u = clamp(x / 2 - 0.25, 0, HW - 1.001), v = clamp(y / 2 - 0.25, 0, HH - 1.001), i = u | 0, j = v | 0, fu = u - i, fv = v - j, q = j * HW + i;
    return (a[q] * (1 - fu) + a[q + 1] * fu) * (1 - fv) + (a[q + HW] * (1 - fu) + a[q + HW + 1] * fu) * fv;
  };
  const skinC = [0, 1, 2].map((k) => { const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = soft[k][i] * shade[i]; return c; });
  const bgC = [0, 1, 2].map((k) => { const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = bg[i * 3 + k]; return c; });
  const amp = noiseLevel(d);
  let seed = 7;
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const e = smooth(0.02, 0.4, up(erase, x, y));
    if (e <= 0) continue;
    const c = up(cs, x, y), i = (y * FW + x) * 4;
    seed = (seed * 16807) % 2147483647;
    const nz = (seed / 2147483647 - 0.5) * amp;
    for (let k = 0; k < 3; k++) {
      const v = up(skinC[k], x, y) * c + up(bgC[k], x, y) * (1 - c);
      d[i + k] = d[i + k] * (1 - e) + (toSrgb(v) * 255 + nz) * e;
    }
  }
  g.putImageData(im, 0, 0);
  f.plate = plate;
}

/** Schulterlinie je Bildspalte: sichtbar gemessen, hinter langen Haaren vom Halsansatz aus ergänzt */
function shoulders(f: Work, er: Float32Array): Float32Array {
  const o = new Float32Array(HW).fill(HH), k = f.cam.f / f.cam.t[2] / 2, q = project(f.cam, [0, -15, -2]), nx = q[0] / 2, ny = q[1] / 2;
  for (const sd of [-1, 1]) {
    const x0 = Math.round(nx + sd * 5.5 * k);
    let kx = -1, ky = 0;
    for (let x = x0; x >= 2 && x < HW - 2 && kx < 0; x += sd) for (let y = Math.max(8, Math.round(ny - 3 * k)); y < HH; y++) {
      const i = y * HW + x;
      if (f.hair[i] > 0.3 || er[i] > 0.05) break;
      if (f.body[i] > 0.6) { if (f.hair[i - 6 * HW] < 0.1) { kx = x; ky = y; } break; }
    }
    if (kx < 0) { kx = x0 + sd * 16 * k; ky = ny + 6 * k; }
    for (let x = Math.round(nx); x >= 0 && x < HW && (kx - x) * sd >= 0; x += sd) { const t = clamp(((x - x0) * sd) / Math.max(1, Math.abs(kx - x0))); o[x] = lerp(ny, ky, t); }
    if (sd < 0 ? kx < 0 : kx > HW) continue;
    for (let x = Math.round(kx); x >= 0 && x < HW; x += sd) if (o[x] === HH) o[x] = ky + 40;
  }
  return o;
}

function noiseLevel(d: Uint8ClampedArray): number {
  const a: number[] = [];
  for (let i = 40000; i < d.length - 8; i += 3989 * 4) a.push(Math.abs(d[i + 1] - d[i + 5]));
  return clamp(quantile(a, 0.5) * 2.2, 0.8, 9);
}
