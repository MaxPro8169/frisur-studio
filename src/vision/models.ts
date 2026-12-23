import { FaceLandmarker, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

const base = typeof location === 'undefined' ? '' : new URL(import.meta.env.BASE_URL, location.href).href;
let files: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;
const fileset = () => (files ??= FilesetResolver.forVisionTasks(base + 'wasm'));

/** Modell laden, erst mit Grafikkarte, sonst auf dem Prozessor */
async function make<T>(f: (d: 'GPU' | 'CPU') => Promise<T>): Promise<T> {
  if (new URLSearchParams(location.search).has('cpu')) return f('CPU');
  try {
    return await f('GPU');
  } catch {
    return f('CPU');
  }
}

let vid: Promise<FaceLandmarker> | null = null, img: Promise<FaceLandmarker> | null = null, seg: Promise<ImageSegmenter> | null = null;
const face = (mode: 'VIDEO' | 'IMAGE') =>
  make(async (delegate) =>
    FaceLandmarker.createFromOptions(await fileset(), {
      baseOptions: { modelAssetPath: base + 'models/face_landmarker.bin', delegate },
      runningMode: mode,
      numFaces: 1,
      minFaceDetectionConfidence: 0.4,
      minFacePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    }),
  );
export const faceVideo = () => (vid ??= face('VIDEO'));
export const faceImage = () => (img ??= face('IMAGE'));
/** Auf iPad und iPhone liefert die Grafikkarte hier teils leere Masken. Der Prozessor rechnet überall gleich. */
let segOn: 'CPU' | 'GPU' = 'CPU';
const segWith = async (delegate: 'CPU' | 'GPU') =>
  ImageSegmenter.createFromOptions(await fileset(), {
    baseOptions: { modelAssetPath: base + 'models/selfie_multiclass.tflite', delegate },
    runningMode: 'IMAGE',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
export const segmenter = () => (seg ??= segWith(segOn).catch(() => segWith(segOn === 'CPU' ? 'GPU' : 'CPU')));
/** anderer Rechenweg, falls die Masken unbrauchbar sind */
export async function swapSegmenter() {
  const old = seg;
  segOn = segOn === 'CPU' ? 'GPU' : 'CPU';
  seg = null;
  await old?.then((s) => s.close()).catch(() => undefined);
}

let lastTs = 0;
/** Landmarken für ein Videobild; Zeitstempel müssen über alle Scans hinweg steigen */
export async function detectVideo(src: TexImageSource): Promise<Float32Array | null> {
  const fl = await faceVideo();
  lastTs = Math.max(lastTs + 1, performance.now());
  return pack(fl.detectForVideo(src as HTMLVideoElement, lastTs).faceLandmarks[0]);
}
export async function detectImage(src: TexImageSource): Promise<Float32Array | null> {
  return pack((await faceImage()).detect(src as HTMLCanvasElement).faceLandmarks[0]);
}
function pack(l?: { x: number; y: number; z: number }[]) {
  if (!l || l.length < 478) return null;
  const o = new Float32Array(478 * 3);
  l.forEach((p, i) => o.set([p.x, p.y, p.z], i * 3));
  return o;
}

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
let sc: HTMLCanvasElement | null = null;
export async function segment(src: CanvasImageSource, x: number, y: number, s: number): Promise<Masks> {
  const m = await segmenter();
  sc ??= document.createElement('canvas');
  sc.width = sc.height = SEG;
  const g = sc.getContext('2d', { willReadFrequently: false })!;
  g.fillStyle = '#8a8a8a';
  g.fillRect(0, 0, sc.width, sc.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, x, y, s, s, 0, 0, sc.width, sc.height);
  const r = m.segment(sc), c = r.confidenceMasks!;
  const n = SEG * SEG, hair = new Uint8Array(n), skin = new Uint8Array(n), body = new Uint8Array(n);
  const [h, bs, fs, cl, ot] = [1, 2, 3, 4, 5].map((i) => c[i].getAsFloat32Array());
  for (let i = 0; i < n; i++) {
    hair[i] = h[i] * 255;
    skin[i] = (bs[i] + fs[i]) * 255;
    body[i] = (cl[i] + ot[i]) * 255;
  }
  c.forEach((q) => q.close());
  return { x, y, s, hair, skin, body };
}
export function sampleMask(m: Masks, a: Uint8Array, px: number, py: number): number {
  const u = clampI(((px - m.x) / m.s) * SEG), v = clampI(((py - m.y) / m.s) * SEG);
  return a[v * SEG + u] / 255;
}
const clampI = (v: number) => (v < 0 ? 0 : v > SEG - 1 ? SEG - 1 : v | 0);
