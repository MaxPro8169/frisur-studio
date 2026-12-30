import { Cam, project } from '../core/camera';
import { Head } from '../core/head';
import { clamp, median, solve } from '../core/math';
import { makeCanvas, Pic } from '../core/pic';
import { raster } from '../core/raster';
import type { Shot } from '../scan/reconstruct';
import { cleanSkin, FH, FW, HH, HW, Light, LIN, PXCM, sampleMask, shadeOf } from './base';
import type { Done } from './develop';

export { FH, FW, HH, HW, shadeOf };
export type { Light };

export interface Frame {
  /** Foto vor dem Studio-Hintergrund */
  photo: Pic;
  cam: Cam;
  /** Foto ohne die alten Haare */
  plate: Pic;
  /** unverändertes Foto und sein gültiger Bereich: daraus lässt sich alles neu berechnen */
  raw?: Pic;
  box?: number[];
  /** Haar-, Haut-, Kleidungsanteil 0..255 in halber Auflösung */
  hair: Uint8Array;
  skin: Uint8Array;
  body: Uint8Array;
  yaw: number;
  role: Shot['role'];
  /** Pixel je cm im Originalfoto: sagt, wie fein Details aufgelöst sind */
  detail: number;
}

/** Lage des festen Formats im Ausgangsfoto */
export function place(s: Shot) {
  const c = s.cam!, o = project(c, [0, -2.2, 0]), k = PXCM / (c.f / o[2]), ox = FW / 2 - o[0] * k, oy = FH * 0.47 - o[1] * k;
  return { k, ox, oy, box: [Math.max(0, ox), Math.max(0, oy), Math.min(FW, ox + s.w * k), Math.min(FH, oy + s.h * k)], cam: { f: c.f * k, cx: c.cx * k + ox, cy: c.cy * k + oy, R: c.R, t: c.t } as Cam };
}

/** Kopf ausschneiden und auf festes Format bringen */
export function crop(s: Shot): HTMLCanvasElement {
  const { k, ox, oy } = place(s), photo = makeCanvas(FW, FH), g = photo.getContext('2d', { willReadFrequently: true })!, w = s.w * k, h = s.h * k;
  g.imageSmoothingQuality = 'high';
  // Rand außerhalb des Fotos: Bildkante fortsetzen
  if (ox > 0) g.drawImage(s.canvas, 0, 0, 2, s.h, 0, oy, ox + 1, h);
  if (ox + w < FW) g.drawImage(s.canvas, s.w - 2, 0, 2, s.h, ox + w - 1, oy, FW - ox - w + 1, h);
  g.drawImage(s.canvas, ox, oy, w, h);
  if (oy > 0) g.drawImage(photo, 0, Math.ceil(oy) + 1, FW, 2, 0, 0, FW, oy + 1);
  if (oy + h < FH) g.drawImage(photo, 0, Math.floor(oy + h) - 3, FW, 2, 0, oy + h - 1, FW, FH - oy - h + 1);
  return photo;
}

/** Ältere Scans kennen den gültigen Bereich nicht: fortgesetzte Bildkanten sind Zeile für Zeile gleich */
export function findBox(d: Uint8ClampedArray): number[] {
  const diff = (a: number, b: number, step: number, n: number) => { let s = 0; for (let i = 0; i < n; i += 4) s += Math.abs(d[(a + i * step) * 4 + 1] - d[(b + i * step) * 4 + 1]); return s / (n / 4); };
  const row = (y: number, q: number) => diff(y * FW, q * FW, 1, FW), col = (x: number, q: number) => diff(x, q, FW, FH);
  let x0 = 0, x1 = FW, y0 = 0, y1 = FH;
  while (y1 > FH / 2 && row(y1 - 1, y1 - 9) < 1.1) y1 -= 4;
  while (y0 < FH / 4 && row(y0, y0 + 8) < 1.1) y0 += 4;
  while (x1 > FW * 0.6 && col(x1 - 1, x1 - 9) < 1.1) x1 -= 4;
  while (x0 < FW * 0.4 && col(x0, x0 + 8) < 1.1) x0 += 4;
  return [x0 && x0 + 6, y0 && y0 + 6, x1 < FW ? x1 - 6 : FW, y1 < FH ? y1 - 6 : FH];
}

/** Hautproben einer Ansicht: Normale (Kamera) + lineare Farbe an sauberen Hautstellen, in Achtelauflösung */
export interface Probe { rows: number[][] }
const PW = FW / 8, PH = Math.floor(FH / 8);
export function probe(s: Shot, head: Head): Probe {
  const { k, ox, oy, cam } = place(s), b = raster(head, cam, PW, PH, 1 / 8), c = makeCanvas(PW, PH), g = c.getContext('2d', { willReadFrequently: true })!, m = s.mask!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(s.canvas, ox / 8, oy / 8, (s.w * k) / 8, (s.h * k) / 8);
  const d = g.getImageData(0, 0, PW, PH).data, rows: number[][] = [];
  c.width = c.height = 0;
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    const q = y * PW + x;
    if (!b.Z[q] || d[q * 4 + 3] < 250 || -b.N[q * 3 + 2] < 0.25 || !cleanSkin(b.P[q * 3 + 1], b.P[q * 3 + 2])) continue;
    const u = (x * 8 + 4 - ox) / k, v = (y * 8 + 4 - oy) / k, st = 5 / k;
    if (sampleMask(m, m.skin, u, v) < 0.9 || sampleMask(m, m.hair, u, v) > 0.03 || sampleMask(m, m.hair, u, v - 2 * st) > 0.3 || sampleMask(m, m.hair, u - st, v) > 0.2 || sampleMask(m, m.hair, u + st, v) > 0.2) continue;
    rows.push([b.N[q * 3], b.N[q * 3 + 1], b.N[q * 3 + 2], LIN[d[q * 4]], LIN[d[q * 4 + 1]], LIN[d[q * 4 + 2]]]);
  }
  return { rows };
}
const lum = (r: number[], i = 3) => 0.25 * r[i] + 0.65 * r[i + 1] + 0.1 * r[i + 2];

export function fitLight(list: Probe[]): Light {
  const rows = list.flatMap((p) => p.rows), n = rows.length, H = new Array(16).fill(0), g = [0, 0, 0, 0];
  if (n < 80) return { sh: [0.8, 0, -0.18, -0.28], dir: [0.2, -0.75, -0.63], key: 0.45, skin: [0.42, 0.25, 0.17] };
  const sum = [0, 0, 0];
  for (const r of rows) for (let a = 0; a < 3; a++) sum[a] += r[3 + a];
  const mean = rows.reduce((s, r) => s + lum(r), 0) / n;
  let x = [mean, 0, 0, 0];
  for (let it = 0; it < 4; it++) {
    H.fill(0); g.fill(0);
    for (const r of rows) {
      const v = [1, r[0], r[1], r[2]], l = lum(r), e = l - (x[0] + x[1] * r[0] + x[2] * r[1] + x[3] * r[2]), w = it ? 1 / (1 + (e / (0.15 * mean)) ** 2) : 1;
      for (let a = 0; a < 4; a++) { g[a] += w * v[a] * l; for (let c = 0; c < 4; c++) H[a * 4 + c] += w * v[a] * v[c]; }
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

/** Hautton ohne Schattierung (Median je Kanal); null, wenn zu wenig Haut zu sehen ist */
export function skinTone(p: Probe, light: Light): number[] | null {
  if (p.rows.length < 60) return null;
  return [3, 4, 5].map((k) => median(p.rows.map((r) => r[k] / shadeOf(light, r[0], r[1], r[2]))));
}
/** Die Kamera regelt beim Drehen Helligkeit und Farbe nach: auf einen gemeinsamen Hautton ausgleichen */
export function gainFor(tone: number[], goal: number[], n: number): number[] {
  const w = n / (n + 90), y = (c: number[]) => 0.25 * c[0] + 0.65 * c[1] + 0.1 * c[2], g = clamp(y(goal) / y(tone), 0.7, 1.45) ** w;
  return tone.map((v, k) => g * clamp((goal[k] / y(goal)) / (v / y(tone)), 0.9, 1.1) ** (w * 0.8));
}

/** Ergebnis aus dem Hintergrund-Kern als komprimierte Bilder ablegen */
export async function pack(r: Done, c: HTMLCanvasElement): Promise<Pick<Frame, 'photo' | 'plate' | 'hair' | 'skin' | 'body'>> {
  const g = c.getContext('2d', { willReadFrequently: true })!, put = (d: Uint8ClampedArray) => { g.putImageData(new ImageData(d as Uint8ClampedArray<ArrayBuffer>, FW, FH), 0, 0); return Pic.from(c, 0.92); };
  const photo = await put(r.photo), plate = r.plate ? await put(r.plate) : photo;
  return { photo, plate, hair: r.hair, skin: r.skin, body: r.body };
}
