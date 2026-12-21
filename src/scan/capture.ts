import { detectImage, getLandmarker, setMode, toPixelSpace } from './detector';
import { Frame, poseOf, sharpness, toCanvas } from './reconstruct';

/** Sammelt Aufnahmen nach Blickwinkel (8°-Stufen) und behält je Stufe die schärfste */
export class Collector {
  buckets = new Map<string, Frame & { yaw: number; pitch: number }>();
  lastSnap = 0;

  key(yaw: number, pitch: number) {
    if (Math.abs(yaw) > 58) return null;
    return `${Math.round(yaw / 8)}|${pitch > 14 ? 1 : pitch < -16 ? -1 : 0}`;
  }

  /** prüft, ob sich eine neue Aufnahme lohnt */
  wants(yaw: number, pitch: number, sharp: number) {
    const k = this.key(yaw, pitch);
    if (!k) return false;
    const old = this.buckets.get(k);
    return !old || sharp > old.sharp * 1.12;
  }

  add(f: Frame, yaw: number, pitch: number) {
    const k = this.key(yaw, pitch);
    if (k) this.buckets.set(k, { ...f, yaw, pitch });
  }

  has(test: (yaw: number, pitch: number) => boolean) {
    for (const b of this.buckets.values()) if (test(b.yaw, b.pitch)) return true;
    return false;
  }

  frames(): Frame[] {
    return [...this.buckets.values()];
  }
}

function scalePix(pix: Float32Array, k: number) {
  const o = new Float32Array(pix.length);
  for (let i = 0; i < pix.length; i++) o[i] = pix[i] * k;
  return o;
}

export const STEPS = [
  { id: 'front', text: 'Gerade in die Kamera schauen', test: (y: number, p: number) => Math.abs(y) < 9 && Math.abs(p) < 16 },
  { id: 'r', text: 'Kopf langsam nach links drehen', test: (y: number, p: number) => y < -22 && Math.abs(p) < 20 },
  { id: 'l', text: 'Kopf langsam nach rechts drehen', test: (y: number, p: number) => y > 22 && Math.abs(p) < 20 },
  { id: 'top', text: 'Kinn senken, Blick nach unten (Oberkopf)', test: (y: number, p: number) => p > 15 && Math.abs(y) < 20 },
];

export interface LiveHandle {
  stop(): void;
}

/** Live-Scan mit der Frontkamera. Ruft onUpdate laufend auf; finish() liefert die Aufnahmen. */
export async function startLive(
  video: HTMLVideoElement,
  overlay: HTMLCanvasElement,
  onUpdate: (s: { done: boolean[]; yaw: number; pitch: number; face: boolean; count: number }) => void,
): Promise<{ collector: Collector; stop: () => void }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
  video.srcObject = stream;
  video.muted = true;
  video.setAttribute('playsinline', '');
  await video.play();
  const lm = await setMode('VIDEO');
  const col = new Collector();
  let running = true;
  let lastT = -1;
  const g = overlay.getContext('2d')!;
  const loop = () => {
    if (!running) return;
    requestAnimationFrame(loop);
    if (video.readyState < 2 || video.currentTime === lastT) return;
    lastT = video.currentTime;
    const W = video.videoWidth, H = video.videoHeight;
    overlay.width = overlay.clientWidth * devicePixelRatio;
    overlay.height = overlay.clientHeight * devicePixelRatio;
    const r = lm.detectForVideo(video, performance.now());
    const f = r.faceLandmarks?.[0];
    const done = STEPS.map((s) => col.has(s.test));
    if (!f) {
      drawGuide(g, overlay, null, W, H, false);
      onUpdate({ done, yaw: 0, pitch: 0, face: false, count: col.buckets.size });
      return;
    }
    const pix = toPixelSpace(f, W, H);
    const pose = poseOf(pix);
    drawGuide(g, overlay, f, W, H, true);
    const now = performance.now();
    if (now - col.lastSnap > 110) {
      const sh = sharpness(video, pix);
      if (col.wants(pose.yaw, pose.pitch, sh)) {
        col.lastSnap = now;
        const canvas = toCanvas(video, W, H, 1280);
        const k = canvas.width / W;
        col.add({ canvas, pix: scalePix(pix, k), sharp: sh }, pose.yaw, pose.pitch);
      }
    }
    onUpdate({ done: STEPS.map((s) => col.has(s.test)), yaw: pose.yaw, pitch: pose.pitch, face: true, count: col.buckets.size });
  };
  loop();
  return {
    collector: col,
    stop() {
      running = false;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}

/** Zeichnet Gesichtsoval und erkannte Punkte (gespiegelt wie das Vorschaubild) */
function drawGuide(g: CanvasRenderingContext2D, c: HTMLCanvasElement, f: { x: number; y: number }[] | null, W: number, H: number, ok: boolean) {
  g.clearRect(0, 0, c.width, c.height);
  // object-fit: cover Abbildung
  const s = Math.max(c.width / W, c.height / H);
  const ox = (c.width - W * s) / 2, oy = (c.height - H * s) / 2;
  const mx = (x: number) => c.width - (ox + x * W * s);
  const my = (y: number) => oy + y * H * s;
  g.lineWidth = 3 * devicePixelRatio;
  g.strokeStyle = ok ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.45)';
  g.setLineDash([10 * devicePixelRatio, 8 * devicePixelRatio]);
  g.beginPath();
  g.ellipse(c.width / 2, c.height * 0.47, Math.min(c.width, c.height) * 0.27, Math.min(c.width, c.height) * 0.36, 0, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  if (!f) return;
  g.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 468; i += 3) {
    g.fillRect(mx(f[i].x) - 1.5, my(f[i].y) - 1.5, 3, 3);
  }
}

/** Fotos (beliebig viele) auswerten */
export async function framesFromPhotos(files: File[], onProgress: (t: string) => void): Promise<{ frames: Frame[]; failed: number }> {
  await getLandmarker();
  const frames: Frame[] = [];
  let failed = 0;
  for (let i = 0; i < files.length; i++) {
    onProgress(`Foto ${i + 1} von ${files.length} wird analysiert …`);
    const img = await loadImage(files[i]);
    const canvas = toCanvas(img, img.naturalWidth, img.naturalHeight, 1280);
    URL.revokeObjectURL(img.src);
    const pix = await detectImage(canvas);
    if (!pix) {
      failed++;
      continue;
    }
    frames.push({ canvas, pix, sharp: sharpness(canvas, pix) });
  }
  return { frames, failed };
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Bild konnte nicht gelesen werden: ' + file.name));
    img.src = URL.createObjectURL(file);
  });
}

/** Video eines langsamen Kopfdrehens auswerten */
export async function framesFromVideo(file: File, onProgress: (t: string, f: number) => void): Promise<Frame[]> {
  await getLandmarker();
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.preload = 'auto';
  video.src = URL.createObjectURL(file);
  await new Promise<void>((res, rej) => {
    video.onloadeddata = () => res();
    video.onerror = () => rej(new Error('Video konnte nicht gelesen werden. Tipp: als MP4 oder MOV aufnehmen.'));
  });
  try {
    await video.play();
    video.pause();
  } catch {
    /* einige Browser erlauben kein play() – Suchen funktioniert trotzdem */
  }
  const dur = isFinite(video.duration) ? video.duration : 10;
  const steps = Math.min(90, Math.max(20, Math.round(dur * 8)));
  const col = new Collector();
  const W = video.videoWidth, H = video.videoHeight;
  for (let i = 0; i < steps; i++) {
    const t = (dur * (i + 0.5)) / steps;
    await new Promise<void>((res) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        res();
      };
      video.addEventListener('seeked', done);
      video.currentTime = t;
      setTimeout(done, 1500);
    });
    onProgress(`Video wird analysiert … ${Math.round(((i + 1) / steps) * 100)} %`, (i + 1) / steps);
    const canvas = toCanvas(video, W, H, 1280);
    const pix = await detectImage(canvas);
    if (!pix) continue;
    const pose = poseOf(pix);
    const sh = sharpness(canvas, pix);
    if (col.wants(pose.yaw, pose.pitch, sh)) col.add({ canvas, pix, sharp: sh }, pose.yaw, pose.pitch);
  }
  URL.revokeObjectURL(video.src);
  return col.frames();
}
