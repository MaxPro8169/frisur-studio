import { CANON_F, CANON_V } from '../data/canonical';
import { clamp, cross, getP, norm, procrustes, Similarity, sub, V3 } from '../math';
import type { HullData } from './hull';
import type { Skull } from '../head/head';
import type { HairlineMeasure } from './turntable';

export const NV = 468;

/** MediaPipe-Lippenpunkte: bewegen sich beim Sprechen, deshalb weniger Gewicht bei der Ausrichtung */
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 185, 40, 39, 37, 0, 267, 269, 270, 409, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 191, 80, 81, 82, 13, 312, 311, 310, 415];
const JAW = [152, 148, 176, 149, 150, 136, 172, 58, 132, 377, 400, 378, 379, 365, 397, 288, 361];

export const ALIGN_W = (() => {
  const w = new Float32Array(NV).fill(1);
  for (const i of LIPS) w[i] = 0.25;
  for (const i of JAW) w[i] = 0.6;
  return w;
})();

export interface Frame {
  canvas: HTMLCanvasElement;
  pix: Float32Array; // 478*3 im Pixelraum (y oben, z zur Kamera)
  sharp: number;
}

export interface View {
  canvas: HTMLCanvasElement;
  pix: Float32Array;
  T: Similarity; // Pixelraum -> Kopfraum (cm)
  camDir: V3; // Richtung vom Kopf zur Kamera im Kopfraum
  yaw: number; // Grad, + = linke Kopfseite sichtbar
  pitch: number; // Grad, + = Kamera schaut von oben
  label: string;
}

export interface Scan {
  pts: Float32Array; // 468*3 fusioniert im Kopfraum (cm)
  views: View[];
  frames: number;
  createdAt: number;
  /** 3D-Hülle aus dem Rundum-Scan (Kopf mit Haaren) */
  hull?: HullData;
  /** an die Hülle angepasster Schädel */
  skull?: Skull;
  info?: ScanInfo;
}

export interface ScanInfo {
  mode: string;
  scale: number; // echte cm je kanonischem cm
  closed: boolean;
  hairUp: HairlineMeasure | null;
  hairNat: HairlineMeasure | null;
  keyCount: number;
}

export function vertexNormals(pts: ArrayLike<number>): Float32Array {
  const n = new Float32Array(NV * 3);
  for (let t = 0; t < CANON_F.length; t += 3) {
    const a = CANON_F[t], b = CANON_F[t + 1], c = CANON_F[t + 2];
    const pa = getP(pts, a), pb = getP(pts, b), pc = getP(pts, c);
    const fn = cross(sub(pb, pa), sub(pc, pa));
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) n[i * 3 + k] += fn[k];
  }
  for (let i = 0; i < NV; i++) {
    const v = norm(getP(n, i));
    n.set(v, i * 3);
  }
  return n;
}

export function poseOf(pix: Float32Array) {
  const T = procrustes(pix, CANON_V, NV, ALIGN_W);
  const camDir = norm([T.R[2], T.R[5], T.R[8]]);
  const yaw = (Math.atan2(camDir[0], camDir[2]) * 180) / Math.PI;
  const pitch = (Math.asin(clamp(camDir[1], -1, 1)) * 180) / Math.PI;
  return { T, camDir, yaw, pitch };
}

/** Schärfe (Varianz des Laplace-Operators) im Gesichtsbereich */
export function sharpness(canvas: CanvasImageSource, pix: Float32Array): number {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < NV; i++) {
    x0 = Math.min(x0, pix[i * 3]);
    x1 = Math.max(x1, pix[i * 3]);
    y0 = Math.min(y0, -pix[i * 3 + 1]);
    y1 = Math.max(y1, -pix[i * 3 + 1]);
  }
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(canvas, x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0), 0, 0, S, S);
  const d = g.getImageData(0, 0, S, S).data;
  const L = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  let m = 0, m2 = 0, n = 0;
  for (let y = 1; y < S - 1; y++)
    for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      const lap = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - S] - L[i + S];
      m += lap;
      m2 += lap * lap;
      n++;
    }
  m /= n;
  return m2 / n - m * m;
}

/** Bild verkleinern (max. Kantenlänge) und als Canvas zurückgeben */
export function toCanvas(src: CanvasImageSource, w: number, h: number, max = 1280): HTMLCanvasElement {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

const CANON_N = vertexNormals(CANON_V);

/**
 * Fusion: Jede Aufnahme wird per Ähnlichkeitstransformation in den Kopfraum gelegt.
 * Jeder Punkt wird gewichtet nach Sichtbarkeit (Normale · Kamerarichtung) gemittelt –
 * die Tiefe einer Seite kommt so vor allem aus den Seitenaufnahmen, wo sie gut sichtbar ist.
 */
export function fuse(poses: { pix: Float32Array; T: Similarity; camDir: V3; q: number }[]): Float32Array {
  let normals = CANON_N;
  let pts = new Float32Array(CANON_V);
  for (let iter = 0; iter < 2; iter++) {
    const acc = new Float64Array(NV * 3);
    const wsum = new Float64Array(NV);
    for (const f of poses) {
      const T = iter === 0 ? f.T : procrustes(f.pix, pts, NV, ALIGN_W);
      for (let i = 0; i < NV; i++) {
        const nd = normals[i * 3] * f.camDir[0] + normals[i * 3 + 1] * f.camDir[1] + normals[i * 3 + 2] * f.camDir[2];
        const w = (Math.max(0, nd) ** 2 + 0.002) * f.q;
        const p: V3 = [f.pix[i * 3], f.pix[i * 3 + 1], f.pix[i * 3 + 2]];
        const R = T.R;
        const x = T.s * (R[0] * p[0] + R[1] * p[1] + R[2] * p[2]) + T.t[0];
        const y = T.s * (R[3] * p[0] + R[4] * p[1] + R[5] * p[2]) + T.t[1];
        const z = T.s * (R[6] * p[0] + R[7] * p[1] + R[8] * p[2]) + T.t[2];
        acc[i * 3] += w * x;
        acc[i * 3 + 1] += w * y;
        acc[i * 3 + 2] += w * z;
        wsum[i] += w;
      }
    }
    const next = new Float32Array(NV * 3);
    for (let i = 0; i < NV; i++) for (let k = 0; k < 3; k++) next[i * 3 + k] = acc[i * 3 + k] / wsum[i];
    // Auf Kopfraum zurücknormieren (Lage/Größe wie Referenz, Form bleibt erhalten)
    const T = procrustes(next, CANON_V, NV, ALIGN_W);
    for (let i = 0; i < NV; i++) {
      const p = getP(next, i);
      const R = T.R;
      next[i * 3] = T.s * (R[0] * p[0] + R[1] * p[1] + R[2] * p[2]) + T.t[0];
      next[i * 3 + 1] = T.s * (R[3] * p[0] + R[4] * p[1] + R[5] * p[2]) + T.t[1];
      next[i * 3 + 2] = T.s * (R[6] * p[0] + R[7] * p[1] + R[8] * p[2]) + T.t[2];
    }
    pts = next;
    normals = vertexNormals(pts);
  }
  return pts;
}

export const VIEW_BINS = [
  { label: 'Front', yaw: 0, pitch: 0, tol: 16 },
  { label: 'Links', yaw: 32, pitch: 0, tol: 22 },
  { label: 'Rechts', yaw: -32, pitch: 0, tol: 22 },
  { label: 'Oben', yaw: 0, pitch: 25, tol: 18 },
];

export function binScore(bin: (typeof VIEW_BINS)[number], yaw: number, pitch: number) {
  const d = Math.hypot(yaw - bin.yaw, (pitch - bin.pitch) * 1.2);
  return d > bin.tol ? -1 : 1 - d / bin.tol;
}

/** Aus vielen Bildern einen Scan bauen */
export function buildScan(frames: Frame[]): Scan {
  if (!frames.length) throw new Error('Kein Gesicht gefunden');
  const posed = frames.map((f) => ({ ...f, ...poseOf(f.pix) }));
  const maxSharp = Math.max(...posed.map((p) => p.sharp), 1);
  // Beste Aufnahme je Ansicht
  const views: View[] = [];
  for (const bin of VIEW_BINS) {
    let best: (typeof posed)[number] | null = null, bs = -1;
    for (const p of posed) {
      const s = binScore(bin, p.yaw, p.pitch);
      if (s < 0) continue;
      const score = s * 0.6 + (p.sharp / maxSharp) * 0.4;
      if (score > bs) {
        bs = score;
        best = p;
      }
    }
    if (best && !views.some((v) => v.canvas === best!.canvas))
      views.push({ canvas: best.canvas, pix: best.pix, T: best.T, camDir: best.camDir, yaw: best.yaw, pitch: best.pitch, label: bin.label });
  }
  if (!views.length) {
    // Keine ideale Ansicht: frontalste nehmen
    const p = posed.slice().sort((a, b) => Math.abs(a.yaw) + Math.abs(a.pitch) - Math.abs(b.yaw) - Math.abs(b.pitch))[0];
    views.push({ canvas: p.canvas, pix: p.pix, T: p.T, camDir: p.camDir, yaw: p.yaw, pitch: p.pitch, label: 'Front' });
  }
  const pts = fuse(posed.map((p) => ({ pix: p.pix, T: p.T, camDir: p.camDir, q: 0.4 + 0.6 * (p.sharp / maxSharp) })));
  return { pts, views, frames: frames.length, createdAt: Date.now() };
}
