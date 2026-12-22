import { CANON_V } from '../data/canonical';
import { clamp, getP, procrustes, Similarity, V3 } from '../math';
import { setMode, toPixelSpace } from './detector';
import { ALIGN_W, NV, poseOf } from './reconstruct';
import { clsAt, Crop, headBox, SegMask, segmentCrop, SEG } from './segmenter';

/*
 * 360°-Scan: Die Person dreht sich (z. B. auf einem Drehstuhl) einmal vor der fest stehenden Kamera.
 * Solange das Gesicht sichtbar ist, liefert die Gesichtserkennung die Drehung.
 * Am Hinterkopf wird die Drehung aus der Verschiebung der Haartextur (Bildfluss) gemessen und
 * beim Wiederauftauchen des Gesichts auf den exakten Winkel korrigiert (Loop-Closure).
 */

export type ScanMode = 'rundum' | 'schnell' | 'auto';
export type Phase = 'front' | 'hairline' | 'turn' | 'top' | 'done';

export const KF = 512; // Kantenlänge der gespeicherten Ausschnitte
const G = 160; // Graubild für Bildfluss und Schärfe
const IRIS_CM = 1.17;

export interface HairlineMeasure {
  fh: number; // Stirnhöhe Mitte: Brauen → Haaransatz (cm, kanonisch)
  rec: number; // Geheimratsecken: Schläfen höher als Mitte (cm)
  cols: number; // auswertbare Spalten
  covered: number; // Anteil Spalten, in denen Haar direkt über den Brauen liegt (Pony)
  bald: boolean; // Haut bis zum Kopfende
  profile: { x: number; y: number }[]; // Haaransatz je Spalte (relativ zu den Brauen)
}

export interface TrackRec {
  t: number;
  face: boolean;
  yawFace: number;
  pitch: number;
  flow: number; // gemessene Drehung seit dem letzten Bild (rad, ungeeicht)
  yaw: number; // fortlaufender Drehwinkel (Grad, korrigiert)
  // Quellbild-Geometrie
  ox: number; // Bildposition des Kopf-Ursprungs (nur mit Gesicht)
  oy: number;
  s: number; // Pixel je kanonischem cm (nur mit Gesicht)
  top: number; // Oberkante Kopf (Quellbild-y)
  cx: number;
  width: number;
}

export interface KeyFrame {
  canvas: HTMLCanvasElement; // KF×KF Ausschnitt
  crop: Crop; // Lage des Ausschnitts im Quellbild
  seg: SegMask; // im Ausschnitt-Koordinatensystem (0..KF)
  pix: Float32Array | null; // Landmarken im Ausschnitt-Pixelraum
  ti: number; // Index in track
  yaw: number;
  pitch: number;
  sharp: number;
  role: 'turn' | 'front' | 'hairline' | 'top';
}

export interface Capture {
  mode: ScanMode;
  keys: KeyFrame[];
  track: TrackRec[];
  scale: number; // echte cm je kanonischem cm (aus der Iris)
  hairNat: HairlineMeasure | null; // Haaransatz im natürlichen Zustand (Pony sichtbar)
  hairUp: HairlineMeasure | null; // Haaransatz mit hochgestrichenen Haaren
  closed: boolean; // Runde geschlossen (Hinterkopf vollständig)
  srcW: number;
  srcH: number;
}

export interface Status {
  phase: Phase;
  face: boolean;
  person: boolean;
  yaw: number; // fortlaufend
  pitch: number;
  bins: boolean[]; // 36 Winkelbereiche
  coverage: number; // 0..1
  hint: string;
  speed: number; // Grad/s
  hairline: HairlineMeasure | null;
  progress: number; // Fortschritt der aktuellen Phase 0..1
}

const median = (a: number[]) => {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[s.length >> 1];
};
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
/** feine Winkel-Fächer für Keyframes (5°) */
const BIN = 5, NB = 360 / BIN;
const binOf = (yaw: number) => ((Math.round(yaw / BIN) % NB) + NB) % NB;

/* ------------------------------------------------------------------ Haaransatz messen */

/** Pixelraum (y oben) → kanonischer Kopf und zurück */
function toHead(T: Similarity, p: V3): V3 {
  const R = T.R;
  return [
    T.s * (R[0] * p[0] + R[1] * p[1] + R[2] * p[2]) + T.t[0],
    T.s * (R[3] * p[0] + R[4] * p[1] + R[5] * p[2]) + T.t[1],
    T.s * (R[6] * p[0] + R[7] * p[1] + R[8] * p[2]) + T.t[2],
  ];
}
function toPix(T: Similarity, h: V3): [number, number] {
  const R = T.R;
  const d = [h[0] - T.t[0], h[1] - T.t[1], h[2] - T.t[2]];
  const x = (R[0] * d[0] + R[3] * d[1] + R[6] * d[2]) / T.s;
  const y = (R[1] * d[0] + R[4] * d[1] + R[7] * d[2]) / T.s;
  return [x, -y]; // Bild-y nach unten
}

/**
 * Haaransatz in einer frontalen Aufnahme: von den Brauen auf der Stirn nach oben laufen,
 * bis die Gesichtshaut endet. Endet sie in Haar → Haaransatz, in Hintergrund → Glatze/hohe Stirn,
 * in Körperhaut (Hand) → verdeckt.
 */
export function measureHairline(pix: Float32Array, seg: SegMask): HairlineMeasure | null {
  const T = procrustes(pix, CANON_V, NV, ALIGN_W);
  const H = (i: number) => toHead(T, getP(pix, i));
  const brow = (H(105)[1] + H(334)[1] + H(66)[1] + H(296)[1]) / 4;
  const p10 = H(10);
  const zAt = (x: number, y: number) => p10[2] - (x * x) / (2 * 8.5) - Math.max(0, y - p10[1]) ** 2 / (2 * 7.5);
  const prof: { x: number; y: number }[] = [];
  let cols = 0, covered = 0, bgEnd = 0;
  for (let x = -6; x <= 6.001; x += 0.5) {
    const ys: number[] = [];
    const cl: number[] = [];
    for (let y = brow + 0.7; y < brow + 13; y += 0.15) {
      const [u, v] = toPix(T, [x, y, zAt(x, y)]);
      ys.push(y);
      cl.push(clsAt(seg, u, v));
    }
    // zuerst Gesichtshaut?
    let i = 0;
    while (i < cl.length && cl[i] !== 3 && i < 4) i++;
    if (i >= 4 || i >= cl.length) {
      if (cl.slice(0, 4).filter((c) => c === 1).length >= 3) covered++;
      cols++;
      continue;
    }
    // Ende der Haut: 3 Proben in Folge keine Gesichtshaut
    let end = -1;
    for (let k = i; k < cl.length - 3; k++) {
      if (cl[k] !== 3 && cl[k + 1] !== 3 && cl[k + 2] !== 3) {
        end = k;
        break;
      }
    }
    cols++;
    if (end < 0) continue;
    const next = [cl[end], cl[end + 1], cl[end + 2]];
    const hair = next.filter((c) => c === 1).length, bg = next.filter((c) => c === 0).length;
    if (hair >= 2) prof.push({ x, y: ys[end] - brow });
    else if (bg >= 2) bgEnd++;
  }
  if (cols < 10) return null;
  const mid = prof.filter((p) => Math.abs(p.x) <= 1.6).map((p) => p.y);
  const temple = prof.filter((p) => Math.abs(p.x) >= 3.5 && Math.abs(p.x) <= 5.5).map((p) => p.y);
  const bald = bgEnd > cols * 0.5;
  if (mid.length < 3 && !bald) {
    return { fh: covered > cols * 0.4 ? 0.8 : NaN, rec: 0, cols, covered: covered / cols, bald: false, profile: prof };
  }
  const fh = mid.length >= 3 ? median(mid) : 9;
  const rec = temple.length >= 2 ? clamp(median(temple) - fh, -0.5, 5) : 0.6;
  return { fh, rec, cols, covered: covered / cols, bald, profile: prof };
}

/* ------------------------------------------------------------------ Bildfluss */

interface Gray {
  g: Float32Array; // G×G
  m: Uint8Array; // 1 = Kopf
  crop: Crop;
}

function grayOf(c: HTMLCanvasElement, seg: SegMask, tmp: HTMLCanvasElement): Gray {
  tmp.width = tmp.height = G;
  const x = tmp.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(c, 0, 0, G, G);
  const d = x.getImageData(0, 0, G, G).data;
  const g = new Float32Array(G * G);
  const m = new Uint8Array(G * G);
  for (let i = 0; i < G * G; i++) {
    g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    const u = Math.floor(((i % G) + 0.5) * (SEG / G)), v = Math.floor((Math.floor(i / G) + 0.5) * (SEG / G));
    const k = seg.m[v * SEG + u];
    m[i] = k === 1 || k === 2 || k === 3 || k === 5 ? 1 : 0;
  }
  return { g, m, crop: seg.crop };
}

function sharpOf(gr: Gray) {
  let m = 0, m2 = 0, n = 0;
  for (let y = 1; y < G - 1; y++)
    for (let x = 1; x < G - 1; x++) {
      const i = y * G + x;
      if (!gr.m[i]) continue;
      const l = 4 * gr.g[i] - gr.g[i - 1] - gr.g[i + 1] - gr.g[i - G] - gr.g[i + G];
      m += l;
      m2 += l * l;
      n++;
    }
  if (n < 50) return 0;
  m /= n;
  return m2 / n - m * m;
}

/**
 * Horizontale Texturverschiebung (Quellbild-Pixel) zwischen zwei Graubildern,
 * gemessen im mittleren Streifen des Oberkopfs (in Quellbild-Koordinaten, Ausschnittwechsel kompensiert).
 */
function flowShift(a: Gray, b: Gray, box: { top: number; cx: number; width: number }): number | null {
  const kb = b.crop.size / G, ka = a.crop.size / G;
  const u0 = Math.round((box.cx - box.width * 0.24 - b.crop.x) / kb), u1 = Math.round((box.cx + box.width * 0.24 - b.crop.x) / kb);
  const v0 = Math.round((box.top + box.width * 0.08 - b.crop.y) / kb), v1 = Math.round((box.top + box.width * 0.62 - b.crop.y) / kb);
  if (u1 - u0 < 6 || v1 - v0 < 6) return null;
  const sampleA = (xs: number, ys: number) => {
    const u = (xs - a.crop.x) / ka, v = (ys - a.crop.y) / ka;
    const iu = Math.floor(u), iv = Math.floor(v);
    if (iu < 0 || iv < 0 || iu >= G - 1 || iv >= G - 1) return -1;
    const fu = u - iu, fv = v - iv, i = iv * G + iu;
    if (!a.m[i] || !a.m[i + 1] || !a.m[i + G] || !a.m[i + G + 1]) return -1;
    return (a.g[i] * (1 - fu) + a.g[i + 1] * fu) * (1 - fv) + (a.g[i + G] * (1 - fu) + a.g[i + G + 1] * fu) * fv;
  };
  const R = 12;
  const cost: number[] = [];
  for (let d = -R; d <= R; d++) {
    let best = Infinity;
    for (let dy = -2; dy <= 2; dy++) {
      let s = 0, n = 0, mb = 0, ma = 0;
      const vals: [number, number][] = [];
      for (let v = Math.max(1, v0); v < Math.min(G - 1, v1); v += 1)
        for (let u = Math.max(1, u0); u < Math.min(G - 1, u1); u += 1) {
          const i = v * G + u;
          if (!b.m[i]) continue;
          const xs = b.crop.x + (u + 0.5) * kb, ys = b.crop.y + (v + 0.5) * kb;
          const va = sampleA(xs - d * kb, ys - dy * kb);
          if (va < 0) continue;
          vals.push([b.g[i], va]);
          mb += b.g[i];
          ma += va;
          n++;
        }
      if (n < 40) continue;
      mb /= n;
      ma /= n;
      for (const [x, y] of vals) s += Math.abs(x - mb - (y - ma));
      best = Math.min(best, s / n);
    }
    cost.push(best);
  }
  let bi = -1, bc = Infinity;
  cost.forEach((c, i) => {
    if (c < bc) {
      bc = c;
      bi = i;
    }
  });
  if (bi < 0 || !isFinite(bc)) return null;
  let off = 0;
  if (bi > 0 && bi < cost.length - 1 && isFinite(cost[bi - 1]) && isFinite(cost[bi + 1])) {
    const den = cost[bi - 1] - 2 * bc + cost[bi + 1];
    if (den > 1e-6) off = clamp((0.5 * (cost[bi - 1] - cost[bi + 1])) / den, -0.5, 0.5);
  }
  return (bi - R + off) * kb;
}

/* ------------------------------------------------------------------ Sitzung */

/* MediaPipe verlangt im VIDEO-Modus streng steigende Zeitstempel – auch über mehrere Scans hinweg */
let tsLastIn = -Infinity, tsLastOut = 0, tsOff = 0;
function monoTs(ts: number) {
  if (ts <= tsLastIn) tsOff = tsLastOut + 34 - ts;
  tsLastIn = ts;
  let out = Math.round(ts + tsOff);
  if (out <= tsLastOut) out = tsLastOut + 1;
  tsLastOut = out;
  return out;
}

export class ScanSession {
  mode: ScanMode;
  phase: Phase;
  track: TrackRec[] = [];
  keys: KeyFrame[] = [];
  bins: (KeyFrame | null)[] = new Array(NB).fill(null);
  quickBins = new Map<number, KeyFrame>();
  frontKeys: KeyFrame[] = [];
  topKeys: KeyFrame[] = [];
  hairUpM: HairlineMeasure[] = [];
  hairNatM: HairlineMeasure[] = [];
  hairUpKey: KeyFrame | null = null;
  irisScale: number[] = [];
  yaw = 0;
  gainNum = 0;
  gainDen = 0;
  lostAt = -1; // track-Index, ab dem das Gesicht fehlt
  lostYaw = 0;
  closed = false;
  turnStart = -1;
  minYaw = 0;
  maxYaw = 0;
  phaseT0 = 0;
  lastFaceT = 0;
  srcW = 0;
  srcH = 0;
  private crop: Crop | null = null;
  private prevGray: Gray | null = null;
  private cxS = NaN;
  private cropC = document.createElement('canvas');
  private tmp = document.createElement('canvas');
  private hairStable = 0;

  constructor(mode: ScanMode) {
    this.mode = mode;
    this.phase = mode === 'auto' ? 'turn' : 'front';
    this.cropC.width = this.cropC.height = KF;
  }

  /** Haaransatz-Schritt auslassen */
  skipHairline() {
    if (this.phase === 'hairline') this.setPhase('turn');
  }

  setPhase(p: Phase) {
    this.phase = p;
    this.phaseT0 = this.track.length ? this.track[this.track.length - 1].t : 0;
    if (p === 'turn') {
      this.turnStart = this.track.length;
      this.minYaw = this.maxYaw = this.yaw;
    }
  }

  get gain() {
    // Verhältnis Gesichts-Drehung / Fluss-Drehung (Vorzeichen + Maßstab)
    if (this.gainDen < 0.02) return NaN;
    return this.gainNum / this.gainDen;
  }

  /** ein Kamerabild verarbeiten */
  async process(src: HTMLVideoElement | HTMLCanvasElement, W: number, H: number, ts: number): Promise<Status> {
    this.srcW = W;
    this.srcH = H;
    const lm = await setMode('VIDEO');
    const mts = monoTs(ts);
    const r = lm.detectForVideo(src, mts);
    const f = r.faceLandmarks?.[0];
    const pixSrc = f && f.length >= 478 ? toPixelSpace(f, W, H) : null;
    const pose = pixSrc ? poseOf(pixSrc) : null;
    const faceOK = !!pose && Math.abs(pose.yaw) < 80;

    // Ausschnitt um den Kopf
    if (pixSrc && faceOK) {
      const top = -pixSrc[10 * 3 + 1], chin = -pixSrc[152 * 3 + 1];
      const fh = Math.max(20, chin - top);
      const cx = (pixSrc[234 * 3] + pixSrc[454 * 3]) / 2;
      const size = fh * 2.55;
      const cy = (chin + (top - fh * 0.85)) / 2;
      this.crop = this.smoothCrop({ x: cx - size / 2, y: cy - size / 2, size });
    } else if (!this.crop) {
      const size = Math.min(W, H) * 0.9;
      this.crop = { x: (W - size) / 2, y: (H - size) / 2, size };
    }
    const crop = this.crop;
    const cg = this.cropC.getContext('2d')!;
    cg.fillStyle = '#000';
    cg.fillRect(0, 0, KF, KF);
    cg.drawImage(src, crop.x, crop.y, crop.size, crop.size, 0, 0, KF, KF);
    const segK = await segmentCrop(this.cropC, { x: 0, y: 0, size: KF }, mts);
    // Maske im Quellbild-Koordinatensystem für die Kopfbox
    const segSrc: SegMask = { crop, m: segK.m };
    const box = headBox(segSrc);
    // ohne Gesicht: Ausschnitt der Silhouette folgen lassen
    if (!faceOK && box) {
      const size = Math.max(crop.size, box.width * 2.3);
      this.crop = this.smoothCrop({ x: box.cx - size / 2, y: box.top - size * 0.12, size });
    }

    const gray = grayOf(this.cropC, { crop: { x: 0, y: 0, size: KF }, m: segK.m }, this.tmp);
    gray.crop = crop;
    const sharp = sharpOf(gray);

    // Bildfluss → Drehung
    let flow = 0;
    if (box && this.prevGray) {
      const d = flowShift(this.prevGray, gray, box);
      const cxPrev = this.cxS;
      this.cxS = isNaN(this.cxS) ? box.cx : this.cxS * 0.6 + box.cx * 0.4;
      if (d !== null && box.width > 10) flow = (d - (isNaN(cxPrev) ? 0 : this.cxS - cxPrev)) / (box.width * 0.5);
    } else if (box) this.cxS = box.cx;
    this.prevGray = box ? gray : null;

    // Pose im Quellbild
    const prev = this.track[this.track.length - 1];
    const rec: TrackRec = {
      t: ts,
      face: faceOK,
      yawFace: pose ? pose.yaw : NaN,
      pitch: pose ? pose.pitch : prev?.pitch ?? 0,
      flow,
      yaw: this.yaw,
      ox: NaN,
      oy: NaN,
      s: NaN,
      top: box ? box.top : NaN,
      cx: box ? box.cx : NaN,
      width: box ? box.width : NaN,
    };
    if (pose && faceOK) {
      const T = pose.T;
      // Kopf-Ursprung im Bild: pix = Rᵀ(0 − t)/s
      const R = T.R;
      rec.ox = -(R[0] * T.t[0] + R[3] * T.t[1] + R[6] * T.t[2]) / T.s;
      rec.oy = (R[1] * T.t[0] + R[4] * T.t[1] + R[7] * T.t[2]) / T.s; // Bild-y (nach unten)
      rec.s = 1 / T.s;
    }

    // fortlaufender Winkel
    if (faceOK) {
      if (prev?.face) {
        const dy = wrap(pose!.yaw - prev.yawFace);
        if (Math.abs(flow) > 1e-4 && Math.abs(dy) < 15) {
          const df = (flow * 180) / Math.PI;
          this.gainNum += dy * df;
          this.gainDen += df * df;
        }
        this.yaw += dy;
      } else if (this.lostAt >= 0) {
        this.closeLoop(pose!.yaw);
      } else {
        // erste Messung: Winkel direkt übernehmen
        this.yaw = this.yaw + wrap(pose!.yaw - wrap(this.yaw));
      }
      this.lastFaceT = ts;
    } else if (box) {
      if (prev?.face || this.lostAt < 0) {
        if (this.lostAt < 0) {
          this.lostAt = this.track.length;
          this.lostYaw = this.yaw;
        }
      }
      let g = this.gain;
      if (!isFinite(g) || Math.abs(g) < 0.4 || Math.abs(g) > 2.5) g = isFinite(g) && g < 0 ? -1 : 1;
      this.yaw += g * ((flow * 180) / Math.PI);
    }
    rec.yaw = this.yaw;
    if (faceOK) this.lostAt = -1;
    this.track.push(rec);
    const ti = this.track.length - 1;

    // Landmarken in Ausschnitt-Koordinaten
    let pixK: Float32Array | null = null;
    if (pixSrc && faceOK) {
      pixK = new Float32Array(pixSrc.length);
      const k = KF / crop.size;
      for (let i = 0; i < pixSrc.length / 3; i++) {
        pixK[i * 3] = (pixSrc[i * 3] - crop.x) * k;
        pixK[i * 3 + 1] = (pixSrc[i * 3 + 1] + crop.y) * k;
        pixK[i * 3 + 2] = pixSrc[i * 3 + 2] * k;
      }
    }

    const frontal = faceOK && Math.abs(pose!.yaw) < 11 && Math.abs(pose!.pitch) < 16;
    let hl: HairlineMeasure | null = null;
    if (frontal && pixK) {
      hl = measureHairline(pixK, segK);
      // Iris-Maßstab
      const d1 = Math.hypot(pixSrc![469 * 3] - pixSrc![471 * 3], pixSrc![469 * 3 + 1] - pixSrc![471 * 3 + 1]);
      const d2 = Math.hypot(pixSrc![474 * 3] - pixSrc![476 * 3], pixSrc![474 * 3 + 1] - pixSrc![476 * 3 + 1]);
      const dc = ((d1 + d2) / 2) * pose!.T.s;
      if (dc > 0.5 && dc < 2) this.irisScale.push(IRIS_CM / dc);
    }

    const mk = (role: KeyFrame['role']): KeyFrame => {
      const c = document.createElement('canvas');
      c.width = c.height = KF;
      c.getContext('2d')!.drawImage(this.cropC, 0, 0);
      return { canvas: c, crop: { ...crop }, seg: segK, pix: pixK, ti, yaw: this.yaw, pitch: rec.pitch, sharp, role };
    };

    // Phasenlogik
    const phase = this.phase;
    let progress = 0;
    let hint = '';
    if (!box) hint = 'Kopf ins Bild bringen';
    if (phase === 'front' || this.mode === 'auto') {
      if (frontal && pixK) {
        if (hl && isFinite(hl.fh)) this.hairNatM.push(hl);
        if (!this.frontKeys.length || this.frontKeys.length < 6 || sharp > Math.min(...this.frontKeys.map((k) => k.sharp))) {
          const kf = mk('front');
          this.frontKeys.push(kf);
          this.frontKeys.sort((a, b) => b.sharp - a.sharp);
          if (this.frontKeys.length > 6) this.frontKeys.pop();
        }
      }
      if (phase === 'front') {
        progress = Math.min(1, this.irisScale.length / 14);
        hint = !faceOK ? 'Gesicht ins Oval bringen' : frontal ? 'Gerade in die Kamera schauen, stillhalten …' : 'Gerade in die Kamera schauen';
        if (this.irisScale.length >= 14 && this.frontKeys.length >= 3) this.setPhase(this.mode === 'auto' ? 'turn' : 'hairline');
      }
    }
    if (phase === 'hairline') {
      const nat = median(this.hairNatM.map((m) => m.fh).filter(isFinite));
      if (hl && isFinite(hl.fh)) {
        this.hairUpM.push(hl);
        const recent = this.hairUpM.slice(-10).map((m) => m.fh);
        const spread = Math.max(...recent) - Math.min(...recent);
        const lifted = hl.fh >= 4.2 || hl.bald || (isFinite(nat) && hl.fh > nat + 1.0) || (isFinite(nat) && nat >= 4.6 && Math.abs(hl.fh - nat) < 0.6);
        if (recent.length >= 8 && spread < 0.7 && lifted) this.hairStable++;
        else this.hairStable = Math.max(0, this.hairStable - 1);
        if (!this.hairUpKey || hl.fh >= (this.hairUpM.length ? Math.max(...this.hairUpM.slice(0, -1).map((m) => m.fh), -9) : -9)) this.hairUpKey = mk('hairline');
        hint = lifted ? 'Gut so – Haare halten, nicht bewegen …' : 'Haare mit der Hand aus der Stirn nach hinten streichen und festhalten';
      } else hint = frontal ? 'Stirn freimachen: Haare nach hinten streichen' : 'Gerade in die Kamera schauen';
      progress = Math.min(1, this.hairStable / 10);
      if (this.hairStable >= 10) this.setPhase('turn');
    }
    if (phase === 'turn' || this.mode === 'auto') {
      this.minYaw = Math.min(this.minYaw, this.yaw);
      this.maxYaw = Math.max(this.maxYaw, this.yaw);
      if (box && !(this.mode !== 'auto' && phase !== 'turn')) {
        if (this.mode === 'schnell') {
          if (faceOK) {
            const b = Math.round(pose!.yaw / 8);
            const old = this.quickBins.get(b);
            if (!old || sharp > old.sharp * 1.1) this.quickBins.set(b, mk('turn'));
          }
        } else {
          const b = binOf(this.yaw);
          const old = this.bins[b];
          const center = 1 - Math.abs(wrap(this.yaw - b * BIN)) / BIN;
          const q = sharp * (0.6 + 0.4 * center) * (faceOK ? 1.25 : 1);
          if (!old || q > old.sharp * (0.6 + 0.4 * (1 - Math.abs(wrap(old.yaw - b * BIN)) / BIN)) * (old.pix ? 1.25 : 1) * 1.05) this.bins[b] = mk('turn');
        }
      }
      if (phase === 'turn') {
        if (this.mode === 'schnell') {
          const l = this.track.some((t) => t.face && t.yawFace > 50), rr = this.track.some((t) => t.face && t.yawFace < -50);
          progress = Math.min(1, (this.quickBins.size / 18) * 0.6 + (l ? 0.2 : 0) + (rr ? 0.2 : 0));
          hint = !l ? 'Kopf langsam ganz nach links drehen' : !rr ? 'Kopf langsam ganz nach rechts drehen' : 'Wieder geradeaus schauen';
          if (l && rr && faceOK && Math.abs(pose!.yaw) < 15 && this.quickBins.size >= 10) this.setPhase('top');
        } else {
          const cov = this.coverage36();
          const turned = this.maxYaw - this.minYaw;
          progress = Math.min(1, cov);
          hint = turned < 30 ? 'Jetzt langsam im Kreis drehen' : turned < 330 ? 'Weiter langsam drehen …' : 'Fast geschafft – weiterdrehen bis du wieder in die Kamera schaust';
          if (this.closed && cov >= 0.86 && faceOK && Math.abs(wrap(this.yaw)) < 25) this.setPhase('top');
          if (this.mode === 'auto' && cov >= 0.86 && this.closed) progress = 1;
        }
      }
    }
    if (phase === 'top' || this.mode === 'auto') {
      if (faceOK && pose!.pitch > 17 && Math.abs(pose!.yaw) < 25) {
        if (this.topKeys.length < 3 || sharp > Math.min(...this.topKeys.map((k) => k.sharp))) {
          this.topKeys.push(mk('top'));
          this.topKeys.sort((a, b) => b.sharp - a.sharp);
          if (this.topKeys.length > 3) this.topKeys.pop();
        }
      }
      if (phase === 'top') {
        progress = Math.min(1, this.topKeys.length / 3);
        hint = 'Kinn zur Brust senken – Oberkopf zur Kamera';
        if (this.topKeys.length >= 3) this.setPhase('done');
      }
    }
    if (phase === 'done') hint = 'Fertig!';

    // Geschwindigkeit
    let speed = 0;
    const back = this.track.slice(-8);
    if (back.length >= 2) speed = Math.abs(back[back.length - 1].yaw - back[0].yaw) / Math.max(0.001, (back[back.length - 1].t - back[0].t) / 1000);

    return {
      phase: this.phase,
      face: faceOK,
      person: !!box,
      yaw: this.yaw,
      pitch: rec.pitch,
      bins: this.mode === 'schnell' ? this.quickCoverage() : this.bins36(),
      coverage: this.coverage36(),
      hint,
      speed,
      hairline: hl,
      progress,
    };
  }

  /** 36 Segmente à 10° für Anzeige/Abdeckung */
  private bins36() {
    const o = new Array(36).fill(false);
    this.bins.forEach((k, i) => {
      if (k) o[Math.floor((i * BIN + BIN / 2) / 10) % 36] = true;
    });
    return o;
  }
  private coverage36() {
    return this.bins36().filter(Boolean).length / 36;
  }

  private quickCoverage() {
    const out = new Array(36).fill(false);
    for (const k of this.quickBins.keys()) {
      const deg = k * 8;
      out[((Math.round(deg / 10) % 36) + 36) % 36] = true;
    }
    return out;
  }

  private smoothCrop(c: Crop): Crop {
    const o = this.crop;
    if (!o) return c;
    const a = 0.35;
    return { x: o.x + (c.x - o.x) * a, y: o.y + (c.y - o.y) * a, size: o.size + (c.size - o.size) * a };
  }

  /** Gesicht taucht nach dem Hinterkopf wieder auf: Flusswinkel auf den Gesichtswinkel ziehen */
  private closeLoop(faceYaw: number) {
    const i0 = this.lostAt;
    const start = this.lostYaw;
    const pred = this.yaw;
    // gemessener Endwinkel, so entfaltet, dass er nahe an der Vorhersage liegt
    let end = faceYaw + 360 * Math.round((pred - faceYaw) / 360);
    // mindestens halbe Runde gedreht? Dann muss die Drehrichtung zum Fluss passen
    const travelled = pred - start;
    if (Math.abs(travelled) > 120) {
      while ((end - start) * Math.sign(travelled) < 90) end += 360 * Math.sign(travelled);
      while ((end - start) * Math.sign(travelled) > 330) end -= 360 * Math.sign(travelled);
    }
    const seg = this.track.slice(i0);
    const raw = seg.reduce((s, r) => s + r.flow, 0);
    const want = ((end - start) * Math.PI) / 180;
    let acc = start;
    if (seg.length && Math.abs(raw) > 1e-3 && want / raw > 0.4 && want / raw < 2.5) {
      const k = want / raw;
      for (const r of seg) {
        acc += (r.flow * k * 180) / Math.PI;
        r.yaw = acc;
      }
    } else if (seg.length) {
      // Fallback: gleichmäßig über die Zeit verteilen
      const t0 = this.track[i0 - 1]?.t ?? seg[0].t, t1 = seg[seg.length - 1].t;
      for (const r of seg) r.yaw = start + ((end - start) * (r.t - t0)) / Math.max(1, t1 - t0);
    }
    if (Math.abs(end - start) > 100) this.closed = true;
    this.yaw = end;
    this.lostAt = -1;
    // Keyframes der Lücke neu einordnen
    const all = this.bins.filter(Boolean) as KeyFrame[];
    for (const k of all) if (k.ti >= i0) k.yaw = this.track[k.ti].yaw;
    const nb: (KeyFrame | null)[] = new Array(NB).fill(null);
    for (const k of all) {
      const b = binOf(k.yaw);
      if (!nb[b] || k.sharp > nb[b]!.sharp) nb[b] = k;
    }
    this.bins = nb;
  }

  /** Ergebnis zusammenstellen */
  result(): Capture {
    let keys: KeyFrame[] = [];
    if (this.mode === 'schnell') keys = [...this.quickBins.values()];
    else keys = this.bins.filter(Boolean) as KeyFrame[];
    // Yaw der Keyframes aus der (korrigierten) Spur übernehmen
    for (const k of keys) k.yaw = this.track[k.ti]?.yaw ?? k.yaw;
    keys.push(...this.frontKeys.slice(0, 3), ...this.topKeys);
    if (this.hairUpKey) keys.push(this.hairUpKey);
    const sc = median(this.irisScale);
    const pickUp = () => {
      const m = this.hairUpM.filter((x) => isFinite(x.fh));
      if (m.length < 3) return null;
      // höchste stabile Messungen (Haare am weitesten aus der Stirn)
      const sorted = m.slice().sort((a, b) => b.fh - a.fh);
      const topQ = sorted.slice(0, Math.max(3, Math.round(sorted.length * 0.4)));
      return combine(topQ);
    };
    const nat = this.hairNatM.filter((x) => isFinite(x.fh) || x.covered > 0.4);
    return {
      mode: this.mode,
      keys,
      track: this.track,
      // Iris-Messung nur übernehmen, wenn sie plausibel ist (sonst Durchschnittskopf)
      scale: isFinite(sc) && sc > 0.8 && sc < 1.3 && this.irisScale.length >= 6 ? clamp(sc, 0.88, 1.15) : 1,
      hairNat: nat.length >= 3 ? combine(nat) : null,
      hairUp: pickUp(),
      closed: this.closed,
      srcW: this.srcW,
      srcH: this.srcH,
    };
  }
}

function combine(ms: HairlineMeasure[]): HairlineMeasure {
  const fhs = ms.map((m) => m.fh).filter(isFinite);
  return {
    fh: fhs.length ? median(fhs) : NaN,
    rec: median(ms.map((m) => m.rec)),
    cols: median(ms.map((m) => m.cols)),
    covered: median(ms.map((m) => m.covered)),
    bald: ms.filter((m) => m.bald).length > ms.length / 2,
    profile: ms[0].profile,
  };
}
