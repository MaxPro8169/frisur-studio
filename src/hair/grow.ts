import { skullPoint, skullRadius } from '../core/head';
import { clamp, cross, dot, lerp, norm, rng, smooth, V3 } from '../core/math';
import { fadeAt, fadeMin, HairParams, Hairline, lineAt } from './params';

export interface GrowInput {
  R: Float32Array;
  line: Hairline;
  p: HairParams;
  /** Haardichte: 1 = normal */
  density: number;
  /** Anteil der Strähnen (Leistung) */
  quality: number;
  seed?: number;
  /** Teil k von n: jeder Teil ist eine gleichmäßige Stichprobe aller Haare und kann auf einem eigenen Kern wachsen */
  part?: number;
  parts?: number;
}
export interface Hair {
  /** xyz + Länge ab Wurzel (cm) */
  pos: Float32Array;
  /** Zufall, Strähnen-Zufall, relative Position, Lage in der Strähne (1 = Mitte) */
  att: Uint8Array;
  idx: Uint32Array;
  strands: number;
  /** Beginn jeder Haarlinie im Indexfeld (strands+1) */
  first: Uint32Array;
  /** Dichtegitter für Schatten (nur im ersten Teil) */
  grid: Uint8Array | null;
  /** Kopfhaut-Karte RW×RH: Stoppelschatten (0..255) und Schädelradius (cm·16) (nur im ersten Teil) */
  root: Uint8Array | null;
}
export const RW = 384, RH = 192;
export const G = { nx: 88, ny: 104, nz: 88, x: -20, y: -34, z: -21, s: 0.46 };

const DEG = 180 / Math.PI;
const elOf = (p: V3) => Math.asin(clamp(p[1] / Math.hypot(...p), -1, 1)) * DEG;
const azOf = (p: V3) => Math.atan2(p[0], p[2]) * DEG;

/** Haarlänge an einer Stelle der Kopfhaut; wirbt Oberkopf, Seiten, Hinterkopf und Fade zusammen */
export function lengthAt(h: HairParams, line: Hairline, p: V3): { L: number; top: number } {
  const az = azOf(p), a = Math.abs(az), el = elOf(p), b = lineAt(line, az);
  // Ridge: Übergang Seite → Oberkopf (Höhe in cm über Schädelmitte)
  const back = smooth(100, 150, a), blend = h.fade === 'none' || h.fade.startsWith('taper') ? 0 : 1 - h.cut, ridge = lerp(4.6, 5, back) + blend * lerp(0.3, 1, back);
  const w = lerp(lerp(2.1, 2.9, back) + blend * 0.7, 0.35, h.cut), frontal = 1 - smooth(38, 56, a);
  const top = Math.max(smooth(ridge - w, ridge + w, p[1]), frontal);
  const z = p[2], Lt = z > 2 ? lerp(h.top, h.front, smooth(2, 7.5, z)) : lerp(h.crown, h.top, smooth(-6, 2, z));
  const Ls = lerp(h.side, h.back, back), geo = (u: number, v: number, t: number) => Math.max(u, 0.01) * Math.pow(Math.max(v, 0.01) / Math.max(u, 0.01), t);
  // verblendet wächst die Länge gleichmäßig (jeder Aufsatz ein Schritt), abgesetzt springt sie
  let L = lerp(geo(Ls, Lt, top), lerp(Ls, Lt, top), h.cut);
  const up = ((el - b) / DEG) * 9.2, y = p[1];
  if (h.fade !== 'none') {
    const yl = Math.sin(b / DEG) * Math.hypot(...p), t = fadeAt(h, a, y, yl), lo = Math.min(fadeMin(h), L);
    if (t < 1) {
      // Gleichmäßig dunkler werden, nicht gleichmäßig länger: Deckung D = 1 − e^(−2,3·L)
      const D = Math.min(0.985, 1 - Math.exp(-2.3 * L)), l = Math.max(lo, -Math.log(1 - t * D) / 2.3);
      L = lerp(Math.min(l, L), L, smooth(0.62, 1, t));
    }
  } else if (Ls < 3) L = lerp(L * lerp(1, 0.7, 1 - top), L, smooth(0, 1.5, up));
  return { L: Math.max(L, 0.01), top };
}

interface Guide {
  root: V3;
  dir: V3;
  pts: Float32Array;
  L: number;
  rnd: number;
}
const GN = 20;

/** Rauschen aus einer Zufallstabelle: viel schneller als über den Sinus */
const NT = 4096, TAB = (() => { const t = new Float32Array(NT), r = rng(4711); for (let i = 0; i < NT; i++) t[i] = r() * 2 - 1; return t; })();
const cellOf = (i: number, j: number, k: number) => TAB[(Math.imul(i, 1619) + Math.imul(j, 31337) + Math.imul(k, 6971)) & (NT - 1)];
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  let u = x - i, v = y - j, w = z - k;
  u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); w *= w * (3 - 2 * w);
  const u1 = 1 - u, a = (cellOf(i, j, k) * u1 + cellOf(i + 1, j, k) * u) * (1 - v) + (cellOf(i, j + 1, k) * u1 + cellOf(i + 1, j + 1, k) * u) * v;
  const b = (cellOf(i, j, k + 1) * u1 + cellOf(i + 1, j, k + 1) * u) * (1 - v) + (cellOf(i, j + 1, k + 1) * u1 + cellOf(i + 1, j + 1, k + 1) * u) * v;
  return a * (1 - w) + b * w;
}
/** Eindimensional, je Haar (`s`) ein eigener Verlauf */
function wob(x: number, s: number): number {
  const i = Math.floor(x), f = x - i, t = f * f * (3 - 2 * f), a = TAB[(i * 17 + s) & (NT - 1)];
  return a + (TAB[(i * 17 + 17 + s) & (NT - 1)] - a) * t;
}

const WHORL: V3 = norm([0.8, 7.2, -5.6]);
export const partX = (p: HairParams) => (p.part === 'left' ? 3.6 : p.part === 'right' ? -3.6 : p.part === 'center' ? 0 : NaN);

/** Kämmrichtung an einer Stelle (tangential) */
function flowAt(h: HairParams, p: V3, n: V3, top: number, px: number, side: number): V3 {
  const e = norm(p);
  // natürlicher Wuchs: vom Wirbel weg
  const wh: V3 = [e[0] - WHORL[0], e[1] - WHORL[1], e[2] - WHORL[2]], w = norm(wh);
  let t: V3;
  if (h.flow >= 0) t = [w[0] * (1 - h.flow * 0.35), w[1], lerp(w[2], Math.max(w[2], 0.75), h.flow * 0.7)];
  else t = [lerp(w[0], e[0] * 0.25, -h.flow), lerp(w[1], 0.1, -h.flow), lerp(w[2], -1.1, -h.flow)];
  t[0] += h.sweep * 1.25;
  if (!Number.isNaN(px)) {
    const front = smooth(-7.5, -3, p[2]);
    t = [lerp(t[0], side * 1.15, front), lerp(t[1], -0.3, front), lerp(t[2], h.flow * 0.55, front)];
  }
  // zurückgekämmt: auch seitlich nach hinten statt nach unten
  const bw = Math.max(0, -h.flow) * smooth(1.2, 4, h.side);
  const sd: V3 = [0, lerp(-1, -0.4, Math.max(0, -h.flow) * smooth(-2, 5, p[1])), h.sideFlow - 0.12 - bw * 0.9];
  const bk: V3 = [0, -1, 0];
  const a = smooth(105, 150, Math.abs(azOf(p)));
  const s: V3 = [0, lerp(sd[1], bk[1], a), lerp(sd[2], bk[2], a)];
  const f: V3 = [lerp(s[0], t[0], top), lerp(s[1], t[1], top), lerp(s[2], t[2], top)];
  const d = dot(f, n);
  return norm([f[0] - n[0] * d, f[1] - n[1] * d, f[2] - n[2] * d]);
}

/** Eine Führungssträhne wachsen lassen: Kämmrichtung + Schwerkraft + Kopf als Hindernis */
function sim(g: GrowInput, root: V3, n: V3, L: number, top: number, r: () => number): Guide {
  const h = g.p, px = partX(h), P = new Float32Array(GN * 3), rnd = r();
  const side = Number.isNaN(px) ? 0 : root[0] + noise(root[2] * 0.9, 3, 1) * 0.25 > px ? 1 : -1;
  const ang0 = (noise(root[0] * 0.55 + 9, root[1] * 0.55, root[2] * 0.55) * 0.75 + (r() - 0.5) * 0.9) * h.messy;
  // Am Wirbel wachsen Haare durcheinander, sonst entstünde ein kahler Stern
  const e0 = norm(root), wd = (e0[0] - WHORL[0]) ** 2 + (e0[1] - WHORL[1]) ** 2 + (e0[2] - WHORL[2]) ** 2, whirl = Math.exp(-wd / 0.035) * Math.max(0, 1 + Math.min(0, h.flow)) * (Number.isNaN(px) ? 1 : 0.8);
  const ang = ang0 + whirl * (1.1 + (r() - 0.5) * 3.4);
  const rot = (v: V3, ax: V3): V3 => {
    const c = Math.cos(ang), s = Math.sin(ang), k = cross(ax, v), d = dot(ax, v) * (1 - c);
    return [v[0] * c + k[0] * s + ax[0] * d, v[1] * c + k[1] * s + ax[1] * d, v[2] * c + k[2] * s + ax[2] * d];
  };
  const f0 = rot(flowAt(h, root, n, top, px, side), n);
  const front = smooth(3, 8, root[2]) * top;
  const nearPart = Number.isNaN(px) ? 0 : Math.exp(-(((root[0] - px) / 1.1) ** 2)) * smooth(-7, -3, root[2]);
  let lift = clamp(lerp(0.12, h.lift, top) + h.quiff * (h.flow > -0.3 && h.sweep === 0 ? top : front) * 0.75 + (r() - 0.5) * 0.3 * h.messy);
  lift = lerp(lift, 0.4 + h.vol * 0.05, nearPart * 0.7);
  if (L < 1.6) lift = lerp(lerp(0.42, 0.62, top), lift, smooth(0.4, 1.6, L));
  let d = norm([f0[0] * (1 - lift) + n[0] * lift, f0[1] * (1 - lift) + n[1] * lift, f0[2] * (1 - lift) + n[2] * lift]);
  // Curl verkürzt sichtbar
  const c = h.curl, eff = L * (1 - 0.42 * smooth(0.3, 1, c)), ds = eff / (GN - 1);
  // Lage im Haarkörper: 0 = an der Kopfhaut, 1 = Außenschicht
  const layer = Math.sqrt(r()), fill = smooth(0.8, 6, L);
  const vol = lerp(h.volSide, h.vol, smooth(1, 6.5, root[1])) * fill * (1 + 0.35 * c), off = 0.05 + vol * layer * (1 - 0.45 * nearPart);
  let p: V3 = [...root];
  const hold = h.hold, stand = h.quiff * (h.flow > -0.3 && h.part === 'none' && h.sweep === 0 ? top : front);
  for (let i = 0; i < GN; i++) {
    P.set(p, i * 3);
    if (i === GN - 1) break;
    const s = i * ds, e = norm(p), y = p[1], R = skullRadius(g.R, ...p), rr = Math.hypot(...p);
    const tn = smooth(2.6, 6, y);
    const f = rot(flowAt(h, p, e, h.flow < 0 ? top * lerp(tn, 1, -h.flow * 0.75) : Math.min(top, tn), px, side), e);
    const near = Math.exp(-Math.max(0, rr - R - off) / 2.2);
    const kf = (0.32 + 0.75 * hold) * near * Math.exp(-s / (5 + 14 * hold)) * (1 - (h.flow > -0.3 ? 0.92 : 0.55) * stand * Math.exp(-s / 3));
    const kg = (0.05 + 0.085 * Math.min(s, 9)) * (1.15 - hold * 0.95) * (1 - 0.8 * stand) * (1 - 0.55 * c) * (s < 1.2 ? s / 1.2 : 1);
    const bend = noise(p[0] * 0.35 + rnd * 40, p[1] * 0.35, p[2] * 0.35) * 0.16 * h.messy, b = cross(e, d);
    const k = Math.min(1.2, ds) , q = Math.max(1, ds / 1.2);
    // Haare liegen am Haarkörper an, statt frei abzustehen
    const cl = y > -9 ? clamp((rr - R - off) * 0.22, 0, 0.5) * (1 - 0.8 * stand) * (1 - 0.5 * c) * smooth(0.8, 3, s) : 0;
    d = norm([d[0] + (f[0] * kf + b[0] * bend - e[0] * cl) * k * q, d[1] + (f[1] * kf - kg + b[1] * bend - Math.max(0, e[1]) * cl) * k * q, d[2] + (f[2] * kf + b[2] * bend - e[2] * cl) * k * q]);
    // Gescheiteltes, langes Haar legt sich neben das Gesicht, nicht davor
    if (side && L > 9 && p[2] > 2.5 && p[1] < 6) {
      const a = smooth(7.6, 5, p[0] * side) * smooth(6, 2, p[1]) * smooth(-15, -9, p[1]) * 0.55 * smooth(9, 14, L);
      d = norm([d[0] + side * a * k, d[1], d[2] - a * 0.35 * k]);
    }
    let x: V3 = [p[0] + d[0] * ds, p[1] + d[1] * ds, p[2] + d[2] * ds];
    // Nicht in Kopf bzw. Haarschicht eindringen
    let m = skullRadius(g.R, ...x);
    const rise = off * smooth(0, Math.max(0.8, off * 1.6), s + ds);
    // Unterhalb des Kiefers fällt langes Haar über Hals und Schultern
    if (x[1] < -13) m = Math.max(m, lerp(m, 7.2, smooth(-13, -16, x[1])));
    const l = Math.hypot(...x), min = m + rise;
    if (l < min) {
      const u = norm(x);
      x = x[1] < -9 ? pushOut(x, min) : [u[0] * min, u[1] * min, u[2] * min];
      const t = norm([x[0] - p[0], x[1] - p[1], x[2] - p[2]]);
      x = [p[0] + t[0] * ds, p[1] + t[1] * ds, p[2] + t[2] * ds];
      d = t;
    }
    p = x;
  }
  return { root, dir: f0, pts: P, L, rnd };
}
/** am Hals waagerecht nach außen schieben statt radial (sonst wandert Haar nach unten) */
function pushOut(x: V3, min: number): V3 {
  const h = Math.hypot(x[0], x[2]) || 1, t = Math.sqrt(Math.max(1, min * min - x[1] * x[1])), k = Math.max(h, Math.min(t, h + 0.6)) / h;
  return [x[0] * k, x[1], x[2] * k];
}

/** Unregelmäßiger, weicher Ansatz: Abweichung in cm je Azimut */
const rough = (az: number) => noise(az * 0.16, 5, 2) * 0.32 + noise(az * 0.6, 1, 7) * 0.14;
/** Höhenwinkel des Ansatzes samt Unregelmäßigkeit, je halbes Grad */
const EN = 720;
function edgeMap(line: Hairline): Float32Array {
  const e = new Float32Array(EN + 1);
  for (let i = 0; i <= EN; i++) { const az = i / 2 - 180; e[i] = lineAt(line, az) - (rough(az) / 9.2) * DEG; }
  return e;
}
const A1 = 0.7548776662466927, A2 = 0.5698402909980532;
const CELL = 1.3, CN = 26, cellAt = (v: number) => Math.min(CN - 1, Math.max(0, ((v / CELL + CN / 2) | 0)));

interface Set0 { key: string; guides: Guide[]; root: Float32Array; head: Int32Array; next: Int32Array; edge: Float32Array; minD: number }
let last: Set0 | null = null;
/** Führungssträhnen: für alle Teile gleich, deshalb je Kern nur einmal berechnet */
function guidesFor(g: GrowInput): Set0 {
  const key = JSON.stringify([g.p, g.line, g.density, g.seed, g.R[0], g.R[777], g.R[1999]]);
  if (last?.key === key) return last;
  const h = g.p, r = rng(g.seed ?? 11), edge = edgeMap(g.line), guides: Guide[] = [], MAX = 4200, TRY = 42000, jit = 1.2 / Math.sqrt(TRY);
  const root = new Float32Array(MAX * 3), head = new Int32Array(CN * CN * CN).fill(-1), next = new Int32Array(MAX), minD = clamp(h.lock, 0.35, 1.4) * 0.62;
  for (let i = 0; i < TRY && guides.length < MAX; i++) {
    const u = (0.5 + i * A1 + (r() - 0.5) * jit + 1) % 1, y = lerp(-0.8, 1, clamp(((0.5 + i * A2) % 1) + (r() - 0.5) * jit)), az = (u - 0.5) * 360, el = Math.asin(y) * DEG;
    if (el < edge[(u * EN) | 0]) continue;
    const c = Math.sqrt(1 - y * y), dx = c * Math.sin(az / DEG), dz = c * Math.cos(az / DEG), R = skullRadius(g.R, dx, y, dz);
    if (r() > (R / 10.5) ** 2) continue;
    const x0 = dx * R, y0 = y * R, z0 = dz * R, q = lengthAt(h, g.line, h.fade === 'none' ? [x0, y0, z0] : [x0, y0 + (r() - 0.5) * 0.9, z0]);
    const D = (minD * (q.L < 1.2 ? 0.9 : 1) * (0.75 + 0.5 * r())) ** 2, ci = cellAt(x0), cj = cellAt(y0), ck = cellAt(z0);
    let free = true;
    for (let a = Math.max(0, ci - 1); a <= Math.min(CN - 1, ci + 1) && free; a++) for (let b = Math.max(0, cj - 1); b <= Math.min(CN - 1, cj + 1) && free; b++) for (let d = Math.max(0, ck - 1); d <= Math.min(CN - 1, ck + 1) && free; d++)
      for (let k = head[(a * CN + b) * CN + d]; k >= 0; k = next[k]) { const ex = root[k * 3] - x0, ey = root[k * 3 + 1] - y0, ez = root[k * 3 + 2] - z0; if (ex * ex + ey * ey + ez * ez < D) { free = false; break; } }
    if (!free) continue;
    const { p, n } = skullPoint(g.R, az, el), k = guides.length, o = (ci * CN + cj) * CN + ck;
    guides.push(sim(g, p, n, q.L * (1 + (r() - 0.5) * 0.5 * h.messy), q.top, r));
    root.set(p, k * 3);
    next[k] = head[o]; head[o] = k;
  }
  return (last = { key, guides, root, head, next, edge, minD });
}

export function grow(g: GrowInput): Hair {
  const h = g.p, parts = g.parts ?? 1, part = g.part ?? 0, { guides, root, head, next, edge, minD } = guidesFor(g), r = rng((g.seed ?? 11) * 31 + part * 7919 + 1);
  // 1) Wurzeln gleichmäßig verteilen; die Folge ist in jedem Abschnitt gleichmäßig
  const target = 105000 * g.quality * clamp(g.density, 0.4, 1.5), tries = Math.round(target * 2.9), jit = 1.2 / Math.sqrt(tries);
  const from = Math.round((tries * part) / parts), to = Math.round((tries * (part + 1)) / parts), cap = to - from;
  const rp = new Float32Array(cap * 4), cnt = new Uint8Array(cap);
  const lam0 = h.curl < 0.75 ? lerp(8, 2.1, smooth(0, 0.75, h.curl)) : lerp(2.1, 0.9, (h.curl - 0.75) * 4), ppc = h.curl > 0.05 ? 6.5 / lam0 : 0;
  let N = 0, total = 0;
  const T: V3 = [0, 0, 0];
  for (let i = from; i < to; i++) {
    const u = (0.5 + i * A1 + (r() - 0.5) * jit + 1) % 1, y = lerp(-0.8, 1, clamp(((0.5 + i * A2) % 1) + (r() - 0.5) * jit)), el = Math.asin(y) * DEG, ed = ((el - edge[(u * EN) | 0]) / DEG) * 9.2;
    if (ed < 0) continue;
    if (r() > lerp(0.12, 1, smooth(0, 0.6, ed))) continue;
    const az = (u - 0.5) * 2 * Math.PI, c = Math.sqrt(1 - y * y), dx = c * Math.sin(az), dz = c * Math.cos(az), R = skullRadius(g.R, dx, y, dz);
    if (r() > (R / 10.5) ** 2) continue;
    // am Verlauf Haar für Haar leicht versetzt, sonst entstünde eine Kante
    T[0] = dx * R; T[1] = y * R + (h.fade === 'none' ? 0 : (r() - 0.5) * 0.9); T[2] = dz * R;
    const L = lengthAt(h, g.line, T).L;
    // Lange Haare decken stärker: weniger Strähnen nötig
    if (r() < smooth(0.7, 3, L) * 0.42 + smooth(4, 26, L) * (0.24 + 0.08 * smooth(0.1, 0.5, h.curl)) + smooth(0.75, 1, h.curl) * smooth(2, 8, L) * 0.2) continue;
    rp[N * 4] = dx * R; rp[N * 4 + 1] = y * R; rp[N * 4 + 2] = dz * R; rp[N * 4 + 3] = L;
    total += cnt[N] = L < 0.5 ? 3 : L < 1.5 ? 5 : clamp(Math.round(4 + Math.max(Math.min(L, 26) * 0.75, L * ppc)), 6, 66);
    N++;
  }

  // 2) Einzelhaare zwischen den Führungen
  const pos = new Float32Array(total * 4), att = new Uint8Array(total * 4), idx = new Uint32Array((total - N) * 2), first = new Uint32Array(N + 1);
  const c = h.curl, wavy = smooth(0.05, 0.3, c), tight = smooth(0.45, 1, c), rad0 = lerp(0.5, c < 0.8 ? 0.46 : 0.24, tight) * wavy;
  const src = new Float32Array(70 * 4), gi = [0, 0, 0, 0], gd = [0, 0, 0, 0], w = [0, 0, 0, 0], pcx = partX(h);
  let Rm = 0;
  for (let i = 0; i < g.R.length; i++) if (g.R[i] > Rm) Rm = g.R[i];
  let o = 0, e = 0;
  for (let s = 0; s < N; s++) {
    first[s] = e;
    const qx = rp[s * 4], qy = rp[s * 4 + 1], qz = rp[s * 4 + 2], qL = rp[s * 4 + 3], m = cnt[s];
    // die vier nächsten Führungen
    let k4 = 0;
    const ci = cellAt(qx), cj = cellAt(qy), ck = cellAt(qz);
    for (let a = Math.max(0, ci - 1); a <= Math.min(CN - 1, ci + 1); a++) for (let b = Math.max(0, cj - 1); b <= Math.min(CN - 1, cj + 1); b++) for (let d = Math.max(0, ck - 1); d <= Math.min(CN - 1, ck + 1); d++)
      for (let k = head[(a * CN + b) * CN + d]; k >= 0; k = next[k]) {
        const ex = root[k * 3] - qx, ey = root[k * 3 + 1] - qy, ez = root[k * 3 + 2] - qz, D = ex * ex + ey * ey + ez * ez;
        if (D >= CELL * CELL || (k4 === 4 && D >= gd[3])) continue;
        let i = k4 < 4 ? k4++ : 3;
        while (i > 0 && gd[i - 1] > D) { gd[i] = gd[i - 1]; gi[i] = gi[i - 1]; i--; }
        gd[i] = D; gi[i] = k;
      }
    const f = r(), fly = r() < 0.03 + 0.05 * h.messy + 0.05 * c ? 1 : 0, g0 = k4 ? guides[gi[0]] : null, sd = (r() * NT) | 0;
    let W = 0;
    for (let k = 0; k < k4; k++) { const G2 = guides[gi[k]], d2 = G2.dir, d0 = g0!.dir; W += w[k] = d2[0] * d0[0] + d2[1] * d0[1] + d2[2] * d0[2] < 0.35 ? 0 : 1 / (0.12 + Math.sqrt(gd[k])) ** 2; }
    W ||= 1;
    const Lr = qL * lerp(1, 0.72 + 0.28 * Math.sqrt(r()), 0.35 + 0.65 * h.messy) * (fly ? 0.9 : 1);
    const jx = r() - 0.5, jy = r() - 0.5, jz = r() - 0.5, fr = (0.05 + 0.2 * h.messy + 0.3 * smooth(0.7, 1, c)) * (fly ? 3 : 1);
    const ph = (g0 ? g0.rnd * 6.283 : 0) + (r() - 0.5) * lerp(0.9, c > 0.85 ? 3 : 0.95, tight), lam = lam0 * (1 + 0.55 * smooth(9, 32, qL)) * (0.8 + 0.4 * (g0 ? (g0.rnd * 7.3) % 1 : 0.5));
    const cl = h.clump * (fly ? 0.1 : 0.75 + 0.35 * r());
    const core = clamp(1.15 - (k4 ? Math.sqrt(gd[0]) : 0.5) / (minD * 1.05)) * 255, a0 = f * 255, a1 = g0 ? g0.rnd * 255 : 128;
    const ox = g0 ? qx - g0.root[0] : 0, oy = g0 ? qy - g0.root[1] : 0, oz = g0 ? qz - g0.root[2] : 0;
    const b0 = o * 4;
    for (let i = 0; i < m; i++) {
      const t = i / (m - 1), sl = t * Lr;
      let x = qx, y = qy, z = qz;
      if (g0) {
        let bx = 0, by = 0, bz = 0, ax = 0, ay = 0, az = 0;
        for (let k = 0; k < k4; k++) {
          if (!w[k]) continue;
          const G2 = guides[gi[k]], v = Math.min(1, sl / Math.max(G2.L, 1e-3)) * (GN - 1), j = Math.min(GN - 2, v | 0), fu = v - j, f1 = 1 - fu, P = G2.pts, q = j * 3, R2 = G2.root, ww = w[k] / W;
          const cx = P[q] * f1 + P[q + 3] * fu - R2[0], cy = P[q + 1] * f1 + P[q + 4] * fu - R2[1], cz = P[q + 2] * f1 + P[q + 5] * fu - R2[2];
          if (!k) { ax = cx; ay = cy; az = cz; }
          bx += cx * ww; by += cy * ww; bz += cz * ww;
        }
        // Bündelung zur Leitsträhne, stärker zu den Spitzen hin
        const k = cl * smooth(0.12, 0.95, t) * smooth(0.6, 2.2, sl), R0 = g0.root;
        x += bx; y += by; z += bz;
        x += (R0[0] + ax + ox * 0.18 - x) * k; y += (R0[1] + ay + oy * 0.18 - y) * k; z += (R0[2] + az + oz * 0.18 - z) * k;
      }
      const am = t * t * (3 - 2 * t) * fr * Math.min(1.6, 0.25 + sl * 0.12), q = sl * 0.7, u = o * 4;
      pos[u] = x + (jx + wob(q, sd) * 0.42) * am; pos[u + 1] = y + (jy * 0.7 + wob(q, sd + 1361) * 0.34) * am; pos[u + 2] = z + (jz + wob(q, sd + 2729) * 0.42) * am; pos[u + 3] = sl;
      att[u] = a0; att[u + 1] = a1; att[u + 2] = t * 255; att[u + 3] = core;
      if (i) { idx[e++] = o - 1; idx[e++] = o; }
      o++;
    }
    // Wellen/Locken um die Mittellinie wickeln
    if (rad0 > 0.01 && Lr > 1.2) {
      const wv = ((g0 ? g0.rnd : f) * NT) | 0, long = 1 + 0.6 * smooth(9, 32, Lr), s1 = lerp(4.5, 1.6, tight), flat = lerp(0.35, 1, tight);
      for (let i = 0; i < m * 4; i++) src[i] = pos[b0 + i];
      for (let i = 1; i < m; i++) {
        const u = i * 4, p0 = u - 4, p1 = Math.min(m - 1, i + 1) * 4;
        let tx = src[p1] - src[p0], ty = src[p1 + 1] - src[p0 + 1], tz = src[p1 + 2] - src[p0 + 2], l = 1 / (Math.sqrt(tx * tx + ty * ty + tz * tz) || 1);
        tx *= l; ty *= l; tz *= l;
        const ex = src[u], ey = src[u + 1] + 1, ez = src[u + 2], sl = src[u + 3];
        let bx = ty * ez - tz * ey, by = tz * ex - tx * ez, bz = tx * ey - ty * ex;
        l = 1 / (Math.sqrt(bx * bx + by * by + bz * bz) || 1);
        bx *= l; by *= l; bz *= l;
        const am = rad0 * long * smooth(0.4, s1, sl) * (0.85 + 0.3 * f) * (1 + 0.5 * wob(sl * 0.16, wv)), th = (sl / lam) * 6.283 + ph + 2.3 * wob(sl * 0.13, wv + 977);
        const ca = Math.cos(th) * am, sa = Math.sin(th) * am * flat + am * 0.6, q = b0 + u;
        pos[q] = ex + bx * ca + (by * tz - bz * ty) * sa; pos[q + 1] = ey - 1 + by * ca + (bz * tx - bx * tz) * sa; pos[q + 2] = ez + bz * ca + (bx * ty - by * tx) * sa;
      }
    }
    // Langes gescheiteltes Haar rahmt das Gesicht: einzelne Strähnen quer über Augen und Nase zur Seite schieben
    if (h.part !== 'none' && Lr > 15) {
      const ex = pos[(o - 1) * 4], sg = (Math.abs(ex) > 2 ? ex > 0 : qx > pcx) ? 1 : -1, lk = smooth(15, 24, Lr);
      for (let i = 1; i < m; i++) {
        const u = b0 + i * 4, y = pos[u + 1], a = lk * smooth(5, 0, y) * smooth(3, 5.5, pos[u + 2]) * smooth(-24, -15, y), xs = pos[u] * sg, lim = 6.2 - 0.12 * Math.max(0, -y - 4);
        if (a > 0 && xs < lim) pos[u] = sg * lerp(xs, lim - (lim - xs) * 0.12, a);
      }
    }
    // Nie unter die Haut
    for (let u = b0 + 4; u < o * 4; u += 4) {
      const x = pos[u], y = pos[u + 1], z = pos[u + 2];
      if (y < -13) continue;
      const l = Math.sqrt(x * x + y * y + z * z);
      if (l > Rm + 0.03) continue;
      const R = skullRadius(g.R, x, y, z) + 0.03;
      if (l < R) { const k = R / l; pos[u] *= k; pos[u + 1] *= k; pos[u + 2] *= k; }
    }
  }
  first[N] = e;
  return { pos, att, idx, strands: N, first, grid: part ? null : densityGrid(pos, idx, parts), root: part ? null : rootMap(g) };
}

/** Haarwurzeln färben die Kopfhaut: rasiert ein Hauch, ab etwa 1 cm fast deckend */
export const stubble = (L: number) => 0.8 * (1 - Math.exp(-2 * Math.pow(L, 0.62)));
function rootMap(g: GrowInput): Uint8Array {
  const o = new Uint8Array(RW * RH * 2), k = Math.min(1.1, 0.35 + 0.65 * g.density);
  for (let j = 0; j < RH; j++) for (let i = 0; i < RW; i++) {
    const az = (i / RW) * 360 - 180, el = ((j + 0.5) / RH) * 180 - 90, c = Math.cos(el / DEG), d: V3 = [c * Math.sin(az / DEG), Math.sin(el / DEG), c * Math.cos(az / DEG)];
    const R = skullRadius(g.R, ...d), q = (j * RW + i) * 2;
    o[q + 1] = Math.min(255, R * 16);
    const above = ((el - lineAt(g.line, az)) / DEG) * 9.2 + rough(az);
    if (above <= 0) continue;
    o[q] = 255 * Math.min(1, k * stubble(lengthAt(g.p, g.line, [d[0] * R, d[1] * R, d[2] * R]).L) * smooth(0, 0.7, above));
  }
  return o;
}

/** Haardichte im Raum (für Umgebungsverdeckung und weiche Schatten) */
function densityGrid(pos: Float32Array, idx: Uint32Array, parts: number): Uint8Array {
  const n = G.nx * G.ny * G.nz;
  let D = new Float32Array(n);
  for (let i = 0; i < idx.length; i += 2) {
    const a = idx[i] * 4, b = idx[i + 1] * 4, ex = pos[a] - pos[b], ey = pos[a + 1] - pos[b + 1], ez = pos[a + 2] - pos[b + 2], len = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const x = ((pos[a] + pos[b]) / 2 - G.x) / G.s, y = ((pos[a + 1] + pos[b + 1]) / 2 - G.y) / G.s, z = ((pos[a + 2] + pos[b + 2]) / 2 - G.z) / G.s;
    if (x < 1 || y < 1 || z < 1 || x >= G.nx - 1 || y >= G.ny - 1 || z >= G.nz - 1) continue;
    D[(z | 0) * G.nx * G.ny + (y | 0) * G.nx + (x | 0)] += len;
  }
  // leicht weichzeichnen
  for (const st of [1, G.nx, G.nx * G.ny]) {
    const o = new Float32Array(n);
    for (let i = st; i < n - st; i++) o[i] = D[i] * 0.5 + (D[i - st] + D[i + st]) * 0.25;
    D = o;
  }
  // Projektionsfläche je cm Weg: Länge·Durchmesser/Volumen
  const k = ((0.011 * 0.8) / G.s ** 3) * parts, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(255, D[i] * k * 32);
  return out;
}
