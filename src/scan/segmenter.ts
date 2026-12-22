import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

/**
 * MediaPipe Selfie-Multiclass-Segmentierung (256×256).
 * Klassen: 0 Hintergrund, 1 Haar, 2 Körperhaut, 3 Gesichtshaut, 4 Kleidung, 5 Sonstiges (Brille, Schmuck …)
 */
export const CLS = { BG: 0, HAIR: 1, BODY: 2, FACE: 3, CLOTHES: 4, OTHER: 5 } as const;
export const SEG = 256;

let seg: ImageSegmenter | null = null;
let loading: Promise<ImageSegmenter> | null = null;
let mode: 'IMAGE' | 'VIDEO' = 'IMAGE';
const base = () => new URL('.', document.baseURI).href;

async function fetchModel(onProgress?: (f: number) => void): Promise<Uint8Array> {
  const res = await fetch(base() + 'models/selfie_multiclass.tflite');
  if (!res.ok) throw new Error('Segmentierungsmodell konnte nicht geladen werden (' + res.status + ')');
  const total = Number(res.headers.get('content-length')) || 16371837;
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress?.(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function getSegmenter(onProgress?: (f: number) => void): Promise<ImageSegmenter> {
  if (seg) return Promise.resolve(seg);
  if (loading) return loading;
  loading = (async () => {
    const fileset = await FilesetResolver.forVisionTasks(base() + 'wasm');
    const model = await fetchModel(onProgress);
    let lastErr: unknown;
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        seg = await ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: model, delegate },
          runningMode: 'IMAGE',
          outputCategoryMask: true,
          outputConfidenceMasks: false,
        });
        mode = 'IMAGE';
        return seg;
      } catch (e) {
        lastErr = e;
      }
    }
    loading = null;
    throw lastErr instanceof Error ? lastErr : new Error('Segmentierung konnte nicht starten');
  })();
  return loading;
}

const work = typeof document !== 'undefined' ? document.createElement('canvas') : null;

/** Ausschnitt (Quadrat) eines Bildes, in dem segmentiert wurde */
export interface Crop {
  x: number; // linke obere Ecke im Quellbild (px)
  y: number;
  size: number; // Kantenlänge im Quellbild (px)
}

export interface SegMask {
  crop: Crop;
  m: Uint8Array; // SEG×SEG Klassen
}

/** Segmentiert einen quadratischen Ausschnitt des Bildes (kann über den Rand ragen → schwarz). */
export async function segmentCrop(src: CanvasImageSource, crop: Crop, ts?: number): Promise<SegMask> {
  const s = await getSegmenter();
  const want = ts === undefined ? 'IMAGE' : 'VIDEO';
  if (want !== mode) {
    await s.setOptions({ runningMode: want });
    mode = want;
  }
  const c = work!;
  c.width = c.height = SEG;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, SEG, SEG);
  g.drawImage(src, crop.x, crop.y, crop.size, crop.size, 0, 0, SEG, SEG);
  let out: Uint8Array | null = null;
  const cb = (r: { categoryMask?: { getAsUint8Array(): Uint8Array } }) => {
    if (r.categoryMask) out = new Uint8Array(r.categoryMask.getAsUint8Array());
  };
  if (ts === undefined) s.segment(c, cb);
  else s.segmentForVideo(c, ts, cb);
  return { crop, m: out ?? new Uint8Array(SEG * SEG) };
}

/** Klasse am Quellbild-Pixel (x,y); 255 = außerhalb des Ausschnitts */
export function clsAt(sm: SegMask, x: number, y: number): number {
  const u = Math.floor(((x - sm.crop.x) / sm.crop.size) * SEG);
  const v = Math.floor(((y - sm.crop.y) / sm.crop.size) * SEG);
  if (u < 0 || v < 0 || u >= SEG || v >= SEG) return 255;
  return sm.m[v * SEG + u];
}

/** Person (ohne Kleidung): Haar, Haut, Sonstiges */
export const isHead = (c: number) => c === 1 || c === 2 || c === 3 || c === 5;

/** Kopfbereich im Maskenausschnitt finden (Quellbild-Pixel). null = keine Person. */
export function headBox(sm: SegMask) {
  const m = sm.m;
  let top = -1;
  const rowsW: number[] = [];
  for (let v = 0; v < SEG; v++) {
    let n = 0;
    for (let u = 0; u < SEG; u++) if (isHead(m[v * SEG + u])) n++;
    rowsW.push(n);
    if (top < 0 && n >= 3) top = v;
  }
  if (top < 0) return null;
  // Kopfbreite: Maximum der Zeilenbreiten im oberen Kopfbereich (bevor Schultern beginnen)
  let maxW = 0;
  let bottom = top;
  for (let v = top; v < SEG; v++) {
    const w = rowsW[v];
    if (v > top + 8 && w > maxW * 1.6 && maxW > 10) break; // Schultern
    if (w > maxW) maxW = w;
    bottom = v;
  }
  // Mittelpunkt (Schwerpunkt) der oberen 55 % des Kopfes
  const hh = Math.max(4, Math.round((bottom - top) * 0.55));
  let sx = 0, n = 0, hair = 0, face = 0;
  for (let v = top; v < Math.min(SEG, top + hh); v++)
    for (let u = 0; u < SEG; u++) {
      const c = m[v * SEG + u];
      if (!isHead(c)) continue;
      sx += u;
      n++;
      if (c === 1) hair++;
      if (c === 3) face++;
    }
  const k = sm.crop.size / SEG;
  return {
    top: sm.crop.y + top * k,
    bottom: sm.crop.y + bottom * k,
    cx: sm.crop.x + (n ? sx / n : SEG / 2) * k,
    width: maxW * k,
    hairFrac: n ? hair / n : 0,
    faceFrac: n ? face / n : 0,
  };
}
