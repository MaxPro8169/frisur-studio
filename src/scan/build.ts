import { Cam, yawOf } from '../core/camera';
import { fitHead, Head, SkullParams, Template } from '../core/head';
import { median } from '../core/math';
import { fitLight, Frame, Light, makeFrame, makePlate, pack } from '../photo/frame';
import { SEG, segment } from '../vision/models';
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
}
export const headOf = (s: Scan, tp: Template): Head => fitHead(tp, s.U, s.scale, s.skull);

const rest = () => new Promise((r) => setTimeout(r));
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Aus den Einzelbildern Kopf, Kameras, Licht und haarlose Fotos berechnen */
export async function buildScan(keys: Key[], tp: Template, onStep: (text: string, f: number) => void): Promise<Scan> {
  const open = (k: Key) => k.pic.get();
  const shots = keys.map((k) => ({ canvas: null as unknown as CanvasImageSource, w: k.w, h: k.h, lm: k.lm, turn: k.turn, role: k.role, f: k.f, cx: k.cx, cy: k.cy, key: k }) as Shot & { key: Key });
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
  const ok = shots.filter((s) => s.cam);
  for (let i = 0; i < ok.length; i++) {
    const s = ok[i], c = headCrop(s.cam!, s.w, s.h);
    onStep('Haare, Haut und Kleidung werden getrennt', 0.08 + (0.4 * i) / ok.length);
    s.mask = await segment(await open(s.key), c.x, c.y, c.s);
    let n = 0;
    for (let q = SEG * (SEG - 3); q < SEG * SEG; q++) if (s.mask.hair[q] > 128) n++;
    if (n > 12) s.low = await segment(await open(s.key), c.x, c.y + c.s * 0.35, c.s);
    await rest();
  }
  onStep('Kopfform wird berechnet', 0.5);
  await rest();
  const head = fitSkull(ok, tp, r.U, r.scale);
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
  for (const s of pick) { s.canvas = await open(s.key); lights.push(makeFrame(s, yawOf(s.cam!.R))); }
  const light = fitLight(lights, head), frames: Frame[] = [];
  lights.length = 0;
  for (let i = 0; i < ok.length; i++) {
    onStep('Fotos werden vorbereitet', 0.55 + (0.44 * i) / ok.length);
    await rest();
    const s = ok[i];
    s.canvas = await open(s.key);
    const f = makeFrame(s, yawOf(s.cam!.R));
    if (s.role !== 'hairline') makePlate(f, head, light);
    frames.push(await pack(f));
    s.canvas = null as unknown as CanvasImageSource;
    s.mask = s.low = undefined;
  }
  frames.sort((a, b) => a.yaw - b.yaw);
  onStep('Fertig', 1);
  const ys = frames.filter((f) => f.role === 'turn').map((f) => f.yaw);
  return { id: 's' + Date.now().toString(36), made: Date.now(), frames, light, U: r.U, scale: r.scale, iris: r.irisUsed, skull: head.skull, full: ys.some((y) => y > 150) && ys.some((y) => y < -150) };
}
