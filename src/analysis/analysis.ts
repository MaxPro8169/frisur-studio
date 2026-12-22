import { CANON_V } from '../data/canonical';
import { hairness, HeadModel, pixels, project, sample, SkinModel, skinModel, skinness, skullAt, skullNormal, ycc } from '../head/head';
import { Hairline, defaultHairline } from '../hair/hair';
import { clamp, distIdx, dot, getP, norm, V3 } from '../math';
import { Scan, View } from '../scan/reconstruct';

export type FaceShape = 'oval' | 'rund' | 'eckig' | 'herz' | 'laenglich' | 'diamant';
export const SHAPE_NAMES: Record<FaceShape, string> = {
  oval: 'Oval',
  rund: 'Rund',
  eckig: 'Eckig',
  herz: 'Herzförmig',
  laenglich: 'Länglich',
  diamant: 'Diamant',
};

export type HairType = 'glatt' | 'wellig' | 'lockig' | 'kraus';
export const HAIRTYPE_NAMES: Record<HairType, string> = { glatt: 'Glatt', wellig: 'Wellig', lockig: 'Lockig', kraus: 'Kraus / Afro' };

export interface Analysis {
  shape: { scores: Record<FaceShape, number>; top: FaceShape; second: FaceShape };
  ratios: { lengthToWidth: number; forehead: number; jaw: number; chin: number; jawAngle: number };
  measures: { faceLength: number; cheekWidth: number; foreheadWidth: number; jawWidth: number; foreheadHeight: number };
  hairline: Hairline;
  hairlineFound: boolean;
  hairlineNote: string;
  norwood: number; // 1..4 Schätzung
  hairColor: V3 | null;
  hairColorName: string;
  hairType: HairType;
  hairTypeConfidence: number;
  skin: V3 | null;
}

/* ------------------------------------------------------------------ Gesichtsform */

function faceMetrics(p: ArrayLike<number>, trichionY: number) {
  const cheekW = distIdx(p, 234, 454);
  const foreheadW = distIdx(p, 54, 284);
  const jawW = (distIdx(p, 172, 397) + distIdx(p, 58, 288)) / 2;
  const chinW = distIdx(p, 176, 400);
  const len = trichionY - p[152 * 3 + 1];
  const ang = (side: 0 | 1) => {
    const g = getP(p, side ? 288 : 58), e = getP(p, side ? 454 : 234), c = getP(p, 152);
    const a = norm([e[0] - g[0], e[1] - g[1], e[2] - g[2]]), b = norm([c[0] - g[0], c[1] - g[1], c[2] - g[2]]);
    return (Math.acos(clamp(dot(a, b), -1, 1)) * 180) / Math.PI;
  };
  return { cheekW, foreheadW, jawW, chinW, len, jawAngle: (ang(0) + ang(1)) / 2 };
}

const CANON_M = faceMetrics(CANON_V, 4.89 + 5.6);

export function faceShape(pts: ArrayLike<number>, trichionY: number) {
  const m = faceMetrics(pts, trichionY);
  const rl = m.len / m.cheekW / (CANON_M.len / CANON_M.cheekW);
  const rf = m.foreheadW / m.cheekW / (CANON_M.foreheadW / CANON_M.cheekW);
  const rj = m.jawW / m.cheekW / (CANON_M.jawW / CANON_M.cheekW);
  const rc = m.chinW / m.jawW / (CANON_M.chinW / CANON_M.jawW);
  const ang = CANON_M.jawAngle / m.jawAngle; // >1 kantiger
  const logit: Record<FaceShape, number> = {
    oval: 1.6 - 9 * Math.abs(rl - 1.02) - 8 * Math.abs(rj - 0.99) - 6 * Math.abs(rf - 1),
    rund: 12 * (0.97 - rl) + 8 * (rj - 0.99) - 10 * (ang - 1) - 0.4,
    eckig: 10 * (1.0 - rl) + 12 * (rj - 1.01) + 14 * (ang - 1.0) - 0.2,
    laenglich: 16 * (rl - 1.07),
    herz: 12 * (rf - 1.01) + 12 * (0.97 - rj) + 6 * (0.97 - rc) - 0.3,
    diamant: 12 * (0.97 - rf) + 10 * (0.97 - rj) - 0.4,
  };
  const keys = Object.keys(logit) as FaceShape[];
  const mx = Math.max(...keys.map((k) => logit[k]));
  let sum = 0;
  const sc = {} as Record<FaceShape, number>;
  for (const k of keys) sum += sc[k] = Math.exp((logit[k] - mx) * 0.7);
  for (const k of keys) sc[k] /= sum;
  const sorted = keys.slice().sort((a, b) => sc[b] - sc[a]);
  return {
    shape: { scores: sc, top: sorted[0], second: sorted[1] },
    ratios: { lengthToWidth: m.len / m.cheekW, forehead: m.foreheadW / m.cheekW, jaw: m.jawW / m.cheekW, chin: m.chinW / m.jawW, jawAngle: m.jawAngle },
    measures: { faceLength: m.len, cheekWidth: m.cheekW, foreheadWidth: m.foreheadW, jawWidth: m.jawW, foreheadHeight: 0 },
  };
}

/* ------------------------------------------------------------------ Haaransatz */

function bestViewFor(views: View[], p: V3, n: V3) {
  let best: View | null = null, bf = 0.35;
  for (const v of views) {
    const f = dot(n, v.camDir) * (v.label === 'Front' ? 1.15 : 1);
    if (f > bf) {
      bf = f;
      best = v;
    }
  }
  return best;
}

function colorAt(views: View[], p: V3, n: V3): V3 | null {
  const v = bestViewFor(views, p, n);
  if (!v) return null;
  const [x, y] = project(v, p);
  return sample(pixels(v.canvas), x, y, 2);
}

function meridian(hm: HeadModel, Adeg: number, th: number): { p: V3; n: V3 } {
  const ph = (Adeg * Math.PI) / 180, t = (th * Math.PI) / 180;
  const d: V3 = [Math.sin(t) * Math.sin(ph), Math.cos(t), Math.sin(t) * Math.cos(ph)];
  let p = skullAt(hm.skull, d);
  const fz = hm.face.at(p[0], p[1]);
  if (fz === fz && fz > p[2] && p[2] > fz - 3) p = [p[0], p[1], fz];
  return { p, n: skullNormal(hm.skull, p) };
}

/**
 * Haaransatz entlang eines Meridians suchen: von den Brauen nach oben laufen,
 * zuerst Haut (Stirn), dann der Übergang zu Haar.
 * Rückgabe: Höhe (cm) | NaN = Stirn verdeckt | Infinity = Haut bis oben | null = nicht auswertbar
 */
function hairlineAt(hm: HeadModel, views: View[], sm: SkinModel, Adeg: number): number | null {
  const ys: { y: number; s: number; h: number }[] = [];
  const twoClass = !!sm.hair && sm.sep >= 2.5;
  for (let th = 80; th >= 2; th -= 1.2) {
    const { p, n } = meridian(hm, Adeg, th);
    if (p[1] < hm.browY + 0.8) continue;
    const c = colorAt(views, p, n);
    if (!c) continue;
    const sk = skinness(sm, c);
    ys.push({ y: p[1], s: sk, h: twoClass ? hairness(sm, c) : 1 - sk });
  }
  if (ys.length < 6) return null;
  const firstSkin = ys.findIndex((q) => q.s > 0.5);
  if (firstSkin < 0 || ys[firstSkin].y > hm.browY + 3.5) return NaN; // Stirn verdeckt
  for (let i = firstSkin; i < ys.length - 3; i++) {
    const run = ys.slice(i, i + 3);
    if (run.every((q) => q.h > 0.5)) return ys[i].y;
    // Hintergrund (weder Haut noch Haar) vor dem Haar: Kopf endet hier → unsicher
    if (twoClass && run.every((q) => q.h < 0.2 && q.s < 0.2)) return ys[i].y > hm.browY + 7.5 ? Infinity : null;
  }
  return Infinity; // Haut bis ganz oben
}

/* ------------------------------------------------------------------ Haarfarbe und Struktur */

const COLOR_NAMES: { name: string; rgb: V3 }[] = [
  { name: 'Schwarz', rgb: [28, 24, 22] },
  { name: 'Dunkelbraun', rgb: [60, 42, 32] },
  { name: 'Mittelbraun', rgb: [98, 68, 46] },
  { name: 'Hellbraun', rgb: [140, 104, 72] },
  { name: 'Dunkelblond', rgb: [160, 128, 90] },
  { name: 'Blond', rgb: [205, 170, 115] },
  { name: 'Hellblond', rgb: [230, 205, 160] },
  { name: 'Rot / Kupfer', rgb: [150, 70, 38] },
  { name: 'Grau', rgb: [150, 148, 145] },
  { name: 'Weiß / Silber', rgb: [215, 213, 210] },
];

export function colorName(c: V3) {
  const lab = (q: V3) => ycc(q);
  let best = COLOR_NAMES[0], bd = 1e9;
  for (const k of COLOR_NAMES) {
    const a = lab(c), b = lab(k.rgb);
    const d = (a[0] - b[0]) ** 2 * 0.7 + (a[1] - b[1]) ** 2 * 2 + (a[2] - b[2]) ** 2 * 2;
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best.name;
}

function hairSamples(hm: HeadModel, views: View[], sm: SkinModel, hl: Hairline) {
  const out: { c: V3; v: View; x: number; y: number }[] = [];
  const push = (p: V3, n: V3) => {
    const v = bestViewFor(views, p, n);
    if (!v) return;
    const [x, y] = project(v, p);
    const c = sample(pixels(v.canvas), x, y, 1);
    if (c && (sm.hair && sm.sep >= 2.5 ? hairness(sm, c) > 0.5 : skinness(sm, c) < 0.15)) out.push({ c, v, x, y });
  };
  for (let A = -50; A <= 50; A += 5)
    for (let th = 60; th >= 4; th -= 2) {
      const { p, n } = meridian(hm, A, th);
      if (p[1] > hl.centerY + 0.5 && p[1] < hl.centerY + 4.5) push(p, n);
    }
  for (const A of [-95, -85, -75, 75, 85, 95])
    for (let th = 70; th >= 20; th -= 2) {
      const { p, n } = meridian(hm, A, th);
      if (p[1] > hm.ears[0].c[1] + 3.6 && p[1] < hm.ears[0].c[1] + 7) push(p, n);
    }
  return out;
}

function hairTexture(samples: { v: View; x: number; y: number }[]): { type: HairType; conf: number } {
  if (samples.length < 25) return { type: 'glatt', conf: 0 };
  // Strukturtensor in kleinen Fenstern um Haarpixel
  let cohSum = 0, wSum = 0, hfSum = 0;
  const byView = new Map<View, { x: number; y: number }[]>();
  for (const s of samples) {
    if (!byView.has(s.v)) byView.set(s.v, []);
    byView.get(s.v)!.push(s);
  }
  for (const [v, pts] of byView) {
    const px = pixels(v.canvas);
    const L = (x: number, y: number) => {
      const i = (y * px.W + x) * 4;
      return 0.299 * px.data[i] + 0.587 * px.data[i + 1] + 0.114 * px.data[i + 2];
    };
    for (const s of pts) {
      const cx = Math.round(s.x), cy = Math.round(s.y), R = 6;
      if (cx < R + 1 || cy < R + 1 || cx >= px.W - R - 1 || cy >= px.H - R - 1) continue;
      let jxx = 0, jyy = 0, jxy = 0, e = 0;
      for (let y = cy - R; y <= cy + R; y++)
        for (let x = cx - R; x <= cx + R; x++) {
          const gx = L(x + 1, y) - L(x - 1, y), gy = L(x, y + 1) - L(x, y - 1);
          jxx += gx * gx;
          jyy += gy * gy;
          jxy += gx * gy;
          e += Math.abs(4 * L(x, y) - L(x - 1, y) - L(x + 1, y) - L(x, y - 1) - L(x, y + 1));
        }
      const tr = jxx + jyy;
      if (tr < 200) continue;
      const coh = Math.sqrt((jxx - jyy) ** 2 + 4 * jxy * jxy) / tr;
      cohSum += coh * tr;
      wSum += tr;
      hfSum += e / ((2 * R + 1) ** 2);
    }
  }
  if (wSum === 0) return { type: 'glatt', conf: 0 };
  const coh = cohSum / wSum;
  const conf = clamp(samples.length / 200) * 0.75;
  const type: HairType = coh > 0.5 ? 'glatt' : coh > 0.36 ? 'wellig' : coh > 0.24 ? 'lockig' : 'kraus';
  void hfSum;
  return { type, conf };
}

/* ------------------------------------------------------------------ Gesamt */

export function analyze(hm: HeadModel, scan: Scan | null): Analysis {
  const hl = defaultHairline(hm);
  let found = false;
  let note = 'Kein Scan – Standard-Haaransatz.';
  let hairColor: V3 | null = null;
  let hairType: HairType = 'glatt';
  let conf = 0;
  const sm = scan ? skinModel(scan, hm) : null;
  if (scan && sm) {
    const views = scan.views;
    const c = [-4, 0, 4].map((a) => hairlineAt(hm, views, sm, a));
    const t = [-38, -33, 33, 38].map((a) => hairlineAt(hm, views, sm, a));
    const valid = (x: number | null): x is number => x !== null && isFinite(x);
    const cv = c.filter(valid);
    const fringe = cv.length > 0 && cv.sort((a, b) => a - b)[cv.length >> 1] < hm.browY + 3.6;
    if (fringe) {
      note = 'Deine Stirn ist im Scan von einem Pony verdeckt – Haaransatz geschätzt. Für ein genaues Ergebnis Haare aus der Stirn streichen und neu scannen.';
    } else if (cv.length) {
      hl.centerY = cv.sort((a, b) => a - b)[cv.length >> 1];
      found = true;
      const tv = t.filter(valid);
      if (tv.length) hl.recession = clamp(tv.reduce((a, b) => a + b, 0) / tv.length - hl.centerY - 0.1, 0, 4.5);
      note = 'Haaransatz aus dem Scan erkannt.';
    } else if (c.some((x) => x !== null && Number.isNaN(x))) {
      note = 'Stirn im Scan von Haaren verdeckt – Haaransatz geschätzt. Für ein genaues Ergebnis Haare aus der Stirn streichen und neu scannen.';
    } else if (c.some((x) => x === Infinity)) {
      hl.centerY = hm.browY + 8.5;
      hl.recession = 1.5;
      found = true;
      note = 'Sehr hoher Haaransatz bzw. wenig Haar am Oberkopf erkannt.';
    }
    const hs = hairSamples(hm, views, sm, hl);
    if (hs.length > 12) {
      const cs = hs.map((s) => s.c).sort((a, b) => ycc(a)[0] - ycc(b)[0]);
      const mid = cs.slice(Math.floor(cs.length * 0.25), Math.ceil(cs.length * 0.75));
      hairColor = [0, 1, 2].map((k) => mid.reduce((s, q) => s + q[k], 0) / mid.length) as V3;
      if (sm.hair && sm.sep >= 2.5) hairColor = [0, 1, 2].map((k) => (hairColor![k] + sm.hair!.rgb[k]) / 2) as V3;
      const tx = hairTexture(hs);
      hairType = tx.type;
      conf = tx.conf;
    }
  }
  // Rundum-Scan: Haaransatz wurde mit hochgestrichenen Haaren direkt gemessen
  const inf = scan?.info;
  if (inf) {
    const up = inf.hairUp && isFinite(inf.hairUp.fh) ? inf.hairUp : null;
    const nat = inf.hairNat && isFinite(inf.hairNat.fh) ? inf.hairNat : null;
    if (up) {
      hl.centerY = hm.browY + clamp(up.fh * inf.scale, 3, 11);
      hl.recession = clamp(up.rec * inf.scale, 0, 4.5);
      found = true;
      note = up.bald ? 'Sehr hoher Haaransatz bzw. wenig Haar am Oberkopf gemessen.' : 'Haaransatz gemessen (Haare aus der Stirn gestrichen).';
    } else if (nat && nat.fh > 3.8) {
      hl.centerY = hm.browY + clamp(nat.fh * inf.scale, 3, 11);
      hl.recession = clamp(nat.rec * inf.scale, 0, 4.5);
      found = true;
      note = 'Haaransatz aus der Frontaufnahme gemessen.';
    }
  }
  const fs = faceShape(hm.pts, hl.centerY);
  fs.measures.foreheadHeight = hl.centerY - hm.browY;
  const r = hl.recession;
  const norwood = r < 0.9 ? 1 : r < 1.9 ? 2 : r < 3.0 ? 3 : 4;
  return {
    ...fs,
    hairline: hl,
    hairlineFound: found,
    hairlineNote: note,
    norwood,
    hairColor,
    hairColorName: hairColor ? colorName(hairColor) : '–',
    hairType,
    hairTypeConfidence: conf,
    skin: sm ? sm.rgb : null,
  };
}
