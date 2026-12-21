import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

let landmarker: FaceLandmarker | null = null;
let loading: Promise<FaceLandmarker> | null = null;
let currentMode: 'IMAGE' | 'VIDEO' = 'IMAGE';

const base = () => new URL('.', document.baseURI).href;

async function fetchBytes(url: string, onProgress?: (f: number) => void): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Modell konnte nicht geladen werden (' + res.status + ')');
  const total = Number(res.headers.get('content-length')) || (url.endsWith('.txt') ? 5011464 : 3758596);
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

/** Lädt MediaPipe Face Landmarker (478 3D-Punkte) komplett aus den eigenen Dateien – kein CDN nötig. */
export function getLandmarker(onProgress?: (f: number) => void): Promise<FaceLandmarker> {
  if (landmarker) return Promise.resolve(landmarker);
  if (loading) return loading;
  loading = (async () => {
    const fileset = await FilesetResolver.forVisionTasks(base() + 'wasm');
    let model: Uint8Array;
    try {
      model = await fetchBytes(base() + 'models/face_landmarker.bin', onProgress);
    } catch {
      // Fallback für Hosts, die nur Textdateien ausliefern: Modell als Base64
      const txt = new TextDecoder().decode(await fetchBytes(base() + 'models/face_landmarker.b64.txt', onProgress));
      const bin = atob(txt.trim());
      model = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) model[i] = bin.charCodeAt(i);
    }
    let lastErr: unknown;
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        landmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: model, delegate },
          runningMode: 'IMAGE',
          numFaces: 1,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: false,
        });
        currentMode = 'IMAGE';
        return landmarker;
      } catch (e) {
        lastErr = e;
      }
    }
    loading = null;
    throw lastErr instanceof Error ? lastErr : new Error('Gesichtserkennung konnte nicht starten');
  })();
  return loading;
}

export async function setMode(mode: 'IMAGE' | 'VIDEO') {
  const lm = await getLandmarker();
  if (mode !== currentMode) {
    await lm.setOptions({ runningMode: mode });
    currentMode = mode;
  }
  return lm;
}

/** Umrechnung normierter Landmarken in Pixelraum: x rechts, y oben, z zur Kamera (rechtshändig) */
export function toPixelSpace(lms: { x: number; y: number; z: number }[], W: number, H: number): Float32Array {
  const out = new Float32Array(lms.length * 3);
  lms.forEach((p, i) => {
    out[i * 3] = p.x * W;
    out[i * 3 + 1] = -p.y * H;
    out[i * 3 + 2] = -p.z * W;
  });
  return out;
}

export async function detectImage(src: HTMLCanvasElement): Promise<Float32Array | null> {
  const lm = await setMode('IMAGE');
  const r = lm.detect(src);
  const f = r.faceLandmarks?.[0];
  if (!f || f.length < 468) return null;
  return toPixelSpace(f, src.width, src.height);
}
