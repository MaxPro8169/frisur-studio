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
  /** Dichtegitter für Schatten */
  grid: Uint8Array;
  /** Kopfhaut-Karte RW×RH: Stoppelschatten (0..255) und Schädelradius (cm·16) */
  root: Uint8Array;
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

function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = (t: number) => t * t * (3 - 2 * t), u = f(x - i), v = f(y - j), w = f(z - k);
  const c = (a: number, b: number, d: number) => hash3(i + a, j + b, k + d);
  return (lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v), lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w) - 0.5) * 2;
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

export function grow(g: GrowInput): Hair {
  const h = g.p, r = rng(g.seed ?? 11);
  // 1) Wurzeln gleichmäßig verteilen
  const roots: { p: V3; n: V3; L: number; top: number; edge: number }[] = [];
  const target = 105000 * g.quality * clamp(g.density, 0.4, 1.5);
  // mittlerer Flächenbedarf: Kugelfläche mit variierendem Radius
  const a1 = 0.7548776662466927, a2 = 0.5698402909980532;
  const tries = Math.round(target * 2.9), jit = 1.2 / Math.sqrt(tries);
  for (let i = 0; i < tries; i++) {
    const u = (0.5 + i * a1 + (r() - 0.5) * jit) % 1, v = clamp(((0.5 + i * a2) % 1) + (r() - 0.5) * jit), y = lerp(-0.8, 1, v), az = (u - 0.5) * 360, el = Math.asin(y) * DEG;
    const b = lineAt(g.line, az), above = ((el - b) / DEG) * 9.2;
    // unregelmäßiger, weicher Ansatz
    const edge = above + noise(az * 0.16, 5, 2) * 0.32 + noise(az * 0.6, 1, 7) * 0.14;
    if (edge < 0) continue;
    const c = Math.cos(el / DEG), d: V3 = [c * Math.sin(az / DEG), y, c * Math.cos(az / DEG)], R = skullRadius(g.R, ...d);
    if (r() > (R / 10.5) ** 2) continue;
    if (r() > lerp(0.12, 1, smooth(0, 0.6, edge))) continue;
    const { p, n } = skullPoint(g.R, az, el);
    // am Verlauf Haar für Haar leicht versetzt, sonst entstünde eine Kante
    const { L, top } = lengthAt(h, g.line, h.fade === 'none' ? p : [p[0], p[1] + (r() - 0.5) * 0.9, p[2]]);
    // Lange Haare decken stärker: weniger Strähnen nötig
    if (r() < smooth(0.7, 3, L) * 0.42 + smooth(4, 26, L) * (0.24 + 0.08 * smooth(0.1, 0.5, h.curl))) continue;
    roots.push({ p, n, L, top, edge });
  }
  // Zufällige Reihenfolge: jeder zusammenhängende Abschnitt ist eine gleichmäßige Stichprobe
  for (let i = roots.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [roots[i], roots[j]] = [roots[j], roots[i]]; }

  // 2) Führungssträhnen
  const cell = 1.3, map = new Map<number, number[]>(), guides: Guide[] = [];
  const key = (a: number, b: number, c: number) => (Math.floor(a / cell) + 64) * 16384 + (Math.floor(b / cell) + 64) * 128 + Math.floor(c / cell) + 64;
  const minD = clamp(h.lock, 0.35, 1.4) * 0.62;
  const near = (p: V3, rad: number) => {
    const o: { g: number; d: number }[] = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const l = map.get(key(p[0] + a * cell, p[1] + b * cell, p[2] + c * cell));
      if (l) for (const q of l) { const R = guides[q].root, d = Math.hypot(R[0] - p[0], R[1] - p[1], R[2] - p[2]); if (d < rad) o.push({ g: q, d }); }
    }
    return o.sort((x, y) => x.d - y.d);
  };
  for (let i = 0; i < roots.length && guides.length < 4200; i++) {
    const q = roots[i], k = q.L < 1.2 ? 0.9 : 1;
    if (near(q.p, minD * k * (0.75 + 0.5 * r())).length) continue;
    const L = q.L * (1 + (r() - 0.5) * 0.5 * h.messy);
    guides.push(sim(g, q.p, q.n, L, q.top, r));
    const kk = key(...q.p), l = map.get(kk);
    if (l) l.push(guides.length - 1); else map.set(kk, [guides.length - 1]);
  }

  // 3) Einzelhaare zwischen den Führungen
  const lam0 = h.curl < 0.75 ? lerp(8, 2.1, smooth(0, 0.75, h.curl)) : lerp(2.1, 0.9, (h.curl - 0.75) * 4), ppc = h.curl > 0.05 ? 8 / lam0 : 0;
  const counts = roots.map((q) => (q.L < 0.5 ? 3 : q.L < 1.5 ? 5 : clamp(Math.round(4 + Math.max(Math.min(q.L, 26) * 0.85, q.L * ppc)), 6, 90)));
  const total = counts.reduce((a, b) => a + b, 0), pos = new Float32Array(total * 4), att = new Uint8Array(total * 4);
  const idx = new Uint32Array((total - roots.length) * 2), first = new Uint32Array(roots.length + 1);
  const c = h.curl, wavy = smooth(0.05, 0.3, c), tight = smooth(0.45, 1, c);
  const rad0 = lerp(0.5, c < 0.8 ? 0.46 : 0.24, tight) * wavy;
  let o = 0, e = 0;
  const A: V3 = [0, 0, 0], B: V3 = [0, 0, 0];
  const at = (q: Guide, t: number, out: V3) => {
    const u = clamp(t) * (GN - 1), i = Math.min(GN - 2, u | 0), f = u - i, P = q.pts;
    for (let k = 0; k < 3; k++) out[k] = P[i * 3 + k] * (1 - f) + P[i * 3 + 3 + k] * f - q.root[k];
  };
  for (let s = 0; s < roots.length; s++) {
    first[s] = e;
    const q = roots[s], N = near(q.p, cell).slice(0, 4), m = counts[s];
    const f = r(), fly = r() < 0.03 + 0.05 * h.messy + 0.05 * c ? 1 : 0;
    const g0 = N[0] ? guides[N[0].g] : null;
    const w: number[] = [];
    if (g0) for (const x of N) {
      const q2 = guides[x.g];
      w.push(dot(q2.dir, g0.dir) < 0.35 ? 0 : 1 / (0.12 + x.d) ** 2);
    }
    const W = w.reduce((a, b) => a + b, 0) || 1;
    const Lr = q.L * lerp(1, 0.72 + 0.28 * Math.sqrt(r()), 0.35 + 0.65 * h.messy) * (fly ? 0.9 : 1);
    const jx = (r() - 0.5), jy = (r() - 0.5), jz = (r() - 0.5), fr = (0.05 + 0.2 * h.messy + 0.3 * smooth(0.7, 1, c)) * (fly ? 3 : 1);
    const ph = (g0 ? g0.rnd * 6.283 : 0) + (r() - 0.5) * lerp(0.9, c > 0.85 ? 3 : 0.95, tight), lam = lam0 * (1 + 0.55 * smooth(9, 32, q.L)) * (0.8 + 0.4 * (g0 ? (g0.rnd * 7.3) % 1 : 0.5));
    const cl = h.clump * (fly ? 0.1 : 0.75 + 0.35 * r());
    const core = clamp(1.15 - (N[0] ? N[0].d : 0.5) / (minD * 1.05)) * 255;
    const off: V3 = g0 ? [q.p[0] - g0.root[0], q.p[1] - g0.root[1], q.p[2] - g0.root[2]] : [0, 0, 0];
    for (let i = 0; i < m; i++) {
      const t = i / (m - 1), sl = t * Lr;
      let x = q.p[0], y = q.p[1], z = q.p[2];
      if (g0) {
        B[0] = B[1] = B[2] = 0;
        for (let k = 0; k < N.length; k++) {
          if (!w[k]) continue;
          const G2 = guides[N[k].g];
          at(G2, sl / Math.max(G2.L, 1e-3), A);
          const ww = w[k] / W;
          B[0] += A[0] * ww; B[1] += A[1] * ww; B[2] += A[2] * ww;
        }
        // Bündelung zur Leitsträhne, stärker zu den Spitzen hin
        const k = cl * smooth(0.12, 0.95, t) * smooth(0.6, 2.2, sl);
        x += B[0]; y += B[1]; z += B[2];
        if (k > 0) {
          at(g0, sl / Math.max(g0.L, 1e-3), A);
          x = lerp(x, g0.root[0] + A[0] + off[0] * 0.18, k); y = lerp(y, g0.root[1] + A[1] + off[1] * 0.18, k); z = lerp(z, g0.root[2] + A[2] + off[2] * 0.18, k);
        }
      }
      const am = smooth(0, 1, t) * fr * Math.min(1.6, 0.25 + sl * 0.12);
      x += jx * am + noise(sl * 0.7 + f * 50, 1, s * 0.37) * am * 0.5;
      y += jy * am * 0.7 + noise(sl * 0.7 + f * 50, 9, s * 0.37) * am * 0.4;
      z += jz * am + noise(sl * 0.7 + f * 50, 17, s * 0.37) * am * 0.5;
      const u = o * 4;
      pos[u] = x; pos[u + 1] = y; pos[u + 2] = z; pos[u + 3] = sl;
      att[u] = f * 255; att[u + 1] = g0 ? g0.rnd * 255 : 128; att[u + 2] = t * 255; att[u + 3] = core;
      if (i) { idx[e++] = o - 1; idx[e++] = o; }
      o++;
    }
    // Wellen/Locken um die Mittellinie wickeln
    if (rad0 > 0.01 && Lr > 1.2) {
      const wv = (g0 ? g0.rnd : f) * 97, b = (o - m) * 4, src = pos.slice(b, o * 4);
      for (let i = 1; i < m; i++) {
        const p0 = Math.max(0, i - 1) * 4, p1 = Math.min(m - 1, i + 1) * 4;
        const T = norm([src[p1] - src[p0], src[p1 + 1] - src[p0 + 1], src[p1 + 2] - src[p0 + 2]]), E = norm([src[i * 4], src[i * 4 + 1] + 1, src[i * 4 + 2]]);
        const bi = norm(cross(T, E)), no = cross(bi, T), sl = src[i * 4 + 3];
        const am = rad0 * (1 + 0.6 * smooth(9, 32, Lr)) * smooth(0.4, lerp(4.5, 1.6, tight), sl) * (0.85 + 0.3 * f) * (1 + 0.55 * noise(sl * 0.16, wv, 3)), th = (sl / lam) * 6.283 + ph + 2.6 * noise(sl * 0.13, wv, 11);
        const ca = Math.cos(th) * am, sa = Math.sin(th) * am * lerp(0.35, 1, tight);
        for (let k = 0; k < 3; k++) pos[b + i * 4 + k] = src[i * 4 + k] + bi[k] * ca + no[k] * (sa + am * 0.6);
      }
    }
    // Langes gescheiteltes Haar rahmt das Gesicht: einzelne Strähnen quer über Augen und Nase zur Seite schieben
    if (h.part !== 'none' && Lr > 15) {
      const ex = pos[(o - 1) * 4], sd = (Math.abs(ex) > 2 ? ex > 0 : q.p[0] > partX(h)) ? 1 : -1, lk = smooth(15, 24, Lr);
      for (let i = 1; i < m; i++) {
        const u = (o - m + i) * 4, y = pos[u + 1], a = lk * smooth(5, 0, y) * smooth(3, 5.5, pos[u + 2]) * smooth(-24, -15, y), xs = pos[u] * sd, lim = 6.2 - 0.12 * Math.max(0, -y - 4);
        if (a > 0 && xs < lim) pos[u] = sd * lerp(xs, lim - (lim - xs) * 0.12, a);
      }
    }
    // Nie unter die Haut
    for (let i = 1; i < m; i++) {
      const u = (o - m + i) * 4, x = pos[u], y = pos[u + 1], z = pos[u + 2];
      if (y < -13) continue;
      const l = Math.hypot(x, y, z), R = skullRadius(g.R, x, y, z) + 0.03;
      if (l < R) { pos[u] *= R / l; pos[u + 1] *= R / l; pos[u + 2] *= R / l; }
    }
  }
  first[roots.length] = e;
  return { pos, att, idx, strands: roots.length, first, grid: densityGrid(pos, idx), root: rootMap(g) };
}

/** Haarwurzeln färben die Kopfhaut: rasiert ein Hauch, ab etwa 1 cm fast deckend */
export const stubble = (L: number) => 0.8 * (1 - Math.exp(-2 * Math.pow(L, 0.62)));
function rootMap(g: GrowInput): Uint8Array {
  const o = new Uint8Array(RW * RH * 2), k = Math.min(1.1, 0.35 + 0.65 * g.density);
  for (let j = 0; j < RH; j++) for (let i = 0; i < RW; i++) {
    const az = (i / RW) * 360 - 180, el = ((j + 0.5) / RH) * 180 - 90, c = Math.cos(el / DEG), d: V3 = [c * Math.sin(az / DEG), Math.sin(el / DEG), c * Math.cos(az / DEG)];
    const R = skullRadius(g.R, ...d), q = (j * RW + i) * 2;
    o[q + 1] = Math.min(255, R * 16);
    const above = ((el - lineAt(g.line, az)) / DEG) * 9.2 + noise(az * 0.16, 5, 2) * 0.32 + noise(az * 0.6, 1, 7) * 0.14;
    if (above <= 0) continue;
    o[q] = 255 * Math.min(1, k * stubble(lengthAt(g.p, g.line, [d[0] * R, d[1] * R, d[2] * R]).L) * smooth(0, 0.7, above));
  }
  return o;
}

/** Haardichte im Raum (für Umgebungsverdeckung und weiche Schatten) */
function densityGrid(pos: Float32Array, idx: Uint32Array): Uint8Array {
  const n = G.nx * G.ny * G.nz;
  let D = new Float32Array(n);
  for (let i = 0; i < idx.length; i += 2) {
    const a = idx[i] * 4, b = idx[i + 1] * 4, len = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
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
  const k = (0.011 * 0.8) / G.s ** 3, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(255, D[i] * k * 32);
  return out;
}
