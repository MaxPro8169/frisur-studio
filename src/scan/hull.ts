import { clamp, dot, norm, procrustes, V3 } from '../math';
import type { HeadModel, Skull } from '../head/head';
import { ALIGN_W, NV, View } from './reconstruct';
import { clsAt } from './segmenter';
import type { Capture, KeyFrame } from './turntable';
import { KF } from './turntable';

/* ------------------------------------------------------------------ Kameras */

/** Abbildung Kopfraum (cm) → Pixel eines Keyframes (y nach unten), schwache Perspektive */
export interface Cam {
  key: KeyFrame;
  M: number[]; // 3×3 Kopf → Kamera
  s: number; // Pixel je cm
  ox: number;
  oy: number;
  camDir: V3; // Richtung zur Kamera im Kopfraum
  face: boolean;
  /** Abstand Kamera – Kopf-Ursprung (cm): echte Perspektive */
  D: number;
  /** nur Hinterkopf-Kameras: Werte für das Drehachsen-Modell */
  ax?: { th: number; sSrc: number; k: number; cropX: number };
}

export function camProject(c: Cam, p: V3): [number, number] {
  const M = c.M;
  const zc = M[6] * p[0] + M[7] * p[1] + M[8] * p[2];
  const g = (c.s * c.D) / Math.max(c.D * 0.3, c.D - zc);
  return [c.ox + g * (M[0] * p[0] + M[1] * p[1] + M[2] * p[2]), c.oy - g * (M[3] * p[0] + M[4] * p[1] + M[5] * p[2])];
}

/** Brennweite (Pixel des Quellbilds) – typische Handy-Frontkamera */
export const focalOf = (W: number, H: number) => 0.9 * Math.max(W, H);

const rotXY = (pitchDeg: number, yawDeg: number) => {
  // M = Rx(pitch) · Ry(−yaw)
  const a = (pitchDeg * Math.PI) / 180, b = (-yawDeg * Math.PI) / 180;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  const Rx = [1, 0, 0, 0, ca, -sa, 0, sa, ca];
  const Ry = [cb, 0, sb, 0, 1, 0, -sb, 0, cb];
  const o = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += Rx[i * 3 + k] * Ry[k * 3 + j];
  return o;
};

const median = (a: number[]) => {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[s.length >> 1];
};

/** Kameras aller Keyframes bestimmen (Gesicht: exakt; Hinterkopf: Drehachsen-Modell) */
export function makeCams(cap: Capture, pts: Float32Array): Cam[] {
  const sc = cap.scale;
  const faceRecs = cap.track.filter((r) => r.face && isFinite(r.ox));
  // Drehachse: ox = Ax − s(aₓ cosθ − a_z sinθ)
  let Ax = median(faceRecs.map((r) => r.ox)), axx = 0, azz = 0;
  if (faceRecs.length >= 6) {
    const A: number[][] = [], y: number[] = [];
    for (const r of faceRecs) {
      const s = r.s / sc, th = (r.yaw * Math.PI) / 180;
      A.push([1, -s * Math.cos(th), s * Math.sin(th)]);
      y.push(r.ox);
    }
    const sol = lsq(A, y, [0, 1e-2, 1e-2]);
    if (sol) [Ax, axx, azz] = [sol[0], clamp(sol[1], -6, 6), clamp(sol[2], -9, 6)];
  }
  const Ht = median(faceRecs.filter((r) => isFinite(r.top)).map((r) => (r.oy - r.top) / (r.s / sc)));
  const pitch0 = median(faceRecs.map((r) => r.pitch));
  const sAt = (ti: number) => {
    // Maßstab zeitlich zwischen den nächsten Gesichtsaufnahmen interpolieren
    let a = -1, b = -1;
    for (let i = ti; i >= 0; i--) if (cap.track[i].face && isFinite(cap.track[i].s)) { a = i; break; }
    for (let i = ti; i < cap.track.length; i++) if (cap.track[i].face && isFinite(cap.track[i].s)) { b = i; break; }
    const sa = a >= 0 ? cap.track[a].s : NaN, sb = b >= 0 ? cap.track[b].s : NaN;
    if (isFinite(sa) && isFinite(sb)) {
      const ta = cap.track[a].t, tb = cap.track[b].t, t = cap.track[ti].t;
      return (sa + ((sb - sa) * (t - ta)) / Math.max(1, tb - ta)) / sc;
    }
    return (isFinite(sa) ? sa : isFinite(sb) ? sb : median(faceRecs.map((r) => r.s))) / sc;
  };

  const fSrc = focalOf(cap.srcW || 1280, cap.srcH || 960);
  // mittlere Tiefe der Gesichtspunkte in Kamerarichtung (Kopfraum), frontal
  let zbar = 0;
  for (let i = 0; i < NV; i++) zbar += pts[i * 3 + 2];
  zbar /= NV;
  /** Gesichts-Maßstab (Pixel je cm in Gesichtsebene) → Maßstab und Abstand am Kopf-Ursprung */
  const persp = (sFace: number, f: number, zf: number) => {
    const D = f / sFace + zf;
    return { s0: f / D, D };
  };

  const cams: Cam[] = [];
  for (const key of cap.keys) {
    const k = KF / key.crop.size;
    if (key.pix) {
      const T = procrustes(key.pix, pts, NV, ALIGN_W);
      const R = T.R;
      const M = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]; // Rᵀ
      // pix = Rᵀ(P − t)/s  → Ursprung (P=0)
      const px0 = -(M[0] * T.t[0] + M[1] * T.t[1] + M[2] * T.t[2]) / T.s;
      const py0 = -(M[3] * T.t[0] + M[4] * T.t[1] + M[5] * T.t[2]) / T.s;
      let zf = 0;
      for (let i = 0; i < NV; i++) zf += M[6] * pts[i * 3] + M[7] * pts[i * 3 + 1] + M[8] * pts[i * 3 + 2];
      zf /= NV;
      const { s0, D } = persp(1 / T.s, fSrc * k, zf);
      cams.push({ key, M, s: s0, D, ox: px0, oy: -py0, camDir: norm([M[6], M[7], M[8]]), face: true });
    } else {
      const r = cap.track[key.ti];
      const s = sAt(key.ti);
      const th = (r.yaw * Math.PI) / 180;
      const ox = Ax - s * (axx * Math.cos(th) - azz * Math.sin(th));
      const oy = isFinite(r.top) && isFinite(Ht) ? r.top + s * Ht : median(faceRecs.map((q) => q.oy));
      const M = rotXY(isFinite(pitch0) ? pitch0 : 0, r.yaw);
      const { s0, D } = persp(s * k, fSrc * k, zbar);
      cams.push({
        key,
        M,
        s: s0,
        D,
        ox: (ox - key.crop.x) * k,
        oy: (oy - key.crop.y) * k,
        camDir: norm([M[6], M[7], M[8]]),
        face: false,
        ax: { th, sSrc: s, k, cropX: key.crop.x },
      });
    }
  }
  axisState = { faceRecs: faceRecs.map((r) => ({ ox: r.ox, s: r.s / sc, th: (r.yaw * Math.PI) / 180 })), ax: axx, az: azz };
  return cams;
}

let axisState: { faceRecs: { ox: number; s: number; th: number }[]; ax: number; az: number } | null = null;

/** Hinterkopf-Kameras für eine Drehachse (aₓ, a_z im Kopfraum) setzen */
function applyAxis(cams: Cam[], ax: number, az: number) {
  const fr = axisState!.faceRecs;
  const Ax = median(fr.map((r) => r.ox + r.s * (ax * Math.cos(r.th) - az * Math.sin(r.th))));
  for (const k of cams) {
    if (!k.ax) continue;
    const a = k.ax;
    k.ox = (Ax - a.sSrc * (ax * Math.cos(a.th) - az * Math.sin(a.th)) - a.cropX) * a.k;
  }
}

/** grobe Hülle (wenige Richtungen) – Volumen als Maß, wie gut alle Silhouetten zusammenpassen */
function coarseVolume(cams: Cam[], c: V3): number {
  let vol = 0;
  const NP = 36, NT = 18;
  for (let j = 1; j < NT; j++) {
    const th = (j / NT) * Math.PI * 0.62;
    for (let i = 0; i < NP; i++) {
      const ph = (i / NP) * Math.PI * 2;
      const d: V3 = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
      let lo = 2, hi = 24;
      for (let it = 0; it < 9; it++) {
        const m = (lo + hi) / 2;
        const p: V3 = [c[0] + d[0] * m, c[1] + d[1] * m, c[2] + d[2] * m];
        let out = 0;
        for (const k of cams) {
          const [x, y] = camProject(k, p);
          const cl = clsAt(k.key.seg, x, y);
          if (!(cl === 1 || cl === 2 || cl === 3 || cl === 5) && ++out > 1) break;
        }
        if (out > 1) hi = m;
        else lo = m;
      }
      vol += lo * lo * lo * Math.sin(th);
    }
  }
  return vol;
}

/**
 * Drehachse so wählen, dass die Silhouetten aller Ansichten am besten zusammenpassen
 * (falsche Achse → Ansichten widersprechen sich → die Schnittmenge schrumpft).
 */
export function fitAxis(cams: Cam[], c: V3): { ax: number; az: number } | null {
  if (!axisState || axisState.faceRecs.length < 3 || !cams.some((k) => k.ax)) return null;
  const use = cams.filter((k) => k.key.role !== 'hairline');
  let best = { ax: axisState.ax, az: axisState.az, v: -1 };
  const tryAt = (ax: number, az: number) => {
    applyAxis(cams, ax, az);
    const v = coarseVolume(use, c);
    if (v > best.v) best = { ax, az, v };
  };
  for (let ax = -4; ax <= 4.01; ax += 2) for (let az = -14; az <= 4.01; az += 2) tryAt(ax, az);
  for (const st of [0.8, 0.3]) {
    const b0 = { ...best };
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if (dx || dz) tryAt(b0.ax + dx * st, b0.az + dz * st);
  }
  applyAxis(cams, best.ax, best.az);
  return best;
}

/** kleine Normalgleichung mit Tikhonov-Regularisierung */
function lsq(A: number[][], y: number[], reg: number[]): number[] | null {
  const n = A[0].length;
  const N = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  for (let r = 0; r < A.length; r++)
    for (let i = 0; i < n; i++) {
      b[i] += A[r][i] * y[r];
      for (let j = 0; j < n; j++) N[i][j] += A[r][i] * A[r][j];
    }
  for (let i = 0; i < n; i++) N[i][i] += reg[i] * A.length;
  // Gauß-Elimination
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(N[r][i]) > Math.abs(N[p][i])) p = r;
    if (Math.abs(N[p][i]) < 1e-12) return null;
    [N[i], N[p]] = [N[p], N[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = N[r][i] / N[i][i];
      for (let c = i; c < n; c++) N[r][c] -= f * N[i][c];
      b[r] -= f * b[i];
    }
  }
  return b.map((v, i) => v / N[i][i]);
}

/* ------------------------------------------------------------------ Hülle */

export const NPHI = 96;
export const NTH = 64;
export const TH_MAX = Math.PI * 0.8;

export interface HullData {
  c: V3;
  r: Float32Array; // NTH+1 × NPHI Radien (cm)
  hairP: Float32Array; // Wahrscheinlichkeit Haar an der Oberfläche
  seen: Float32Array; // 0..1 wie gut die Richtung durch Silhouetten bestimmt ist
  tex: HTMLCanvasElement; // Equirect-Textur (φ × θ)
}

export const dirOf = (i: number, j: number): V3 => {
  const th = (j / NTH) * TH_MAX, ph = (i / NPHI) * Math.PI * 2;
  return [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
};

/** Radius der Hülle in Richtung d (bilinear) */
export function hullR(h: HullData, d: V3): number {
  const th = Math.acos(clamp(d[1], -1, 1));
  let ph = Math.atan2(d[0], d[2]);
  if (ph < 0) ph += Math.PI * 2;
  const fj = clamp((th / TH_MAX) * NTH, 0, NTH), fi = (ph / (Math.PI * 2)) * NPHI;
  const j0 = Math.min(NTH - 1, Math.floor(fj)), i0 = Math.floor(fi) % NPHI, i1 = (i0 + 1) % NPHI;
  const tj = fj - j0, ti = fi - Math.floor(fi);
  const g = (j: number, i: number) => h.r[j * NPHI + i];
  return (g(j0, i0) * (1 - ti) + g(j0, i1) * ti) * (1 - tj) + (g(j0 + 1, i0) * (1 - ti) + g(j0 + 1, i1) * ti) * tj;
}
export function hullGrid(h: HullData, arr: Float32Array, d: V3): number {
  const th = Math.acos(clamp(d[1], -1, 1));
  let ph = Math.atan2(d[0], d[2]);
  if (ph < 0) ph += Math.PI * 2;
  const j = Math.round(clamp((th / TH_MAX) * NTH, 0, NTH)), i = Math.round((ph / (Math.PI * 2)) * NPHI) % NPHI;
  return arr[j * NPHI + i];
}

/**
 * Silhouetten-Hülle (Visual Hull) als Radialfunktion um c:
 * je Richtung der größte Radius, dessen Punkt in (fast) allen Ansichten in der Personenmaske liegt.
 */
export function carveHull(cams: Cam[], c: V3, prior: (d: V3) => number): { r: Float32Array; seen: Float32Array } {
  const use = cams.filter((k) => k.key.role !== 'hairline');
  const r = new Float32Array((NTH + 1) * NPHI);
  const seen = new Float32Array((NTH + 1) * NPHI);
  const tol = use.length >= 40 ? 3 : use.length >= 16 ? 2 : use.length >= 6 ? 1 : 0;
  for (let j = 0; j <= NTH; j++)
    for (let i = 0; i < NPHI; i++) {
      const d = dirOf(i, j);
      // Wie viele Ansichten sehen diese Richtung nahe der Silhouette?
      let sil = 0;
      for (const k of use) if (Math.abs(dot(d, k.camDir)) < 0.5) sil++;
      seen[j * NPHI + i] = clamp(sil / 3);
      const inside = (rad: number) => {
        const p: V3 = [c[0] + d[0] * rad, c[1] + d[1] * rad, c[2] + d[2] * rad];
        let out = 0;
        for (const k of use) {
          const [x, y] = camProject(k, p);
          const cl = clsAt(k.key.seg, x, y);
          // außerhalb des Ausschnitts = Hintergrund (der Ausschnitt enthält den ganzen Kopf)
          if (!(cl === 1 || cl === 2 || cl === 3 || cl === 5)) {
            out++;
            if (out > tol) return false;
          }
        }
        return true;
      };
      let lo = 2, hi = 24;
      if (!inside(lo)) {
        r[j * NPHI + i] = prior(d);
        seen[j * NPHI + i] = 0;
        continue;
      }
      for (let it = 0; it < 14; it++) {
        const m = (lo + hi) / 2;
        if (inside(m)) lo = m;
        else hi = m;
      }
      r[j * NPHI + i] = lo;
    }
  return { r, seen };
}

/**
 * Kameras ohne Gesicht (Hinterkopf) an der Silhouette nachjustieren:
 * Verschiebung so, dass die projizierte Hülle zeilenweise mittig in der Personenmaske liegt,
 * Maßstab so, dass die Breiten passen (nur obere Kopfhälfte, Hals/Schultern zählen nicht).
 */
export function refineCams(cams: Cam[], c: V3, r: Float32Array): number {
  const h = { c, r } as HullData;
  let moved = 0;
  const ROW = 8;
  for (const k of cams) {
    if (k.face || k.key.role === 'hairline') continue;
    for (let it = 0; it < 2; it++) {
      const nR = Math.ceil(KF / ROW);
      const hl = new Float32Array(nR).fill(Infinity), hr = new Float32Array(nR).fill(-Infinity);
      let top = Infinity;
      for (let j = 0; j <= NTH; j++)
        for (let i = 0; i < NPHI; i++) {
          const d = dirOf(i, j);
          if (d[1] < 0.05) continue; // nur oberhalb der Kopfmitte
          const rr = hullR(h, d);
          const [x, y] = camProject(k, [c[0] + d[0] * rr, c[1] + d[1] * rr, c[2] + d[2] * rr]);
          const row = Math.floor(y / ROW);
          if (row < 0 || row >= nR) continue;
          hl[row] = Math.min(hl[row], x);
          hr[row] = Math.max(hr[row], x);
          top = Math.min(top, y);
        }
      const dxs: number[] = [], ws: number[] = [];
      let mTop = Infinity;
      for (let row = 0; row < nR; row++) {
        if (!isFinite(hl[row]) || hr[row] - hl[row] < 20) continue;
        const y = row * ROW + ROW / 2;
        // Maskenkanten in dieser Zeile, ausgehend von der Hüllenmitte
        const mid = (hl[row] + hr[row]) / 2;
        const head = (x: number) => {
          const cl = clsAt(k.key.seg, x, y);
          return cl === 1 || cl === 2 || cl === 3 || cl === 5;
        };
        if (!head(mid)) continue;
        let L = mid, R = mid;
        while (L > 0 && head(L - 2)) L -= 2;
        while (R < KF - 1 && head(R + 2)) R += 2;
        if (L <= 1 || R >= KF - 2) continue;
        dxs.push((L + R) / 2 - mid);
        ws.push((R - L) / Math.max(1, hr[row] - hl[row]));
      }
      for (let x = 0; x < KF; x += 4)
        for (let y = 0; y < KF; y += 2) {
          const cl = clsAt(k.key.seg, x, y);
          if (cl === 1 || cl === 3 || cl === 5) {
            mTop = Math.min(mTop, y);
            break;
          }
        }
      if (dxs.length < 4) break;
      dxs.sort((a, b) => a - b);
      ws.sort((a, b) => a - b);
      const dx = clamp(dxs[dxs.length >> 1], -1.5 * k.s, 1.5 * k.s);
      const sw = clamp(ws[ws.length >> 1], 0.95, 1.05);
      const dy = isFinite(mTop) && isFinite(top) ? clamp(mTop - top, -3 * k.s, 3 * k.s) : 0;
      // Maßstab um den projizierten Hüllenmittelpunkt ändern
      const [px, py] = camProject(k, c);
      k.ox = px + (k.ox - px) * sw + dx;
      k.oy = py + (k.oy - py) * sw + dy * 0.7;
      k.s *= sw;
      moved += Math.abs(dx) / k.s;
    }
  }
  return moved;
}

/** Medianfilter 3×3 und leichte Glättung auf dem Radialgitter */
export function smoothGrid(a: Float32Array, passes = 1): Float32Array {
  let cur = a;
  const at = (arr: Float32Array, j: number, i: number) => arr[clamp(j, 0, NTH) * NPHI + ((i % NPHI) + NPHI) % NPHI];
  const med = new Float32Array(cur.length);
  for (let j = 0; j <= NTH; j++)
    for (let i = 0; i < NPHI; i++) {
      const v: number[] = [];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) v.push(at(cur, j + dj, i + di));
      v.sort((x, y) => x - y);
      med[j * NPHI + i] = v[4];
    }
  cur = med;
  for (let p = 0; p < passes; p++) {
    const o = new Float32Array(cur.length);
    for (let j = 0; j <= NTH; j++)
      for (let i = 0; i < NPHI; i++)
        o[j * NPHI + i] = (4 * at(cur, j, i) + at(cur, j - 1, i) + at(cur, j + 1, i) + at(cur, j, i - 1) + at(cur, j, i + 1)) / 8;
    cur = o;
  }
  return cur;
}

/* ------------------------------------------------------------------ Textur + Haarkarte */

interface Img {
  d: Uint8ClampedArray;
}
function imgOf(c: HTMLCanvasElement): Img {
  return { d: c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, KF, KF).data };
}
function bil(img: Img, x: number, y: number): V3 | null {
  if (x < 1 || y < 1 || x >= KF - 2 || y >= KF - 2) return null;
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const o: V3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const a = img.d[(iy * KF + ix) * 4 + k], b = img.d[(iy * KF + ix + 1) * 4 + k];
    const c = img.d[((iy + 1) * KF + ix) * 4 + k], e = img.d[((iy + 1) * KF + ix + 1) * 4 + k];
    o[k] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
  }
  return o;
}

export const TEX_W = 768, TEX_H = 384;

/** Oberflächenpunkt und Normale der Hülle in Richtung (θ, φ) */
function surf(r: Float32Array, c: V3, th: number, ph: number): { p: V3; n: V3 } {
  const h = { c, r } as HullData;
  const dir = (t: number, f: number): V3 => [Math.sin(t) * Math.sin(f), Math.cos(t), Math.sin(t) * Math.cos(f)];
  const P = (t: number, f: number): V3 => {
    const d = dir(t, f);
    const rr = hullR(h, d);
    return [c[0] + d[0] * rr, c[1] + d[1] * rr, c[2] + d[2] * rr];
  };
  const e = 0.03;
  const p = P(th, ph);
  const a = P(th + e, ph), b = P(Math.max(1e-3, th - e), ph), u = P(th, ph + e), v = P(th, ph - e);
  const t1: V3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], t2: V3 = [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  let n: V3 = [t1[1] * t2[2] - t1[2] * t2[1], t1[2] * t2[0] - t1[0] * t2[2], t1[0] * t2[1] - t1[1] * t2[0]];
  n = norm(n);
  const out = dir(th, ph);
  if (dot(n, out) < 0) n = [-n[0], -n[1], -n[2]];
  if (th < 0.06) n = out;
  return { p, n };
}

/** Fototextur und Haar-Wahrscheinlichkeit auf die Hülle projizieren */
export function bakeHull(cams: Cam[], c: V3, r: Float32Array): { tex: HTMLCanvasElement; hairP: Float32Array } {
  const use = cams.filter((k) => k.key.role !== 'hairline');
  const imgs = new Map<Cam, Img>();
  for (const k of use) imgs.set(k, imgOf(k.key.canvas));
  const maxSharp = Math.max(1, ...use.map((k) => k.key.sharp));
  const tex = document.createElement('canvas');
  tex.width = TEX_W;
  tex.height = TEX_H;
  const g = tex.getContext('2d')!;
  const id = g.createImageData(TEX_W, TEX_H);
  const hairP = new Float32Array((NTH + 1) * NPHI);
  const hairAcc = new Float32Array((NTH + 1) * NPHI), wAcc = new Float32Array((NTH + 1) * NPHI);
  const cand: { k: Cam; w: number; x: number; y: number }[] = [];
  for (let ty = 0; ty < TEX_H; ty++) {
    const th = ((ty + 0.5) / TEX_H) * TH_MAX;
    for (let tx = 0; tx < TEX_W; tx++) {
      const ph = ((tx + 0.5) / TEX_W) * Math.PI * 2;
      const { p, n } = surf(r, c, th, ph);
      cand.length = 0;
      for (const k of use) {
        const f = dot(n, k.camDir);
        if (f < 0.2) continue;
        const [x, y] = camProject(k, p);
        if (x < 2 || y < 2 || x > KF - 3 || y > KF - 3) continue;
        const cl = clsAt(k.key.seg, x, y);
        if (cl === 0 || cl === 4 || cl === 255) continue;
        const w = Math.pow(f, 4) * (0.5 + 0.5 * (k.key.sharp / maxSharp)) * (k.face ? 1.3 : 1);
        cand.push({ k, w, x, y });
        // Haarkarte im Gitter
        const gj = Math.round((th / TH_MAX) * NTH), gi = Math.round((ph / (Math.PI * 2)) * NPHI) % NPHI;
        const gk = gj * NPHI + gi;
        wAcc[gk] += w;
        if (cl === 1) hairAcc[gk] += w;
      }
      cand.sort((a, b) => b.w - a.w);
      let R = 0, G = 0, B = 0, W = 0;
      for (let q = 0; q < Math.min(3, cand.length); q++) {
        const col = bil(imgs.get(cand[q].k)!, cand[q].x, cand[q].y);
        if (!col) continue;
        const w = cand[q].w * (q === 0 ? 1.6 : 1);
        R += col[0] * w;
        G += col[1] * w;
        B += col[2] * w;
        W += w;
      }
      const o = (ty * TEX_W + tx) * 4;
      if (W > 0) {
        id.data[o] = R / W;
        id.data[o + 1] = G / W;
        id.data[o + 2] = B / W;
        id.data[o + 3] = 255;
      } else id.data[o + 3] = 0;
    }
  }
  // Lücken (nie gesehen) aus Nachbarn auffüllen
  fillHoles(id);
  g.putImageData(id, 0, 0);
  for (let k = 0; k < hairP.length; k++) hairP[k] = wAcc[k] > 0 ? hairAcc[k] / wAcc[k] : NaN;
  // NaN aus Nachbarn auffüllen
  for (let pass = 0; pass < 40; pass++) {
    let any = false;
    for (let j = 0; j <= NTH; j++)
      for (let i = 0; i < NPHI; i++) {
        const k = j * NPHI + i;
        if (!isNaN(hairP[k])) continue;
        let s = 0, n = 0;
        for (const [dj, di] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
          const jj = j + dj;
          if (jj < 0 || jj > NTH) continue;
          const v = hairP[jj * NPHI + (((i + di) % NPHI) + NPHI) % NPHI];
          if (!isNaN(v)) {
            s += v;
            n++;
          }
        }
        if (n) hairP[k] = s / n;
        else any = true;
      }
    if (!any) break;
  }
  for (let k = 0; k < hairP.length; k++) if (isNaN(hairP[k])) hairP[k] = 0.5;
  return { tex, hairP };
}

function fillHoles(id: ImageData) {
  const W = id.width, H = id.height, d = id.data;
  for (let pass = 0; pass < 60; pass++) {
    let any = false;
    const src = new Uint8ClampedArray(d);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (src[o + 3]) continue;
        let R = 0, G = 0, B = 0, n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = (x + dx + W) % W, yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          const q = (yy * W + xx) * 4;
          if (!src[q + 3]) continue;
          R += src[q];
          G += src[q + 1];
          B += src[q + 2];
          n++;
        }
        if (n) {
          d[o] = R / n;
          d[o + 1] = G / n;
          d[o + 2] = B / n;
          d[o + 3] = 255;
        } else any = true;
      }
    if (!any) break;
  }
  for (let i = 3; i < d.length; i += 4) if (!d[i]) {
    d[i - 3] = 120;
    d[i - 2] = 100;
    d[i - 1] = 90;
    d[i] = 255;
  }
}

/* ------------------------------------------------------------------ Schädel unter den Haaren */

const radii = (sk: Skull, d: V3) => [sk.rx, d[1] > 0 ? sk.ryU : sk.ryD, d[2] > 0 ? sk.rzF : sk.rzB];
function skullRadius(sk: Skull, c: V3, d: V3) {
  // Radius des Ellipsoids entlang d vom Punkt c aus (c nahe am Ellipsoid-Zentrum)
  const o: V3 = [c[0] - sk.c[0], c[1] - sk.c[1], c[2] - sk.c[2]];
  const [rx, ry, rz] = radii(sk, d);
  const A = (d[0] / rx) ** 2 + (d[1] / ry) ** 2 + (d[2] / rz) ** 2;
  const B = 2 * ((o[0] * d[0]) / rx ** 2 + (o[1] * d[1]) / ry ** 2 + (o[2] * d[2]) / rz ** 2);
  const C = (o[0] / rx) ** 2 + (o[1] / ry) ** 2 + (o[2] / rz) ** 2 - 1;
  return (-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A);
}

/**
 * Schädel (Kopfhaut-Oberfläche) an die Hülle anpassen:
 * Wo Haut zu sehen ist, liegt er auf der Hülle. Wo Haar ist, liegt er darunter – so weit außen wie möglich,
 * bis er die Hülle an den dünnsten Stellen (Fade, Scheitel, kurz geschnittene Bereiche) fast berührt.
 * Ein schwaches Vorwissen aus der Gesichtsform hält ihn bei sehr vollem Haar plausibel.
 */
export function fitSkullToHull(sk0: Skull, h: HullData, hm: HeadModel): Skull {
  const faceZ = (x: number, y: number) => hm.face.at(x, y);
  const browY = hm.browY;
  const earTop = hm.ears[0].c[1] + hm.ears[0].h / 2;
  const samples: { d: V3; r: number; hair: number; w: number }[] = [];
  for (let j = 1; j <= Math.round(NTH * 0.75); j++)
    for (let i = 0; i < NPHI; i += 2) {
      const d = dirOf(i, j);
      const k = j * NPHI + i;
      if (h.seen[k] < 0.5) continue;
      const p: V3 = [h.c[0] + d[0] * h.r[k], h.c[1] + d[1] * h.r[k], h.c[2] + d[2] * h.r[k]];
      // Gesicht und Ohren-/Halsbereich ausnehmen (dort ist die Hülle nicht der Schädel)
      const fz = faceZ(p[0], p[1]);
      if (fz === fz && p[2] > fz - 2.5) continue;
      if (p[1] < browY - 1.5 && d[2] > -0.55) continue; // seitlich unterhalb der Brauen: Ohren
      if (p[1] < earTop - 1) continue; // Nacken/Hals gehören nicht zum Schädel
      samples.push({ d, r: h.r[k], hair: h.hairP[k], w: h.seen[k] });
    }
  if (samples.length < 30) return sk0;
  // x = [rx, ryU, rzB, cy, cz]
  const make = (x: number[]): Skull => ({ ...sk0, rx: x[0], ryU: x[1], rzB: x[2], c: [sk0.c[0], x[3], x[4]] });
  const prior = [sk0.rx, sk0.ryU, sk0.rzB, sk0.c[1], sk0.c[2]];
  const nHair = Math.max(1, samples.filter((s) => s.hair >= 0.45).length);
  const E = (x: number[]) => {
    const sk = make(x);
    let e = 0, push = 0;
    for (const s of samples) {
      const rs = skullRadius(sk, h.c, s.d);
      const gap = s.r - rs; // ≥ 0: Schädel innen
      // sichtbare Kopfhaut oben/hinten (Glatze, Rasur) zieht den Schädel an die Hülle;
      // Stirn/Schläfen nicht, denn die Stirn ist schmaler als der Schädel an seiner breitesten Stelle
      if (s.hair < 0.45) {
        if (s.d[2] < 0.2) e += s.w * (gap - 0.1) ** 2 * 3;
      } else push += Math.min(gap, 3);
      if (gap < 0.2) e += s.w * (s.d[2] > 0.2 ? 8 : 30) * (0.2 - gap) ** 2;
    }
    e /= samples.length;
    e += 0.1 * (push / nHair);
    const dp = x.map((v, i) => v - prior[i]);
    e += 0.002 * (dp[0] ** 2 + dp[1] ** 2 + dp[2] ** 2) + 0.01 * (dp[3] ** 2 + dp[4] ** 2);
    return e;
  };
  let x = prior.slice();
  let step = [0.6, 0.6, 0.6, 0.4, 0.4];
  let best = E(x);
  for (let it = 0; it < 500; it++) {
    let imp = false;
    for (let k = 0; k < x.length; k++)
      for (const sg of [1, -1]) {
        const y = x.slice();
        y[k] += sg * step[k];
        const e = E(y);
        if (e < best) {
          best = e;
          x = y;
          imp = true;
        }
      }
    if (!imp) step = step.map((s) => s * 0.5);
    if (step[0] < 0.01) break;
  }
  x[0] = clamp(x[0], 6.0, 10.5);
  x[1] = clamp(x[1], 8.5, 15.5);
  x[2] = clamp(x[2], 7.5, 14);
  return make(x);
}

export function skullR(sk: Skull, c: V3, d: V3) {
  return skullRadius(sk, c, d);
}

/** Views (für den Gesichts-Shader) aus den Keyframes */
export function viewsFrom(cams: Cam[], pts: Float32Array): View[] {
  const face = cams.filter((c) => c.face && c.key.pix && c.key.role !== 'hairline');
  const out: View[] = [];
  const pick = (label: string, yaw: number, pitch: number, tol: number) => {
    let best: Cam | null = null, bs = -1;
    for (const c of face) {
      const T = procrustes(c.key.pix!, pts, NV, ALIGN_W);
      const cd = norm([T.R[2], T.R[5], T.R[8]]);
      const y = (Math.atan2(cd[0], cd[2]) * 180) / Math.PI, p = (Math.asin(clamp(cd[1], -1, 1)) * 180) / Math.PI;
      const dd = Math.hypot(y - yaw, (p - pitch) * 1.2);
      if (dd > tol) continue;
      const sc = (1 - dd / tol) * 0.6 + 0.4 * Math.min(1, c.key.sharp / 400);
      if (sc > bs && !out.some((v) => v.canvas === c.key.canvas)) {
        bs = sc;
        best = c;
      }
    }
    if (!best) return;
    const T = procrustes(best.key.pix!, pts, NV, ALIGN_W);
    const camDir = norm([T.R[2], T.R[5], T.R[8]]);
    out.push({
      canvas: best.key.canvas,
      pix: best.key.pix!,
      T,
      camDir,
      yaw: (Math.atan2(camDir[0], camDir[2]) * 180) / Math.PI,
      pitch: (Math.asin(clamp(camDir[1], -1, 1)) * 180) / Math.PI,
      label,
    });
  };
  pick('Front', 0, 0, 14);
  pick('Links', 35, 0, 25);
  pick('Rechts', -35, 0, 25);
  pick('Oben', 0, 25, 20);
  return out;
}

