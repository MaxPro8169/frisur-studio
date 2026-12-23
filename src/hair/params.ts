export type Fade = 'none' | 'taper' | 'low' | 'mid' | 'high';
export type Part = 'none' | 'center' | 'left' | 'right';

/** Beschreibung einer Frisur. Längen in cm. */
export interface HairParams {
  front: number;
  top: number;
  crown: number;
  side: number;
  back: number;
  fade: Fade;
  /** 0 = Haare bleiben sichtbar kurz, 1 = bis auf die Haut */
  skin: number;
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
