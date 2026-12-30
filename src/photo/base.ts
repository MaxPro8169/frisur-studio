import { smooth, toLin, toSrgb } from '../core/math';

/** Alle Ansichten haben dasselbe Format, der Kopf sitzt immer an derselben Stelle */
export const FW = 880;
export const FH = 1100;
/** Halbe Auflösung für Masken und Füllungen */
export const HW = FW / 2;
export const HH = FH / 2;
export const PXCM = 21.5;

export const SEG = 256;
/** Wahrscheinlichkeiten 0..255 im quadratischen Bildausschnitt (x,y,s in Fotopixeln) */
export interface Masks {
  x: number;
  y: number;
  s: number;
  hair: Uint8Array;
  skin: Uint8Array;
  /** Kleidung und Sonstiges */
  body: Uint8Array;
}
const cell = (v: number) => (v < 0 ? 0 : v > SEG - 1 ? SEG - 1 : v | 0);
export function sampleMask(m: Masks, a: Uint8Array, px: number, py: number): number {
  return a[cell(((py - m.y) / m.s) * SEG) * SEG + cell(((px - m.x) / m.s) * SEG)] / 255;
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

export const LIN = Float32Array.from({ length: 256 }, (_, i) => toLin(i / 255));
/** linear → 0..255; Tabelle über die Wurzel, damit dunkle Töne fein genug sind */
const SR = Float32Array.from({ length: 4097 }, (_, i) => toSrgb((i / 4096) ** 2) * 255);
export const enc = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : SR[(Math.sqrt(v) * 4096 + 0.5) | 0]);

/** Hautbereiche ohne Augen, Brauen, Mund, Bart */
export const cleanSkin = (y: number, z: number) => (y > 0.8 || (y > -7.5 && z < 6.2) || z < -1) && y > -16;

/**
 * Studio-Hintergrund: weicher Verlauf, am seitlichen Rand genau die Farbe der Bühne (CSS --studio).
 * Überall gleicher Farbton, nur die Helligkeit ändert sich: sonst macht die Bildkompression Streifen daraus.
 */
export const STUDIO_RIM = [199, 207, 212], STUDIO_GLOW = 29;
let st: Float32Array | null = null;
/** linear, halbe Auflösung, drei Kanäle hintereinander */
export function studio(): Float32Array {
  if (st) return st;
  const n = HW * HH, o = new Float32Array(n * 3);
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    const t = 1 - smooth(0.12, 1, Math.hypot((x / HW - 0.5) * 2, (y / HH - 0.42) * 1.7));
    for (let k = 0; k < 3; k++) o[k * n + y * HW + x] = toLin((STUDIO_RIM[k] + STUDIO_GLOW * t) / 255);
  }
  return (st = o);
}
