import * as THREE from 'three';
import { CANON_F } from '../data/canonical';
import { add, clamp, dot, getP, invSim, lerp, mul, norm, smooth, sub, V3 } from '../math';
import { NV, Scan, vertexNormals, View } from '../scan/reconstruct';
import { HullData, hullR, NPHI, NTH, TH_MAX } from '../scan/hull';
import { LIGHT } from '../render/lights';

/* ------------------------------------------------------------------ Schädel */

export interface Skull {
  c: V3;
  rx: number;
  ryU: number;
  ryD: number;
  rzF: number;
  rzB: number;
}

const radii = (sk: Skull, d: V3) => [sk.rx, d[1] > 0 ? sk.ryU : sk.ryD, d[2] > 0 ? sk.rzF : sk.rzB];

/** normierter Ellipsoid-Wert: 1 = Oberfläche, <1 innen */
export function skullF(sk: Skull, p: V3) {
  const d = sub(p, sk.c);
  const [rx, ry, rz] = radii(sk, d);
  return Math.hypot(d[0] / rx, d[1] / ry, d[2] / rz);
}
export function skullNormal(sk: Skull, p: V3): V3 {
  const d = sub(p, sk.c);
  const [rx, ry, rz] = radii(sk, d);
  return norm([d[0] / (rx * rx), d[1] / (ry * ry), d[2] / (rz * rz)]);
}
/** Punkt der Schädeloberfläche in Richtung d (Einheitsvektor) */
export function skullAt(sk: Skull, d: V3): V3 {
  const [rx, ry, rz] = radii(sk, d);
  const r = 1 / Math.hypot(d[0] / rx, d[1] / ry, d[2] / rz);
  return add(sk.c, mul(d, r));
}
/** Punkt p radial auf die Schädeloberfläche (+off cm) schieben */
export function onSkull(sk: Skull, p: V3, off = 0): V3 {
  const d = norm(sub(p, sk.c));
  const s = skullAt(sk, d);
  return add(s, mul(skullNormal(sk, s), off));
}

const UPPER_BOUNDARY = [10, 338, 297, 332, 284, 251, 389, 356, 109, 67, 103, 54, 21, 162, 127];

/** Schädel an die oberen Gesichtsränder (Stirn, Schläfen) anpassen */
export function fitSkull(pts: ArrayLike<number>): Skull {
  const cheekW = Math.hypot(pts[454 * 3] - pts[234 * 3], pts[454 * 3 + 1] - pts[234 * 3 + 1], pts[454 * 3 + 2] - pts[234 * 3 + 2]);
  const chin = getP(pts, 152), top = getP(pts, 10);
  const hRatio = clamp((top[1] - chin[1]) / 17.66, 0.88, 1.12);
  const wRatio = clamp(cheekW / 15.32, 0.88, 1.12);
  const prior = { rx: 7.9 * wRatio, rzF: 9.4, cz: -4.2 };
  const eyeY = (pts[33 * 3 + 1] + pts[263 * 3 + 1]) / 2;
  const make = (rx: number, rzF: number, cz: number): Skull => ({
    c: [0, eyeY - 0.06, cz],
    rx,
    ryU: 11.4 * hRatio,
    ryD: 9.0 * hRatio,
    rzF,
    rzB: rzF * 1.08 * lerp(1, wRatio, 0.5),
  });
  const P = UPPER_BOUNDARY.map((i) => getP(pts, i));
  const E = (x: number[]) => {
    const sk = make(x[0], x[1], x[2]);
    let e = 0;
    for (const p of P) e += (skullF(sk, p) - 1) ** 2;
    e += 0.02 * (((x[0] - prior.rx) / prior.rx) ** 2 + ((x[1] - prior.rzF) / prior.rzF) ** 2 + ((x[2] - prior.cz) / 5) ** 2);
    return e;
  };
  let x = [prior.rx, prior.rzF, prior.cz];
  let step = [0.4, 0.4, 0.4];
  let best = E(x);
  for (let it = 0; it < 200; it++) {
    let improved = false;
    for (let k = 0; k < 3; k++)
      for (const sgn of [1, -1]) {
        const y = x.slice();
        y[k] += sgn * step[k];
        const e = E(y);
        if (e < best) {
          best = e;
          x = y;
          improved = true;
        }
      }
    if (!improved) step = step.map((s) => s * 0.5);
    if (step[0] < 0.005) break;
  }
  x[0] = clamp(x[0], 6.8, 9.2);
  x[1] = clamp(x[1], 8.2, 10.6);
  x[2] = clamp(x[2], -6, -2.8);
  return make(x[0], x[1], x[2]);
}

/* ------------------------------------------------------------------ Gesichts-Tiefenkarte */

export class FaceDepth {
  x0 = -9.5; y0 = -11.5; res = 0.15; W = 128; H = 150;
  z: Float32Array;
  constructor(pts: ArrayLike<number>) {
    this.z = new Float32Array(this.W * this.H).fill(NaN);
    for (let t = 0; t < CANON_F.length; t += 3) {
      const a = getP(pts, CANON_F[t]), b = getP(pts, CANON_F[t + 1]), c = getP(pts, CANON_F[t + 2]);
      const gx = (p: V3) => (p[0] - this.x0) / this.res, gy = (p: V3) => (p[1] - this.y0) / this.res;
      const ax = gx(a), ay = gy(a), bx = gx(b), by = gy(b), cx = gx(c), cy = gy(c);
      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(this.W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(this.H - 1, Math.ceil(Math.max(ay, by, cy)));
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-9) continue;
      for (let y = minY; y <= maxY; y++)
        for (let x = minX; x <= maxX; x++) {
          const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
          const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
          const l3 = 1 - l1 - l2;
          if (l1 < -0.02 || l2 < -0.02 || l3 < -0.02) continue;
          const zz = l1 * a[2] + l2 * b[2] + l3 * c[2];
          const i = y * this.W + x;
          if (!(this.z[i] >= zz)) this.z[i] = zz;
        }
    }
  }
  /** Tiefe der Gesichtsoberfläche bei (x,y) oder NaN */
  at(x: number, y: number) {
    const gx = Math.round((x - this.x0) / this.res), gy = Math.round((y - this.y0) / this.res);
    if (gx < 0 || gy < 0 || gx >= this.W || gy >= this.H) return NaN;
    return this.z[gy * this.W + gx];
  }
}

/* ------------------------------------------------------------------ Kopfmodell */

export interface Ear {
  c: V3;
  side: number; // -1 rechts (−x), +1 links (+x)
  h: number;
  w: number;
}

export interface HeadModel {
  pts: Float32Array;
  skull: Skull;
  face: FaceDepth;
  ears: Ear[];
  neck: { cz: number; rx: number; rz: number };
  eyeY: number;
  browY: number;
}

export function makeHeadModel(pts: Float32Array, skullOverride?: Skull): HeadModel {
  const skull = skullOverride ?? fitSkull(pts);
  const face = new FaceDepth(pts);
  const eyeY = (pts[33 * 3 + 1] + pts[263 * 3 + 1]) / 2;
  const browY = (pts[105 * 3 + 1] + pts[334 * 3 + 1]) / 2;
  const ears: Ear[] = [-1, 1].map((side) => {
    const y = eyeY - 1.7, z = skull.c[2] - 0.4;
    const s = skullAt(skull, norm([side, (y - skull.c[1]) / 10, (z - skull.c[2]) / 10]));
    return { c: [s[0] + side * 0.35, y, z] as V3, side, h: 6.2, w: 3.3 };
  });
  return { pts, skull, face, ears, neck: { cz: skull.c[2] + 0.9, rx: skull.rx * 0.68, rz: skull.rzF * 0.6 }, eyeY, browY };
}

/* ------------------------------------------------------------------ Fototexturen */

interface Px {
  data: Uint8ClampedArray;
  W: number;
  H: number;
}
const pxCache = new WeakMap<HTMLCanvasElement, Px>();
export function pixels(c: HTMLCanvasElement): Px {
  let p = pxCache.get(c);
  if (!p) {
    const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
    p = { data: d, W: c.width, H: c.height };
    pxCache.set(c, p);
  }
  return p;
}
export function sample(px: Px, x: number, y: number, r = 1): V3 | null {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < r || yi < r || xi >= px.W - r || yi >= px.H - r) return null;
  let R = 0, G = 0, B = 0, n = 0;
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const i = ((yi + dy) * px.W + xi + dx) * 4;
      R += px.data[i];
      G += px.data[i + 1];
      B += px.data[i + 2];
      n++;
    }
  return [R / n, G / n, B / n];
}
/** Kopfraum-Punkt → Bildpixel der Ansicht */
export function project(v: View, p: V3): [number, number] {
  const q = invSim(v.T, p);
  return [q[0], -q[1]];
}

export const ycc = (c: V3): V3 => [
  0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2],
  128 - 0.168736 * c[0] - 0.331264 * c[1] + 0.5 * c[2],
  128 + 0.5 * c[0] - 0.418688 * c[1] - 0.081312 * c[2],
];

interface Gauss {
  m: V3; // Mittelwert (Y, Cb, Cr)
  s: V3; // Streuung
  rgb: V3;
  n: number;
}

export interface SkinModel {
  rgb: V3;
  skin: Gauss;
  hair: Gauss | null;
  /** Abstand der Modelle in Streuungseinheiten: < 2.5 = Haar und Haut kaum unterscheidbar */
  sep: number;
}

/** Hautproben: Wangen, Nasenrücken, Kinn – Stellen, die praktisch nie von Haaren verdeckt sind */
const SKIN_LMS = [50, 280, 101, 330, 123, 352, 205, 425, 4, 195, 5, 199, 200, 36, 266];

const med = (a: number[]) => a.slice().sort((x, y) => x - y)[a.length >> 1];
const madS = (a: number[], m: number, floor: number) => Math.max(floor, med(a.map((x) => Math.abs(x - m))) * 1.4826 * 1.6);

function gauss(samples: V3[]): Gauss | null {
  if (samples.length < 5) return null;
  const Y = samples.map(ycc);
  const m: V3 = [0, 1, 2].map((k) => med(Y.map((q) => q[k]))) as V3;
  const s: V3 = [madS(Y.map((q) => q[0]), m[0], 14), madS(Y.map((q) => q[1]), m[1], 3.5), madS(Y.map((q) => q[2]), m[2], 3.5)];
  const rgb: V3 = [0, 1, 2].map((k) => med(samples.map((q) => q[k]))) as V3;
  return { m, s, rgb, n: samples.length };
}

function d2(g: Gauss, c: V3) {
  const q = ycc(c);
  return 0.35 * ((q[0] - g.m[0]) / g.s[0]) ** 2 + ((q[1] - g.m[1]) / g.s[1]) ** 2 + ((q[2] - g.m[2]) / g.s[2]) ** 2;
}

/** Farbmodelle für Haut und Haar dieser Person (aus den Scan-Bildern) */
export function skinModel(scan: Scan, hm?: HeadModel): SkinModel | null {
  const v = scan.views.find((x) => x.label === 'Front') || scan.views[0];
  if (!v) return null;
  const px = pixels(v.canvas);
  const s: V3[] = [];
  for (const i of SKIN_LMS) {
    const c = sample(px, v.pix[i * 3], -v.pix[i * 3 + 1], 2);
    if (c) s.push(c);
  }
  const skin = gauss(s);
  if (!skin) return null;
  let hair: Gauss | null = null;
  if (hm) {
    // Haarproben am vorderen Oberkopf (dort ist fast immer Haar, außer bei Glatze)
    const hs: V3[] = [];
    for (const view of scan.views) {
      const pv = pixels(view.canvas);
      for (let A = -40; A <= 40; A += 8)
        for (let th = 12; th <= 32; th += 4) {
          const ph = (A * Math.PI) / 180, t = (th * Math.PI) / 180;
          const p = skullAt(hm.skull, [Math.sin(t) * Math.sin(ph), Math.cos(t), Math.sin(t) * Math.cos(ph)]);
          const n = skullNormal(hm.skull, p);
          if (dot(n, view.camDir) < 0.25) continue;
          const [x, y] = project(view, p);
          const c = sample(pv, x, y, 2);
          if (c) hs.push(c);
        }
    }
    hair = gauss(hs);
  }
  let sep = 99;
  if (hair) {
    sep = Math.sqrt(d2(skin, ycc2rgbProxy(hair.m)));
  }
  return { rgb: skin.rgb, skin, hair, sep };
}

/** ycc → rgb (für Abstandsberechnung im selben Raum) */
function ycc2rgbProxy(q: V3): V3 {
  const [Y, cb, cr] = q;
  return [Y + 1.402 * (cr - 128), Y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128), Y + 1.772 * (cb - 128)];
}

/** Wahrscheinlichkeit, dass Farbe c Haut ist (0..1). Unbekannte Farben (Hintergrund) → niedrig. */
export function skinness(m: SkinModel, c: V3) {
  const ds = d2(m.skin, c);
  const ls = Math.exp(-0.5 * ds);
  if (!m.hair || m.sep < 2.5) return ls;
  const lh = Math.exp(-0.5 * d2(m.hair, c));
  return (ls / (ls + lh + 1e-9)) * Math.min(1, ls * 4 + 0.15);
}

/** Wahrscheinlichkeit für Haar (0..1); unbekannte Farben → niedrig */
export function hairness(m: SkinModel, c: V3) {
  if (!m.hair) return 0;
  const lh = Math.exp(-0.5 * d2(m.hair, c));
  const ls = Math.exp(-0.5 * d2(m.skin, c));
  return (lh / (lh + ls + 1e-9)) * Math.min(1, lh * 4 + 0.1);
}

/* ------------------------------------------------------------------ Geometrie */

interface GeoData {
  pos: number[];
  nrm: number[];
  idx: number[];
  base: number[];
  skinFilter: number[]; // 1 = Foto nur verwenden, wo Haut erkannt wird
  photoOK: number[]; // 0 = nie Foto (z. B. T-Shirt)
  lm?: boolean; // Vertex i = Landmarke i (exakte Bildkoordinaten verwenden)
}
const newGeo = (): GeoData => ({ pos: [], nrm: [], idx: [], base: [], skinFilter: [], photoOK: [] });

function pushV(g: GeoData, p: V3, n: V3, base: V3, filt: number, ok = 1) {
  g.pos.push(...p);
  g.nrm.push(...n);
  g.base.push(...base);
  g.skinFilter.push(filt);
  g.photoOK.push(ok);
  return g.pos.length / 3 - 1;
}

function grid(g: GeoData, nu: number, nv: number, f: (u: number, v: number) => { p: V3; n: V3; base: V3; filt: number; ok?: number }, wrapU = true) {
  const start = g.pos.length / 3;
  const cols = wrapU ? nu : nu + 1;
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i < cols; i++) {
      const r = f(i / nu, j / nv);
      pushV(g, r.p, r.n, r.base, r.filt, r.ok ?? 1);
    }
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const i1 = wrapU ? (i + 1) % nu : i + 1;
      const a = start + j * cols + i, b = start + j * cols + i1, c = start + (j + 1) * cols + i, d = start + (j + 1) * cols + i1;
      g.idx.push(a, c, b, b, c, d);
    }
}

function recomputeNormals(g: GeoData) {
  const n = new Float32Array(g.pos.length);
  for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [g.idx[t], g.idx[t + 1], g.idx[t + 2]];
    const pa = getP(g.pos, a), pb = getP(g.pos, b), pc = getP(g.pos, c);
    const e1 = sub(pb, pa), e2 = sub(pc, pa);
    const fn: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) n[i * 3 + k] += fn[k];
  }
  for (let i = 0; i < n.length / 3; i++) {
    const v = norm(getP(n, i));
    g.nrm[i * 3] = v[0];
    g.nrm[i * 3 + 1] = v[1];
    g.nrm[i * 3 + 2] = v[2];
  }
}

/** Dreiecke so drehen, dass die Normalen von einem Zentrum weg zeigen */
function orientOutward(g: GeoData, center: (p: V3) => V3) {
  let s = 0;
  for (let i = 0; i < g.pos.length / 3; i++) {
    const p = getP(g.pos, i);
    s += Math.sign(dot(getP(g.nrm, i), sub(p, center(p))));
  }
  if (s < 0) {
    for (let t = 0; t < g.idx.length; t += 3) [g.idx[t + 1], g.idx[t + 2]] = [g.idx[t + 2], g.idx[t + 1]];
    for (let k = 0; k < g.nrm.length; k++) g.nrm[k] = -g.nrm[k];
  }
}

export const SKIN_DEFAULT: V3 = [214, 170, 145];
export const SHIRT: V3 = [58, 62, 70];

export function buildSkullGeo(hm: HeadModel, skin: V3): GeoData {
  const g = newGeo();
  const sk = hm.skull;
  grid(g, 112, 80, (u, v) => {
    const th = v * Math.PI * 0.86, ph = u * Math.PI * 2;
    const d: V3 = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
    let p = skullAt(sk, d);
    if (d[2] > 0) {
      const fz = hm.face.at(p[0], p[1]);
      if (fz === fz && p[2] > fz - 0.12) p = [p[0], p[1], fz - 0.12];
    }
    return { p, n: skullNormal(sk, p), base: skin, filt: 1 };
  });
  recomputeNormals(g);
  orientOutward(g, () => sk.c);
  return g;
}

function buildFaceGeo(hm: HeadModel, skin: V3): GeoData {
  const g = newGeo();
  const n = vertexNormals(hm.pts);
  for (let i = 0; i < NV; i++) {
    const p = getP(hm.pts, i);
    // Stirn oberhalb der Brauen und Schläfen: dort könnten Haare im Foto sein
    const filt = p[1] > hm.browY + 0.9 || (Math.abs(p[0]) > 6.4 && p[1] > hm.eyeY - 1.5) ? 1 : 0;
    pushV(g, p, getP(n, i), skin, filt);
  }
  for (let t = 0; t < CANON_F.length; t++) g.idx.push(CANON_F[t]);
  g.lm = true;
  return g;
}

const JAW_LOOP = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454];

/** Querschnitt von Hals/Schultern auf Höhe y */
export function neckShape(hm: HeadModel, y: number) {
  const { cz, rx, rz } = hm.neck;
  // Hals wird nach unten zu den Schultern breiter
  const sh = smooth(-15, -27, y);
  return { W: lerp(rx, 20.5, sh), D: lerp(rz, 10.5, smooth(-15, -30, y)), cz: cz - sh * 1.2, e: lerp(2, 3.2, sh) };
}

function neckPoint(hm: HeadModel, ang: number, y: number): V3 {
  const { W, D, cz, e } = neckShape(hm, y);
  const s = Math.sin(ang), c = Math.cos(ang);
  const k = Math.pow(Math.pow(Math.abs(s), e) + Math.pow(Math.abs(c), e), -1 / e);
  return [W * s * k, y, cz + D * c * k];
}

function buildNeckGeo(hm: HeadModel, skin: V3): GeoData {
  const g = newGeo();
  const yTop = hm.skull.c[1] - 3, yBot = -44;
  grid(g, 64, 48, (u, v) => {
    const ang = u * Math.PI * 2;
    const y = lerp(yTop, yBot, v);
    const p = neckPoint(hm, ang, y);
    // Halsausschnitt des T-Shirts
    const neckline = lerp(-17.5, -15.2, (1 - Math.cos(ang)) / 2);
    const shirt = y < neckline;
    return { p, n: [Math.sin(ang), 0, Math.cos(ang)], base: shirt ? SHIRT : skin, filt: 1, ok: shirt ? 0 : 1 };
  });
  recomputeNormals(g);
  orientOutward(g, (p) => [0, p[1], hm.neck.cz]);
  return g;
}

/** Fläche unter dem Kiefer: Kieferkontur → Hals */
function buildJawGeo(hm: HeadModel, skin: V3): GeoData {
  const g = newGeo();
  const rows = 4;
  const N = JAW_LOOP.length;
  for (let k = 0; k < N; k++) {
    const b = getP(hm.pts, JAW_LOOP[k]);
    const ang = Math.atan2(b[0], b[2] - hm.neck.cz);
    const target = neckPoint(hm, ang, Math.min(b[1] - 1.6, hm.eyeY - 4.5));
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      let p: V3 = [lerp(b[0], target[0], t), lerp(b[1], target[1], t), lerp(b[2], target[2], t)];
      p = [p[0], p[1] - Math.sin(t * Math.PI) * 0.9, p[2]];
      pushV(g, p, [0, -1, 0], skin, 1);
    }
  }
  for (let k = 0; k < N - 1; k++)
    for (let r = 0; r < rows; r++) {
      const a = k * (rows + 1) + r, b = a + 1, c = a + rows + 1, d = c + 1;
      g.idx.push(a, c, b, b, c, d);
    }
  recomputeNormals(g);
  // Ausrichtung prüfen: Normale soll nach unten/außen zeigen
  const mid = Math.floor(N / 2) * (rows + 1) + 2;
  if (g.nrm[mid * 3 + 1] > 0) {
    for (let t = 0; t < g.idx.length; t += 3) [g.idx[t + 1], g.idx[t + 2]] = [g.idx[t + 2], g.idx[t + 1]];
    for (let i = 0; i < g.nrm.length; i++) g.nrm[i] = -g.nrm[i];
  }
  return g;
}

function buildEarGeo(hm: HeadModel, skin: V3): GeoData {
  const g = newGeo();
  const earSkin: V3 = [Math.min(255, skin[0] * 1.02), skin[1] * 0.93, skin[2] * 0.92];
  for (const e of hm.ears) {
    const tilt = (-14 * Math.PI) / 180; // nach hinten geneigt
    grid(g, 40, 24, (u, v) => {
      const th = v * Math.PI, ph = u * Math.PI * 2;
      // lokales Ellipsoid: a = nach außen, b = Höhe, c = Breite
      let a = Math.sin(th) * Math.cos(ph), b = Math.cos(th), c = Math.sin(th) * Math.sin(ph);
      const rim = Math.hypot(b, c);
      // Ohrmuschel: Außenseite in der Mitte eingedellt, Rand (Helix) dicker
      const outer = a > 0 ? 1 : 0;
      let ta = a * 0.75;
      if (outer) ta = a * (0.25 + 0.75 * smooth(0.55, 0.95, rim)) - 0.25 * (1 - rim);
      b *= e.h / 2 * (c < 0 ? 1 : 0.92);
      c *= e.w / 2;
      // Ohrläppchen schmaler
      if (b < -1.5) c *= lerp(1, 0.7, smooth(-1.5, -3.1, b));
      const by = b * Math.cos(tilt) - c * Math.sin(tilt);
      const bz = b * Math.sin(tilt) + c * Math.cos(tilt);
      // abstehend: Außenseite ca. 20° nach vorne gedreht
      const flare = (20 * Math.PI) / 180;
      const ox = ta * 0.9 * Math.cos(flare) + bz * Math.sin(flare) * 0.25;
      const p: V3 = [e.c[0] + e.side * (ox + 0.4), e.c[1] + by, e.c[2] + bz];
      return { p, n: [e.side, 0, 0], base: earSkin, filt: 1 };
    });
  }
  recomputeNormals(g);
  // Normalen nach außen (vom Ohrzentrum weg) ausrichten
  for (let i = 0; i < g.pos.length / 3; i++) {
    const p = getP(g.pos, i);
    const e = p[0] > 0 ? hm.ears[1] : hm.ears[0];
    if (dot(getP(g.nrm, i), sub(p, e.c)) < 0) {
      // Dreiecksreihenfolge passt nicht – für gesamten Grid flippen
      for (let t = 0; t < g.idx.length; t += 3) [g.idx[t + 1], g.idx[t + 2]] = [g.idx[t + 2], g.idx[t + 1]];
      for (let k = 0; k < g.nrm.length; k++) g.nrm[k] = -g.nrm[k];
      break;
    }
  }
  return g;
}

/* ------------------------------------------------------------------ Material */

const MAXV = 4;

const headVert = /* glsl */ `
attribute vec2 uv0; attribute vec2 uv1; attribute vec2 uv2; attribute vec2 uv3;
attribute vec4 wSkin; attribute vec4 wRaw; attribute vec3 base;
varying vec2 vUv0; varying vec2 vUv1; varying vec2 vUv2; varying vec2 vUv3;
varying vec4 vW; varying vec3 vBase; varying vec3 vN; varying vec3 vPos;
uniform float rawMode;
void main(){
  vUv0=uv0; vUv1=uv1; vUv2=uv2; vUv3=uv3;
  vW = mix(wSkin, wRaw, rawMode);
  vBase = base;
  vN = normalize(normalMatrix*normal);
  vec4 wp = modelMatrix*vec4(position,1.0);
  vPos = wp.xyz;
  gl_Position = projectionMatrix*viewMatrix*wp;
}`;

const headFrag = /* glsl */ `
precision highp float;
uniform sampler2D t0; uniform sampler2D t1; uniform sampler2D t2; uniform sampler2D t3;
uniform vec3 keyDir; uniform vec3 fillDir; uniform float photoMix;
varying vec2 vUv0; varying vec2 vUv1; varying vec2 vUv2; varying vec2 vUv3;
varying vec4 vW; varying vec3 vBase; varying vec3 vN; varying vec3 vPos;
void main(){
  float s = vW.x+vW.y+vW.z+vW.w;
  vec3 photo = vec3(0.0);
  if (s > 0.0001) {
    photo = (texture2D(t0,vUv0).rgb*vW.x + texture2D(t1,vUv1).rgb*vW.y + texture2D(t2,vUv2).rgb*vW.z + texture2D(t3,vUv3).rgb*vW.w)/s;
  }
  float cov = clamp(s,0.0,1.0)*photoMix;
  vec3 n = normalize(vN);
  float key = max(dot(n, normalize(keyDir)),0.0);
  float fill = max(dot(n, normalize(fillDir)),0.0);
  float shade = 0.42 + 0.5*key + 0.18*fill;
  vec3 baseLit = vBase*shade;
  vec3 photoLit = photo*(0.9 + 0.12*key);
  vec3 col = mix(baseLit, photoLit, cov);
  gl_FragColor = vec4(col,1.0);
  #include <colorspace_fragment>
}`;

export function headMaterial(views: View[]): THREE.ShaderMaterial {
  const dummy = new THREE.DataTexture(new Uint8Array([200, 160, 140, 255]), 1, 1);
  dummy.needsUpdate = true;
  const tex = (i: number) => {
    const v = views[i];
    if (!v) return dummy;
    const t = new THREE.CanvasTexture(v.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  dummy.colorSpace = THREE.SRGBColorSpace;
  return new THREE.ShaderMaterial({
    uniforms: {
      t0: { value: tex(0) },
      t1: { value: tex(1) },
      t2: { value: tex(2) },
      t3: { value: tex(3) },
      keyDir: { value: LIGHT.key },
      fillDir: { value: LIGHT.fill },
      photoMix: { value: 1 },
      rawMode: { value: 0 },
    },
    vertexShader: headVert,
    fragmentShader: headFrag,
  });
}

/** Fotogewichte und UVs je Vertex berechnen und als Three-Geometrie ausgeben */
/** liegt p von der Ansicht aus hinter dem Gesicht (z. B. Hals unter dem Kinn)? */
function occludedByFace(hm: HeadModel, p: V3, cam: V3): boolean {
  for (let t = 0.6; t < 14; t += 0.6) {
    const q: V3 = [p[0] + cam[0] * t, p[1] + cam[1] * t, p[2] + cam[2] * t];
    const fz = hm.face.at(q[0], q[1]);
    if (fz === fz && q[2] < fz - 0.35 && q[2] > fz - 6) return true;
  }
  return false;
}

function finalize(g: GeoData, views: View[], skinM: SkinModel | null, hm?: HeadModel): THREE.BufferGeometry {
  const n = g.pos.length / 3;
  const uvs = Array.from({ length: MAXV }, () => new Float32Array(n * 2));
  const wSkin = new Float32Array(n * 4), wRaw = new Float32Array(n * 4);
  const base = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) base[i * 3 + k] = Math.pow(g.base[i * 3 + k] / 255, 2.2);
    if (!g.photoOK[i]) continue;
    const p = getP(g.pos, i), nn = getP(g.nrm, i);
    for (let vi = 0; vi < Math.min(MAXV, views.length); vi++) {
      const v = views[vi];
      const [x, y] = g.lm ? [v.pix[i * 3], -v.pix[i * 3 + 1]] : project(v, p);
      uvs[vi][i * 2] = x / v.canvas.width;
      uvs[vi][i * 2 + 1] = 1 - y / v.canvas.height;
      if (x < 2 || y < 2 || x > v.canvas.width - 2 || y > v.canvas.height - 2) continue;
      const facing = dot(nn, v.camDir);
      let w = smooth(0.12, 0.55, facing) ** 1.5;
      if (w > 0 && hm && !g.lm && occludedByFace(hm, p, v.camDir)) w = 0;
      if (v.label === 'Front') w *= 1.6;
      if (w <= 0) continue;
      wRaw[i * 4 + vi] = w;
      let ws = w;
      if (g.skinFilter[i] && skinM) {
        const c = sample(pixels(v.canvas), x, y, 1);
        ws = c ? w * smooth(0.18, 0.5, skinness(skinM, c)) : 0;
      }
      wSkin[i * 4 + vi] = ws;
    }
    // Abdeckung: Summe der Gewichte → 1 wenn gut sichtbar
    for (const W of [wSkin, wRaw]) {
      const s = W[i * 4] + W[i * 4 + 1] + W[i * 4 + 2] + W[i * 4 + 3];
      const raw = Math.max(W === wSkin ? wRaw[i * 4] + wRaw[i * 4 + 1] + wRaw[i * 4 + 2] + wRaw[i * 4 + 3] : s, 1e-6);
      const cover = clamp(raw / 0.6); // sichtbar
      const keep = W === wSkin ? s / raw : 1;
      const k = s > 0 ? (cover * keep) / s : 0;
      for (let j = 0; j < 4; j++) W[i * 4 + j] *= k;
    }
  }
  // Fotogewichte glätten (2 Durchgänge über Nachbarn) für weiche Übergänge
  smoothAttr(wSkin, 4, g.idx, n, 2);
  smoothAttr(wRaw, 4, g.idx, n, 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nrm, 3));
  uvs.forEach((u, k) => geo.setAttribute('uv' + k, new THREE.BufferAttribute(u, 2)));
  geo.setAttribute('wSkin', new THREE.BufferAttribute(wSkin, 4));
  geo.setAttribute('wRaw', new THREE.BufferAttribute(wRaw, 4));
  geo.setAttribute('base', new THREE.BufferAttribute(base, 3));
  geo.setIndex(g.idx);
  return geo;
}

function smoothAttr(a: Float32Array, k: number, idx: number[], n: number, passes: number) {
  for (let p = 0; p < passes; p++) {
    const acc = new Float32Array(a.length), cnt = new Float32Array(n);
    for (let t = 0; t < idx.length; t += 3)
      for (let e = 0; e < 3; e++) {
        const i = idx[t + e];
        for (const j of [idx[t], idx[t + 1], idx[t + 2]]) {
          for (let c = 0; c < k; c++) acc[i * k + c] += a[j * k + c];
          cnt[i]++;
        }
      }
    for (let i = 0; i < n; i++) if (cnt[i]) for (let c = 0; c < k; c++) a[i * k + c] = acc[i * k + c] / cnt[i];
  }
}

export interface HeadBuild {
  group: THREE.Group;
  material: THREE.ShaderMaterial;
  skinRGB: V3;
  /** Teile, die in der Scan-Ansicht („Vorher“) durch die Hülle ersetzt werden (Schädel, Kiefer-Unterseite, Ohren) */
  bald: THREE.Object3D[];
  /** gescannter Kopf mit echten Haaren (nur „Vorher“) */
  scanned: THREE.Mesh | null;
  setBefore(on: boolean): void;
}

/* ------------------------------------------------------------------ Scan-Hülle */

const hullVert = /* glsl */ `
varying vec2 vUv; varying vec3 vN;
void main(){
  vUv = uv;
  vN = normalize(mat3(modelMatrix)*normal);
  gl_Position = projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.0);
}`;
const hullFrag = /* glsl */ `
precision highp float;
uniform sampler2D map; uniform vec3 keyDir;
varying vec2 vUv; varying vec3 vN;
void main(){
  vec3 c = texture2D(map, vUv).rgb;
  float key = max(dot(normalize(vN), normalize(keyDir)), 0.0);
  gl_FragColor = vec4(c*(0.86 + 0.18*key), 1.0);
  #include <colorspace_fragment>
}`;

function buildHullMesh(hm: HeadModel, h: HullData): THREE.Mesh {
  const NU = NPHI * 2, NVv = NTH * 2;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= NVv; j++) {
    const th = (j / NVv) * TH_MAX;
    for (let i = 0; i <= NU; i++) {
      const ph = (i / NU) * Math.PI * 2;
      const d: V3 = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
      const r = hullR(h, d);
      let p: V3 = [h.c[0] + d[0] * r, h.c[1] + d[1] * r, h.c[2] + d[2] * r];
      // Gesicht kommt vom genauen Landmarken-Netz: Hülle dort dahinter legen
      if (d[2] > 0) {
        const fz = hm.face.at(p[0], p[1]);
        if (fz === fz && p[2] > fz - 0.15) p = [p[0], p[1], fz - 0.15];
      }
      pos.push(...p);
      uv.push(i / NU, 1 - j / NVv);
    }
  }
  // unterhalb des Kinns übernimmt das Hals-Modell (die Hülle ist dort grob: Kragen, Schultern)
  const mouthY = hm.pts[14 * 3 + 1];
  const earZ = hm.ears[0].c[2];
  const low = (v: number) => pos[v * 3 + 1] < mouthY && pos[v * 3 + 2] > earZ + 1.2;
  for (let j = 0; j < NVv; j++)
    for (let i = 0; i < NU; i++) {
      const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1;
      if (!(low(a) && low(c) && low(b))) idx.push(a, c, b);
      if (!(low(b) && low(c) && low(d))) idx.push(b, c, d);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Normalen nach außen
  const n = geo.getAttribute('normal') as THREE.BufferAttribute;
  let s = 0;
  for (let i = 0; i < n.count; i += 37) s += Math.sign(n.getX(i) * (pos[i * 3] - h.c[0]) + n.getY(i) * (pos[i * 3 + 1] - h.c[1]) + n.getZ(i) * (pos[i * 3 + 2] - h.c[2]));
  if (s < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    geo.setIndex(idx);
    geo.computeVertexNormals();
  }
  const tex = new THREE.CanvasTexture(h.tex);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  const mat = new THREE.ShaderMaterial({ uniforms: { map: { value: tex }, keyDir: { value: LIGHT.key } }, vertexShader: hullVert, fragmentShader: hullFrag });
  return new THREE.Mesh(geo, mat);
}

export function buildHead(hm: HeadModel, scan: Scan | null): HeadBuild {
  const views = scan?.views ?? [];
  const sm = scan ? skinModel(scan, hm) : null;
  const skin: V3 = sm ? sm.rgb : SKIN_DEFAULT;
  const material = headMaterial(views);
  const group = new THREE.Group();
  const bald: THREE.Object3D[] = [];
  const parts: [GeoData, boolean][] = [
    [buildFaceGeo(hm, skin), false],
    [buildSkullGeo(hm, skin), true],
    [buildJawGeo(hm, skin), true],
    [buildEarGeo(hm, skin), true],
    [buildNeckGeo(hm, skin), false],
  ];
  for (const [g, isBald] of parts) {
    const mesh = new THREE.Mesh(finalize(g, views, sm, hm), material);
    group.add(mesh);
    if (isBald) bald.push(mesh);
  }
  let scanned: THREE.Mesh | null = null;
  if (scan?.hull) {
    scanned = buildHullMesh(hm, scan.hull);
    scanned.visible = false;
    group.add(scanned);
  }
  return {
    group,
    material,
    skinRGB: skin,
    bald,
    scanned,
    setBefore(on: boolean) {
      material.uniforms.rawMode.value = on ? 1 : 0;
      if (scanned) {
        scanned.visible = on;
        for (const b of bald) b.visible = !on;
      }
    },
  };
}
