import { camPos, project } from '../core/camera';
import { Head, skullPoint } from '../core/head';
import { clamp, dot, median, norm, quantile, smooth, toLin, V3 } from '../core/math';
import { toCanvas } from '../core/pic';
import { Hairline, LINE_EL } from '../hair/params';
import type { Shape, Style } from '../hair/styles';
import { FH, Frame, FW, HH, HW } from '../photo/frame';
import type { LineResult } from './hairline';

export interface FaceFacts { shape: Shape; length: number; cheek: number; jaw: number; brow: number; forehead: number; head: number; width: number; depth: number }
export type Curl = 'glatt' | 'wellig' | 'lockig' | 'kraus';
export interface HairFacts {
  /** mittlere Haarfarbe linear */
  color: V3;
  colorName: string;
  curl: number;
  type: Curl;
  /** Vertrauen in die Struktur-Messung 0..1 */
  sure: number;
  /** geschätzte Längen in cm */
  top: number; front: number; side: number; back: number;
  long: number;
  fringe: boolean;
  recede: number;
  bald: boolean;
  /** Beispielkopf: Längen nicht bewerten */
  demo?: boolean;
  patch: HTMLCanvasElement | null;
  text: string;
}

export function faceFacts(head: Head, line: LineResult): FaceFacts {
  const L = head.lm, p = (i: number): V3 => [L[i * 3], L[i * 3 + 1], L[i * 3 + 2]], w = (a: number, b: number) => Math.abs(p(a)[0] - p(b)[0]);
  const hl = skullPoint(head.R, 0, line.line.l[0]).p, length = hl[1] - p(152)[1];
  const cheek = w(234, 454), jaw = w(172, 397), brow = w(54, 284);
  const r = length / cheek, j = jaw / cheek, b = brow / cheek;
  let shape: Shape;
  if (r > 1.42) shape = 'länglich';
  else if (j > 0.82 && r < 1.34) shape = 'eckig';
  else if (r < 1.2) shape = 'rund';
  else if (b - j > 0.02 && j < 0.755) shape = 'herz';
  else if (j < 0.77 && b < 0.78) shape = 'diamant';
  else shape = 'oval';
  // Kopfumfang auf Stirnhöhe
  let c = 0, prev: V3 | null = null, x0 = 0, x1 = 0, z0 = 0, z1 = 0;
  for (let a = 0; a <= 360; a += 5) {
    const q = skullPoint(head.R, a > 180 ? a - 360 : a, 8).p;
    if (prev) c += Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]);
    prev = q; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[2]); z1 = Math.max(z1, q[2]);
  }
  return { shape, length, cheek, jaw, brow, forehead: line.forehead, head: c, width: x1 - x0, depth: z1 - z0 };
}

/** Haardicke über der Kopfhaut an Stellen, die gerade am Umriss liegen */
function thickness(frames: Frame[], head: Head, az: number, el: number): number | null {
  const { p, n } = skullPoint(head.R, az, el), o: number[] = [];
  for (const f of frames) {
    const c = camPos(f.cam), v = Math.abs(dot(norm([c[0] - p[0], c[1] - p[1], c[2] - p[2]]), n));
    if (v > 0.3) continue;
    let t = -0.6, seen = false;
    for (let s = -0.6; s < 14; s += 0.2) {
      const q = project(f.cam, [p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s]), x = q[0] >> 1, y = q[1] >> 1;
      if (x < 0 || y < 0 || x >= HW || y >= HH) break;
      if (f.hair[y * HW + x] > 127) { t = s; seen = true; } else if (seen || s > 1) break;
    }
    if (seen) o.push(t);
  }
  return o.length ? median(o) : null;
}

const NAMES: [string, number][] = [['Schwarz', 0.0125], ['Dunkelbraun', 0.032], ['Mittelbraun', 0.075], ['Hellbraun', 0.135], ['Dunkelblond', 0.23], ['Blond', 0.42], ['Hellblond', 9]];

export async function hairFacts(frames: Frame[], head: Head, line: LineResult): Promise<HairFacts> {
  const turn = frames.filter((f) => f.role === 'turn');
  const th = (pts: [number, number][]) => { const v = pts.map(([a, e]) => thickness(turn, head, a, e)).filter((x): x is number => x !== null); return v.length ? Math.max(0, median(v)) : 0; };
  const tTop = th([[0, 80], [90, 72], [-90, 72], [180, 78]]), tUp = th([[90, 24], [-90, 24], [80, 26], [-80, 26]]), tSide = Math.min(tUp, th([[95, 9], [-95, 9]]) || 99, th([[102, 1], [-102, 1]]) || 99), tBack = Math.min(...[18, 5, -8, -20].map((e) => th([[180, e], [165, e], [-165, e]]) || 99)), tFront = th([[0, 58], [20, 58], [-20, 58]]);
  // Farbe + Struktur aus den schärfsten Haarflächen
  const px: number[][] = [], bends: number[] = [], conf: number[] = [];
  let patch: HTMLCanvasElement | null = null, bestE = 0, area = 0;
  const order = [...turn].sort((a, b) => b.detail - a.detail), use = order.filter((_, i) => i % Math.max(1, Math.floor(order.length / 9)) === 0).slice(0, 9);
  let down = 0;
  for (const f of use) {
    const c = toCanvas(await f.photo.get()), g = c.getContext('2d', { willReadFrequently: true })!, d = g.getImageData(0, 0, FW, FH).data;
    let n = 0;
    for (let i = 0; i < HW * HH; i += 23) if (f.hair[i] > 235 && [-5, 5, -5 * HW, 5 * HW].every((o) => f.hair[i + o] > 225)) {
      n++;
      const k = ((i / HW) | 0) * 2 * FW * 4 + (i % HW) * 8;
      px.push([toLin(d[k] / 255), toLin(d[k + 1] / 255), toLin(d[k + 2] / 255)]);
    }
    area += n / use.length;
    const st = structure(d, f);
    if (st) { bends.push(st.bend); conf.push(st.sure); if (st.energy > bestE) { bestE = st.energy; patch = cutPatch(c, st.x, st.y); } }
    // Reicht Haar unter das Kinn?
    const k = f.cam.f / f.cam.t[2], chin = project(f.cam, [0, head.lm[152 * 3 + 1], 4])[1];
    for (let y = 0; y < HH; y += 3) { let m = 0; for (let x = 0; x < HW; x += 2) if (f.hair[y * HW + x] > 150) m++; if (m > 5) down = Math.max(down, (y * 2 - chin) / k); }
  }
  const bald = area < 130;
  const lum = px.map((c) => c[0] * 0.25 + c[1] * 0.65 + c[2] * 0.1), q0 = quantile(lum, 0.1), q1 = quantile(lum, 0.7);
  const mid = px.filter((_, i) => lum[i] >= q0 && lum[i] <= q1);
  const color: V3 = mid.length > 20 ? [0, 1, 2].map((k) => mid.reduce((a, c) => a + c[k], 0) / mid.length) as V3 : [0.035, 0.022, 0.014];
  const L = color[0] * 0.25 + color[1] * 0.65 + color[2] * 0.1, rg = color[0] / Math.max(color[1], 1e-4);
  const colorName = rg > 2.5 && L > 0.03 ? 'Rötlich' : rg < 1.18 && L > 0.1 ? 'Grau' : NAMES.find((q) => L < q[1])![0];
  const curl = bends.length ? clamp((quantile(bends, 0.3) - BEND0) / BENDK) : 0;
  const type: Curl = curl < 0.2 ? 'glatt' : curl < 0.48 ? 'wellig' : curl < 0.85 ? 'lockig' : 'kraus';
  // Dicke → Länge: kurzes Haar steht ab, längeres legt sich
  const len = (t: number, k: number) => (t < 1 ? t * 1.25 : 1.25 + (t - 1) * k);
  const long = Math.max(0, down);
  // Deckhaar, das über kürzere Seiten hängt, muss länger sein, als die Höhe allein verrät
  const over = clamp(tUp - tSide, 0, 3);
  const fringe = !line.front || frames.some((f) => f.role === 'hairline') && frontCover(turn, head, line.line);
  const top = long > 2 ? 24 + long : clamp(Math.max(len(tTop, 3.2), over > 0.7 ? 6 + over * 2 : 0), 0.3, 45), side = long > 2 ? 18 + long : clamp(len(tSide, 2.6), 0.2, 20), back = long > 2 ? 18 + long : clamp(len(Math.min(tBack, 12), 2.6), 0.2, 20);
  const corner = (line.line.l[3] + line.line.r[3] + line.line.l[4] + line.line.r[4]) / 4 - line.line.l[0], normal = (LINE_EL[3] + LINE_EL[4]) / 2 - LINE_EL[0];
  const recede = clamp((corner - normal) / 14);
  const h: HairFacts = { color, colorName, curl, type, sure: conf.length && (top > 1.6 || side > 1.6) ? median(conf) : 0, top, front: long > 2 && !fringe ? 24 + long : clamp(Math.max(len(tFront, 3), fringe ? 6 : 0), 0.3, 45), side, back, long, fringe, recede, bald, patch, text: '' };
  h.text = bald ? 'Sehr kurz oder keine Haare' : long > 2 ? `Lange Haare, etwa ${Math.round(long)} cm unter Kinnhöhe` : side > 7 && top > 7 ? 'Mittellang' : top > 5 && top > side * 1.8 ? 'Deckhaar lang, Seiten kurz' : side < 1.4 && top > 2.5 ? 'Oben länger, Seiten kurz' : top < 1.6 ? 'Rundum sehr kurz' : 'Kurzhaarschnitt';
  return h;
}

function frontCover(frames: Frame[], head: Head, line: Hairline): boolean {
  // liegt offen getragenes Haar deutlich unter dem gemessenen Ansatz?
  const f = frames.reduce((a, b) => (Math.abs(b.yaw) < Math.abs(a.yaw) ? b : a)), at = (el: number) => { const q = project(f.cam, skullPoint(head.R, 0, el).p); return f.hair[(q[1] >> 1) * HW + (q[0] >> 1)] / 255; };
  return at(line.l[0] - 9) > 0.5;
}

/** Biegung der Haare: wie stark ändert sich die Strähnenrichtung auf kurzer Strecke? (Strukturtensor) */
export const BEND0 = 9;
export const BENDK = 16;
export function structure(d: Uint8ClampedArray, f: Frame): { bend: number; sure: number; energy: number; x: number; y: number } | null {
  const w = HW, h = HH, L = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * 2 * FW + x * 2) * 4; L[y * w + x] = (d[i + 1] + d[i + 5] + d[i + FW * 4 + 1] + d[i + FW * 4 + 5]) / 4; }
  const C = 11, cw = (w / C) | 0, ch = (h / C) | 0, A = new Float32Array(cw * ch), S = new Float32Array(cw * ch), E = new Float32Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    let xx = 0, yy = 0, xy = 0, ok = 0;
    for (let y = cy * C; y < (cy + 1) * C; y++) for (let x = cx * C; x < (cx + 1) * C; x++) {
      if (x < 1 || y < 1 || x > w - 2 || y > h - 2 || f.hair[y * w + x] < 225) continue;
      const i = y * w + x, gx = L[i + 1] - L[i - 1], gy = L[i + w] - L[i - w];
      xx += gx * gx; yy += gy * gy; xy += gx * gy; ok++;
    }
    const k = cy * cw + cx;
    if (ok < C * C * 0.85) { S[k] = -1; continue; }
    A[k] = 0.5 * Math.atan2(2 * xy, xx - yy);
    S[k] = Math.hypot(xx - yy, 2 * xy) / (xx + yy + 1e-3);
    E[k] = (xx + yy) / ok;
  }
  let diff = 0, wsum = 0, pairs = 0;
  let bx = -1, by = 0, be = 0;
  for (let y = 0; y < ch - 1; y++) for (let x = 0; x < cw - 1; x++) {
    const k = y * cw + x;
    if (S[k] < 0) continue;
    for (const q of [k + 1, k + cw]) if (S[q] > 0 && E[k] > 6 && E[q] > 6) { let a = Math.abs(A[k] - A[q]) * 57.3; if (a > 90) a = 180 - a; diff += a * S[k] * S[q]; wsum += S[k] * S[q]; pairs++; }
    // schärfste zusammenhängende Haarfläche für die Lupe
    if (y + 6 < ch && x + 6 < cw) { let e = 0; for (let j = 0; j < 6 && e >= 0; j += 2) for (let i = 0; i < 6; i += 2) { const r = k + j * cw + i; if (S[r] < 0) { e = -1; break; } e += E[r]; } if (e > be) { be = e; bx = x * C * 2; by = y * C * 2; } }
  }
  if (pairs < 24 || bx < 0) return null;
  return { bend: diff / Math.max(wsum, 1e-3), sure: clamp(pairs / 60) * clamp((f.detail - 10) / 8), energy: be * f.detail, x: bx, y: by };
}
const PATCH = 132;
function cutPatch(c: HTMLCanvasElement, x: number, y: number): HTMLCanvasElement {
  const o = document.createElement('canvas');
  o.width = o.height = PATCH;
  o.getContext('2d')!.drawImage(c, x, y, PATCH, PATCH, 0, 0, PATCH, PATCH);
  return o;
}

export interface Verdict { score: number; label: 'passt' | 'geht' | 'eher nicht'; pro: string[]; con: string[] }
const SHAPE: Record<Shape, string> = { oval: 'ovalen', rund: 'runden', eckig: 'markanten', länglich: 'länglichen', herz: 'herzförmigen', diamant: 'diamantförmigen' };

/** Wie gut passt eine Frisur zu Gesicht, Ansatz und Haarstruktur? */
export function judge(s: Style, f: FaceFacts, h: HairFacts): Verdict {
  const pro: string[] = [], con: string[] = [];
  let v = 58;
  const k = s.fit[f.shape] ?? 0, sh = SHAPE[f.shape];
  v += k * 7;
  if (k >= 2) pro.push(`Steht einem ${sh} Gesicht besonders gut`);
  else if (k === 1) pro.push(`Harmoniert mit deinem ${sh} Gesicht`);
  else if (k < 0) con.push(f.shape === 'länglich' ? 'Lässt dein längliches Gesicht noch länger wirken' : f.shape === 'rund' ? 'Lässt dein rundes Gesicht breiter wirken' : `Betont bei einem ${sh} Gesicht die falschen Stellen`);
  // Proportion mit Frisur: Höhe streckt, Fülle seitlich und Pony verkürzen. Als ausgewogen gilt hier etwa 1,36
  const up = s.p.vol * (0.45 + 0.55 * s.p.quiff), wide = s.p.volSide * 0.8 + (s.p.side > 5 ? 0.7 : s.p.side < 1 || (s.p.fade !== 'none' && !s.p.fade.startsWith('taper')) ? -0.25 : 0);
  const plain = f.length / f.cheek, ratio = (f.length * (s.brow === -1 ? 0.92 : 1) + up) / (f.cheek + wide), off = Math.abs(ratio - 1.36), gain = Math.abs(plain - 1.36) - off;
  v += clamp(14 - off * 95, -12, 14);
  if (gain > 0.05) pro.push(ratio > plain ? 'Streckt dein Gesicht auf ausgewogene Proportionen' : 'Nimmt deinem Gesicht optisch Länge');
  else if (off > 0.2 && gain < -0.05) con.push(ratio > 1.36 ? 'Macht dein Gesicht optisch sehr lang' : 'Macht dein Gesicht optisch breit');
  const high = smooth(6, 7.6, f.forehead), low = 1 - smooth(4.2, 5.4, f.forehead);
  if (s.brow === -1) { v += high * 12 - low * 8; if (high > 0.4) pro.push('Der Pony gleicht deine hohe Stirn aus'); if (low > 0.5) con.push('Bei deiner eher niedrigen Stirn wirkt ein Pony schnell gedrungen'); }
  if (s.brow === 1) { v += low * 9 - high * 10; if (high > 0.5) con.push('Zeigt deine hohe Stirn komplett'); if (low > 0.4) pro.push('Offene Stirn streckt dein Gesicht'); }
  if (h.recede > 0.35) {
    if (s.brow === 1 && s.p.front > 4) { v -= h.recede * 16; con.push('Zurückgekämmt fallen Geheimratsecken auf'); }
    else if (s.brow === -1 || s.p.top < 1.5) { v += h.recede * 10; pro.push('Kaschiert Geheimratsecken'); }
  }
  if (!h.bald && h.sure > 0.1) {
    const [a, b] = s.curl, d = h.curl < a ? a - h.curl : h.curl > b ? h.curl - b : 0;
    if (!d) { v += 9; pro.push(`Fällt mit ${h.type === 'glatt' ? 'glattem' : h.type + 'em'} Haar von selbst richtig`); }
    else {
      v -= Math.min(24, d * 55);
      con.push(h.curl < a ? (s.own ? 'Braucht bei dir eine Dauerwelle' : 'Braucht mehr Struktur, z. B. Salzspray') : 'Dein Haar muss dafür geglättet oder stark gestylt werden');
    }
  }
  const need = Math.max(s.p.top - Math.max(h.top, h.front) - 1, s.p.side > 3 ? s.p.side - h.side - 1 : 0, s.p.back > 5 ? s.p.back - h.back - 1 : 0);
  if (h.demo) { /* keine echten Haare */ } else if (need > 1.5) { const m = Math.ceil(need / 1.25); v -= Math.min(10, m * 0.5); con.push(m > 1 ? `Haare müssen noch etwa ${m} Monate wachsen` : 'Haare müssen noch kurz wachsen'); } else pro.push('Länge reicht heute schon');
  if (s.care === 1) { v += 2; pro.push('Kaum Aufwand am Morgen'); } else if (s.care === 3) con.push('Braucht täglich Styling');
  const score = Math.round(clamp(v, 12, 98));
  return { score, label: score >= 74 ? 'passt' : score >= 55 ? 'geht' : 'eher nicht', pro, con };
}
