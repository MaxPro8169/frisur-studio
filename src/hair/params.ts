/** Taper = nur Koteletten und Nacken, Fade = rundum, Drop = fällt hinter dem Ohr ab, Burst = Bogen ums Ohr */
export type Fade = 'none' | 'taper-low' | 'taper-mid' | 'taper-high' | 'low' | 'mid' | 'high' | 'drop' | 'burst';
export type Part = 'none' | 'center' | 'left' | 'right';

/** Beschreibung einer Frisur. Längen in cm. */
export interface HairParams {
  front: number;
  top: number;
  crown: number;
  side: number;
  back: number;
  fade: Fade;
  /** kürzeste Stelle: 0 = 3 mm bleiben stehen, 1 = bis auf die Haut */
  skin: number;
  /** Fade höher (+) oder tiefer (−) ansetzen, cm */
  fadeUp: number;
  /** Länge des Verlaufs, 1 = üblich */
  fadeLen: number;
  /** harter Übergang zwischen Seite und Oberkopf (0..1) */
  cut: number;
  part: Part;
  /** Richtung oben: +1 nach vorn, −1 nach hinten */
  flow: number;
  /** seitlicher Schwung oben: + zur linken, − zur rechten Kopfseite */
  sweep: number;
  /** Aufrichtung am Ansatz 0..1 (Tolle, Stand) */
  lift: number;
  /** zusätzliche Aufrichtung vorn */
  quiff: number;
  /** Fülle (Schichtdicke) oben/seitlich in cm */
  vol: number;
  volSide: number;
  /** Struktur: 0 glatt, 0.35 wellig, 0.7 lockig, 1 kraus */
  curl: number;
  /** Strähnenbreite cm und Bündelung 0..1 */
  lock: number;
  clump: number;
  /** Unordnung 0..1 */
  messy: number;
  /** Festigkeit 0..1 (Styling) */
  hold: number;
  /** Seitenhaar: − nach hinten gekämmt, + nach vorn ins Gesicht */
  sideFlow: number;
}

export interface Hairline {
  /** Höhenwinkel des Ansatzes (Grad) an festen Azimuten, linke (+) und rechte (−) Seite getrennt */
  l: number[];
  r: number[];
}
/** Azimute der Stützstellen: 0 = Stirnmitte, 90 = Ohr, 180 = Nacken */
export const LINE_AZ = [0, 12, 24, 34, 44, 52, 60, 67, 73, 79, 85, 95, 106, 114, 124, 140, 160, 180];
export const LINE_EL = [31, 31, 31.5, 32, 30, 21, 3, -10, -25, -26, -10, -8, -12, -33, -45, -46, -46, -46];
export const defaultLine = (): Hairline => ({ l: [...LINE_EL], r: [...LINE_EL] });

export function lineAt(h: Hairline, az: number): number {
  const a = Math.abs(az), v = az >= 0 ? h.l : h.r;
  for (let i = 1; i < LINE_AZ.length; i++) if (a <= LINE_AZ[i]) {
    const t = (a - LINE_AZ[i - 1]) / (LINE_AZ[i] - LINE_AZ[i - 1]), s = t * t * (3 - 2 * t);
    return v[i - 1] + (v[i] - v[i - 1]) * s;
  }
  return v[v.length - 1];
}

/** Verlaufslinien rund um den Kopf: Höhe (cm über Schädelmitte), bis zu der es ganz kurz bleibt, und ab der die volle Länge steht.
 *  Ohr: Oberkante bei −1, Mitte bei −3,5. Augenbraue: 0. Schläfenecke: 3 bis 4. Übergang zum Oberkopf: 5. */
const FADE_AZ = [58, 70, 80, 97, 110, 122, 140, 180];
const FADE_Y: Record<Exclude<Fade, 'none' | 'burst'>, [number[], number[]]> = {
  'taper-low': [[-2.9, -2.9, -2.5, -1.2, -3, -6.2, -6.6, -6.6], [0.7, 0.6, 0.4, 0, -1.7, -4.2, -3.8, -3.7]],
  'taper-mid': [[-1.7, -1.7, -1.4, -0.9, -2.6, -5.7, -5.9, -5.9], [2.6, 2.4, 1.7, 0.7, -0.8, -2.8, -2.1, -1.9]],
  'taper-high': [[0, -0.1, -0.2, -0.6, -2.2, -4.9, -4.8, -4.7], [4.8, 4.4, 3.3, 1.4, 0, -1.2, -0.3, 0]],
  low: [[-2.4, -2.5, -2.3, -1.2, -2.8, -5, -6.1, -6.4], [2.5, 2.4, 2.4, 2.6, 1.9, 0.4, -1, -1.5]],
  mid: [[-0.6, -0.8, -0.8, -0.4, -1.2, -2.6, -4.1, -4.6], [4.7, 4.5, 4.4, 4.5, 4, 3.2, 2, 1.6]],
  high: [[1.2, 1, 0.9, 1.1, 0.6, -0.2, -1.2, -1.6], [6.3, 6.1, 6, 6, 5.8, 5.4, 4.8, 4.5]],
  drop: [[-0.6, -0.8, -0.8, -0.7, -2.6, -5.2, -6.4, -6.7], [4.7, 4.5, 4.3, 3.8, 2, -0.4, -2.1, -2.6]],
};
/** 0 = kürzeste Stelle, 1 = volle Länge. `a` = Azimut ohne Vorzeichen, `y` = Höhe, `yl` = Höhe des Ansatzes dort */
export function fadeAt(h: HairParams, a: number, y: number, yl: number): number {
  const up = h.fadeUp ?? 0, len = h.fadeLen ?? 1, lin = (y0: number, y1: number, v: number) => Math.min(1, Math.max(0, (v - y0) / (y1 - y0)));
  if (h.fade === 'none') return 1;
  let t: number;
  if (h.fade === 'burst') {
    const r0 = 3.3 + up;
    t = lin(r0, r0 + 3.7 * len, Math.hypot(((a - 95) / 57.3) * 8.2, y + 3));
  } else {
    const [A, B] = FADE_Y[h.fade];
    let i = 1;
    while (i < FADE_AZ.length - 1 && a > FADE_AZ[i]) i++;
    let k = Math.min(1, Math.max(0, (a - FADE_AZ[i - 1]) / (FADE_AZ[i] - FADE_AZ[i - 1])));
    k = k * k * (3 - 2 * k);
    let y0 = A[i - 1] + (A[i] - A[i - 1]) * k + up;
    const band = (B[i - 1] + (B[i] - B[i - 1]) * k + up - y0) * len;
    // liegt der eigene Ansatz höher, beginnt der Verlauf dort
    if (yl > y0) y0 += (yl - y0) * 0.8;
    t = lin(y0, y0 + band, y);
  }
  // Langer Nacken (Mullet): hinten bleibt alles stehen
  const s = (x0: number, x1: number, v: number) => { const q = lin(x0, x1, v); return q * q * (3 - 2 * q); };
  const keep = s(3, 6, h.back) * s(104, 126, a), front = 1 - s(46, 57, a);
  return t + (1 - t) * Math.max(keep, front);
}
/** kürzeste Länge des Fades in cm */
export const fadeMin = (h: HairParams) => 0.3 * Math.pow(0.02 / 0.3, h.skin);
