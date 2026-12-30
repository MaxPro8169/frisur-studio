import { Cam, project, yawOf } from '../core/camera';
import { fitHead, Head, SkullParams, Template } from '../core/head';
import { median } from '../core/math';
import { FH, FW, Masks, SEG, sampleMask } from '../photo/base';
import { crop, findBox, fitLight, Frame, gainFor, Light, pack, place, probe, skinTone } from '../photo/frame';
import { Lab } from '../photo/lab';
import { segment, swapSegmenter } from '../vision/models';
import { Pic } from '../core/pic';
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
export const VERSION = 3;
export const headOf = (s: Scan, tp: Template): Head => fitHead(tp, s.U, s.scale, s.skull);

const rest = () => new Promise((r) => setTimeout(r));
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

type Item = Shot & { pic: Pic; detail?: number; box?: number[]; old?: boolean };
/** Text, Fortschritt 0..1 und, falls gerade fertig geworden, eine entwickelte Ansicht */
type Step = (text: string, f: number, frame?: Frame) => void;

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
  const shots = o.frames.map((f) => ({ canvas: null as unknown as CanvasImageSource, w: FW, h: FH, lm: Math.abs(f.yaw) < 64 ? seen : null, turn: f.yaw, role: f.role, cam: { ...f.cam, t: [...f.cam.t] }, pic: f.raw ?? f.photo, detail: f.detail, box: f.box, old: true }) as Item);
  return { ...(await finish(shots, tp, o.U, o.scale, o.iris, onStep)), id: o.id + 'r', made: o.made };
}

async function finish(all: Item[], tp: Template, U: Float32Array, scale: number, iris: boolean, onStep: Step): Promise<Scan> {
  // Ansichten mit Gesicht zuerst: aus ihnen entstehen Kopfform und Licht. Der Rest wird danach nebenher entwickelt.
  const face = all.filter((s) => s.lm), rear = all.filter((s) => !s.lm), total = all.length;
  let count = 0, ready = 0;
  const step = (t: string, f?: Frame) => onStep(t, Math.min(0.98, 0.04 + 0.62 * (count / total) + 0.32 * (ready / total)), f);
  const mask = async (s: Item) => {
    const c = headCrop(s.cam!, s.w, s.h), im = await s.pic.get();
    s.mask = await segment(im, c.x, c.y, c.s);
    s.low = await segment(im, c.x - c.s * 0.26, c.y - c.s * 0.02, c.s * 1.52);
    count++;
    step('Haare, Haut und Kleidung werden getrennt');
    await rest();
  };
  for (const s of face) await mask(s);
  // Selbstprüfung: ohne Haut im Gesicht sind die Masken wertlos → anderer Rechenweg
  const seen = face.filter((s) => Math.abs(yawOf(s.cam!.R)) < 45), bad = () => seen.filter((s) => !faceSkin(s)).length;
  if (seen.length && bad() > seen.length * 0.3) {
    await swapSegmenter();
    count = 0;
    for (const s of face) await mask(s);
    if (bad() > seen.length * 0.5) throw new Error('Masken leer');
  }
  /** misslungene Bilder und Bilder mit Händen am Kopf */
  const poor = (s: Item) => s.role === 'turn' && ((!!s.lm && Math.abs(yawOf(s.cam!.R)) < 45 && !faceSkin(s)) || armArea(s.mask!, s.cam!) > 14);
  const weak = new Set(face.filter(poor)), sound = face.filter((s) => !weak.has(s)), base = sound.some((s) => s.role === 'turn') ? sound : face;
  const head = fitSkull(base, tp, U, scale);
  // Haardicke seitlich/oben aus den Gesichtsansichten → Lage der übrigen Ansichten
  const side: number[] = [], top: number[] = [];
  for (const s of base) {
    if (s.role !== 'turn') continue;
    const a = silhouette(s), o = skullOutline(head, s.cam!), k = s.cam!.f / s.cam!.t[2];
    if (!a) continue;
    if (Math.abs(yawOf(s.cam!.R)) < 25) side.push((a.r - a.l - o.r + o.l) / k / 2);
    top.push((o.top - a.top) / k);
  }
  const t = { side: Math.max(0.2, median(side)), top: Math.max(0.2, median(top)) };

  const look = async (s: Item) => { s.canvas = await s.pic.get(); return probe(s, head); };
  const pick = base.filter((s) => s.role === 'turn').filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 10)) === 0).slice(0, 12), seenBy = new Map<Item, Awaited<ReturnType<typeof look>>>();
  for (const s of pick) seenBy.set(s, await look(s));
  const light = fitLight([...seenBy.values()]), front = [...seenBy.values()].map((p) => skinTone(p, light)).filter((v) => !!v), goal = front.length ? [0, 1, 2].map((k) => median(front.map((v) => v[k]))) : light.skin;

  const lab = new Lab(head), jobs = new Set<Promise<void>>(), out: { s: Item; f: Frame }[] = [], gains: { y: number; g: number[] }[] = [];
  /** Ausschneiden und angleichen hier, das Rechnen auf den anderen Kernen */
  const send = async (s: Item) => {
    const p = seenBy.get(s) ?? (await look(s)), y = yawOf(s.cam!.R), tone = skinTone(p, light);
    s.canvas = await s.pic.get();
    let g = [1, 1, 1];
    if (tone) { g = gainFor(tone, goal, p.rows.length); gains.push({ y, g }); }
    else if (gains.length) g = gains.reduce((a, b) => (Math.abs(wrap(b.y - y)) < Math.abs(wrap(a.y - y)) ? b : a)).g;
    const c = crop(s), at = place(s), d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, FW, FH), box = s.box ?? (s.old ? findBox(d.data) : at.box);
    const raw = s.old ? s.pic : await Pic.from(c, 0.9), detail = s.detail ?? 21.5 / at.k;
    // höchstens vier Bilder gleichzeitig im Speicher
    while (jobs.size > 3) await Promise.race(jobs).catch(() => undefined);
    const job = (async () => {
      const r = await lab.run({ rgba: d.data, box, cam: at.cam, k: at.k, ox: at.ox, oy: at.oy, mask: s.mask!, low: s.low, gain: g, light, plate: s.role !== 'hairline' });
      const f: Frame = { ...(await pack(r, c)), cam: at.cam, raw, box, yaw: y, role: s.role, detail };
      // Safari gibt Leinwände sonst zu spät frei und liefert dann leere Bilder
      c.width = c.height = 0;
      s.canvas = null as unknown as CanvasImageSource;
      out.push({ s, f });
      ready++;
      step(count < total ? 'Haare, Haut und Kleidung werden getrennt' : 'Fotos werden entwickelt', f);
    })();
    jobs.add(job);
    // ein einzelnes misslungenes Bild darf fehlen
    void job.catch((e) => console.error(e)).then(() => jobs.delete(job));
    await rest();
  };
  try {
    for (const s of [...face].sort((a, b) => Math.abs(yawOf(a.cam!.R)) - Math.abs(yawOf(b.cam!.R)))) await send(s);
    // von den Seiten nach hinten: so ist der Belichtungsausgleich des Nachbarn schon bekannt
    for (const s of rear.sort((a, b) => Math.abs(yawOf(a.cam!.R)) - Math.abs(yawOf(b.cam!.R)))) {
      await mask(s);
      snapBack(s, head, t);
      if (poor(s)) weak.add(s);
      await send(s);
    }
    await Promise.allSettled(jobs);
    if (!out.some((o) => o.s.role === 'turn')) throw new Error('Fotos ließen sich nicht entwickeln');
  } finally { lab.close(); }
  // Schwache Bilder weglassen, wenn es daneben ein gutes gibt
  const fine = out.filter((o) => o.s.role === 'turn' && !weak.has(o.s)).map((o) => o.f.yaw);
  const frames = out.filter((o) => !weak.has(o.s) || !fine.some((y) => Math.abs(wrap(y - o.f.yaw)) < 24)).map((o) => o.f).sort((a, b) => a.yaw - b.yaw);
  onStep('Fertig', 1);
  const ys = frames.filter((f) => f.role === 'turn').map((f) => f.yaw);
  return { id: 's' + Date.now().toString(36), made: Date.now(), frames, light, U, scale, iris, skull: head.skull, full: ys.some((y) => y > 150) && ys.some((y) => y < -150), v: VERSION };
}
