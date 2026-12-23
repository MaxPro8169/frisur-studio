import { camPos, project } from '../core/camera';
import { Head, skullPoint } from '../core/head';
import { clamp, dot, norm } from '../core/math';
import { FH, Frame, FW, HH, HW } from '../photo/frame';
import { Hairline, LINE_AZ, LINE_EL } from '../hair/params';

/** Mittelwert einer Halbbild-Karte an einem Kopfpunkt, gewichtet nach Blickwinkel; null = nirgends gut sichtbar */
export function sampleHead(frames: Frame[], head: Head, az: number, el: number, pick: (f: Frame, i: number) => number, minFace = 0.35): number | null {
  const { p, n } = skullPoint(head.R, az, el);
  let s = 0, W = 0;
  for (const f of frames) {
    const c = camPos(f.cam), v = dot(norm([c[0] - p[0], c[1] - p[1], c[2] - p[2]]), n);
    if (v < minFace) continue;
    const q = project(f.cam, p), x = q[0] / 2, y = q[1] / 2;
    if (x < 1 || y < 1 || x >= HW - 1 || y >= HH - 1 || q[0] > FW || q[1] > FH) continue;
    const w = v ** 4;
    s += w * pick(f, (y | 0) * HW + (x | 0));
    W += w;
  }
  return W > 0.02 ? s / W : null;
}

export interface LineResult {
  line: Hairline;
  /** Ansatz vorn wirklich gemessen (nicht von Pony verdeckt) */
  front: boolean;
  /** Stirnhöhe Braue → Ansatz in cm */
  forehead: number;
}

/** Haaransatz rundum aus den Haarmasken; Stirn bevorzugt aus dem Schritt mit zurückgestrichenen Haaren */
export function measureLine(frames: Frame[], head: Head): LineResult {
  const turn = frames.filter((f) => f.role === 'turn'), up = frames.filter((f) => f.role === 'hairline');
  const one = (sg: number, i: number): number | null => {
    const a = LINE_AZ[i], set = a <= 52 && up.length ? up : turn;
    let last: number | null = null, miss = 0, seen = false;
    for (let el = 72; el > -56; el -= 1.5) {
      const h = sampleHead(set, head, sg * a, el, (f, k) => f.hair[k] / 255);
      if (h === null) continue;
      if (h > 0.5) { last = el; miss = 0; seen = true; } else if (seen && ++miss > 3) break;
    }
    return last === null ? null : last - 0.75;
  };
  const line: Hairline = { l: [], r: [] };
  const f0 = one(1, 0), covered = f0 === null || f0 < 21;
  for (const [k, sg] of [['l', 1], ['r', -1]] as const)
    LINE_AZ.forEach((a, i) => {
      const d = LINE_EL[i];
      const m = one(sg, i);
      const frontal = a <= 52;
      if (m === null || (frontal && covered)) { line[k].push(d); return; }
      const lo = frontal ? 14 : a < 83 ? 13 : a < 108 ? 4 : 7, hi = frontal ? 26 : 9;
      line[k].push(clamp(m, d - lo, d + hi));
    });
  // Mitte gleich, leicht glätten
  line.l[0] = line.r[0] = (line.l[0] + line.r[0]) / 2;
  // Haare, die seitlich über die Stirn fallen, sind kein Ansatz
  if (!covered) for (const v of [line.l, line.r]) for (let i = 1; i < 6; i++) v[i] = Math.max(v[i], v[0] + LINE_EL[i] - LINE_EL[0] - (up.length ? 7 : 3));
  for (const v of [line.l, line.r]) {
    const c = [...v];
    for (let i = 1; i < 6; i++) v[i] = c[i] * 0.5 + (c[i - 1] + c[i + 1]) * 0.25;
  }
  const hp = skullPoint(head.R, 0, line.l[0]).p, brow = (head.lm[66 * 3 + 1] + head.lm[296 * 3 + 1]) / 2;
  return { line, front: !covered, forehead: Math.hypot(hp[1] - brow, hp[2] - head.lm[9 * 3 + 2]) };
}
