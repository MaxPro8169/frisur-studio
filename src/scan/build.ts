import { Cam, project, yawOf } from '../core/camera';
import { fitHead, Head, SkullParams, Template } from '../core/head';
import { median } from '../core/math';
import { fitLight, FH, Frame, FW, Light, makeFrame, makePlate, pack } from '../photo/frame';
import { Masks, SEG, sampleMask, segment, swapSegmenter } from '../vision/models';
import type { Pic } from '../core/pic';
import { camAt, fitSkull, fitTurnAxis, headCrop, Shot, silhouette, skullOutline, snapBack, solveFaces, turnOf } from './reconstruct';
import type { Key } from './session';

export interface Scan {
  id: string;
  made: number;
  frames: Frame[];
  light: Light;
  /** gemessene Gesichtspunkte, Größe und Schädelmaße: daraus entsteht der Kopf neu */
  U: Float32Array;
  scale: number;
  iris: boolean;
  skull: SkullParams;
  full: boolean;
  demo?: boolean;
  /** Stand der Berechnung; ältere Scans werden beim Öffnen neu berechnet */
  v?: number;
}
export const VERSION = 2;
export const headOf = (s: Scan, tp: Template): Head => fitHead(tp, s.U, s.scale, s.skull);

const rest = () => new Promise((r) => setTimeout(r));
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

type Item = Shot & { pic: Pic; detail?: number };
type Step = (text: string, f: number) => void;

/** Masken brauchbar? Mitten im Gesicht muss Haut erkannt sein */
const faceSkin = (s: Item) => {
  let n = 0;
  for (const q of [[0, -5, 9.5], [2.6, -5, 8.6], [-2.6, -5, 8.6], [0, -9, 9]]) { const u = project(s.cam!, q); if (sampleMask(s.mask!, s.mask!.skin, u[0], u[1]) > 0.5) n++; }
  return n >= 2;
};
/** Hände oder Arme am Kopf (z. B. noch vom Zurückstreichen der Haare): Hautfläche neben oder über dem Kopf in cm² */
export function armArea(m: Masks, c: Cam): number {
  const o = project(c, [0, -2, 0]), k = c.f / c.t[2], st = m.s / SEG / k;
  let n = 0;
  for (let y = 0; y < SEG; y += 2) for (let x = 0; x < SEG; x += 2) {
    if (m.skin[y * SEG + x] < 128) continue;
    const dx = Math.abs(m.x + ((x + 0.5) / SEG) * m.s - o[0]) / k, dy = (o[1] - m.y - ((y + 0.5) / SEG) * m.s) / k;
    if (dy > -5 && (dx > 13 || dy > 11.5)) n++;
  }
  return n * 4 * st * st;
}

/** Aus den Einzelbildern Kopf, Kameras, Licht und haarlose Fotos berechnen */
export async function buildScan(keys: Key[], tp: Template, onStep: Step): Promise<Scan> {
  const shots = keys.map((k) => ({ canvas: null as unknown as CanvasImageSource, w: k.w, h: k.h, lm: k.lm, turn: k.turn, role: k.role, f: k.f, cx: k.cx, cy: k.cy, pic: k.pic }) as Item);
  onStep('Gesicht wird vermessen', 0.02);
  await rest();
  const faces = shots.filter((s) => s.lm);
  if (!faces.length) throw new Error('Kein Gesicht erkannt');
  const r = solveFaces(faces, tp);
  // Ausreißer: dort lag das Gesichtsnetz falsch → wie Fotos ohne Gesicht behandeln
  const typ = median(faces.map((s) => s.err! / (s.cam!.f / s.cam!.t[2])));
  for (const s of faces) if (s.err! / (s.cam!.f / s.cam!.t[2]) > Math.max(0.35, typ * 3) && faces.length > 3) s.lm = null;
  const axis = fitTurnAxis(shots);
  if (axis) {
    // Versatz zwischen Verfolgung und genauer Pose
    const off = median(shots.filter((s) => s.lm && s.role === 'turn').map((s) => wrap(turnOf(axis, s.cam!.R) - s.turn)));
    for (const s of shots) if (!s.lm) s.cam = camAt(axis, s.turn + off, { f: s.f!, cx: s.cx!, cy: s.cy! } as Cam);
  }
  return finish(shots.filter((s) => s.cam), tp, r.U, r.scale, r.irisUsed, onStep);
}

/** Älteren Scan aus seinen gespeicherten Fotos neu berechnen (Masken, Lage, haarlose Fotos) */
export async function rebuildScan(o: Scan, tp: Template, onStep: Step): Promise<Scan> {
  const seen = new Float32Array(0);
  const shots = o.frames.map((f) => ({ canvas: null as unknown as CanvasImageSource, w: FW, h: FH, lm: Math.abs(f.yaw) < 64 ? seen : null, turn: f.yaw, role: f.role, cam: { ...f.cam, t: [...f.cam.t] }, pic: f.photo, detail: f.detail }) as Item);
  return { ...(await finish(shots, tp, o.U, o.scale, o.iris, onStep)), id: o.id + 'r', made: o.made };
}

async function finish(all: Item[], tp: Template, U: Float32Array, scale: number, iris: boolean, onStep: Step): Promise<Scan> {
  let ok = all;
  const masks = async (list: Item[]) => { for (let i = 0; i < list.length; i++) {
    const s = list[i], c = headCrop(s.cam!, s.w, s.h);
    onStep('Haare, Haut und Kleidung werden getrennt', 0.08 + (0.4 * i) / list.length);
    s.mask = await segment(await s.pic.get(), c.x, c.y, c.s);
    let n = 0;
    for (let q = SEG * (SEG - 3); q < SEG * SEG; q++) if (s.mask.hair[q] > 128) n++;
    if (n > 12) s.low = await segment(await s.pic.get(), c.x, c.y + c.s * 0.35, c.s);
    await rest();
  } };
  await masks(ok);
  // Selbstprüfung: ohne Haut im Gesicht sind die Masken wertlos → anderer Rechenweg
  const seen = () => ok.filter((s) => s.lm && Math.abs(yawOf(s.cam!.R)) < 45), bad = () => seen().filter((s) => !faceSkin(s)).length;
  if (seen().length && bad() > seen().length * 0.3) {
    await swapSegmenter();
    await masks(ok);
    if (bad() > seen().length * 0.5) throw new Error('Masken leer');
  }
  // Einzelne misslungene Bilder und Bilder mit Händen am Kopf weglassen, wenn es daneben ein gutes gibt
  const poor = new Set(ok.filter((s) => s.role === 'turn' && ((s.lm && Math.abs(yawOf(s.cam!.R)) < 45 && !faceSkin(s)) || armArea(s.mask!, s.cam!) > 14)));
  const fine = ok.filter((s) => s.role === 'turn' && !poor.has(s)).map((s) => yawOf(s.cam!.R));
  ok = ok.filter((s) => !poor.has(s) || !fine.some((y) => Math.abs(wrap(y - yawOf(s.cam!.R))) < 24));
  onStep('Kopfform wird berechnet', 0.5);
  await rest();
  const head = fitSkull(ok, tp, U, scale);
  // Haardicke seitlich/oben aus den Gesichtsansichten → Lage der übrigen Ansichten
  const side: number[] = [], top: number[] = [];
  for (const s of ok) {
    if (!s.lm || s.role !== 'turn') continue;
    const a = silhouette(s), o = skullOutline(head, s.cam!), k = s.cam!.f / s.cam!.t[2];
    if (!a) continue;
    if (Math.abs(yawOf(s.cam!.R)) < 25) side.push((a.r - a.l - o.r + o.l) / k / 2);
    top.push((o.top - a.top) / k);
  }
  const t = { side: Math.max(0.2, median(side)), top: Math.max(0.2, median(top)) };
  for (const s of ok) if (!s.lm) snapBack(s, head, t);

  const pick = ok.filter((s) => s.lm && s.role === 'turn').filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 9)) === 0).slice(0, 10), lights = [];
  for (const s of pick) { s.canvas = await s.pic.get(); lights.push(makeFrame(s, yawOf(s.cam!.R))); }
  const light = fitLight(lights, head), frames: Frame[] = [];
  lights.length = 0;
  for (let i = 0; i < ok.length; i++) {
    onStep('Fotos werden vorbereitet', 0.55 + (0.44 * i) / ok.length);
    await rest();
    const s = ok[i];
    s.canvas = await s.pic.get();
    const f = makeFrame(s, yawOf(s.cam!.R));
    if (s.role !== 'hairline') makePlate(f, head, light);
    if (s.detail) f.detail = s.detail;
    frames.push(await pack(f));
    s.canvas = null as unknown as CanvasImageSource;
    s.mask = s.low = undefined;
  }
  frames.sort((a, b) => a.yaw - b.yaw);
  onStep('Fertig', 1);
  const ys = frames.filter((f) => f.role === 'turn').map((f) => f.yaw);
  return { id: 's' + Date.now().toString(36), made: Date.now(), frames, light, U, scale, iris, skull: head.skull, full: ys.some((y) => y > 150) && ys.some((y) => y < -150), v: VERSION };
}
