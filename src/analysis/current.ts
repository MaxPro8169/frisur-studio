import type { HairParams, Hairline, Fade, Flow, Part } from '../hair/hair';
import { defaultHairline } from '../hair/hair';
import type { HeadModel } from '../head/head';
import { clamp, V3 } from '../math';
import { HullData, hullGrid, hullR, NPHI, NTH, skullR, TH_MAX, TEX_H, TEX_W } from '../scan/hull';
import type { HairlineMeasure } from '../scan/turntable';
import { DEFAULTS, STYLES, Style } from '../styles/catalog';

/*
 * Aktuelle Frisur aus dem 3D-Scan ablesen:
 * Haardicke = Abstand Hülle (Haar-Außenseite) – Schädel. Daraus Längen je Zone,
 * Fade (Dicke nimmt nach unten ab, Haut sichtbar), Pony (Stirn im natürlichen Zustand verdeckt),
 * Haaransatz rundherum (Haar/Haut-Grenze auf der Hülle).
 */

export interface CurrentHair {
  params: HairParams;
  hairline: Hairline;
  similar: Style | null;
  notes: string[];
  thickness: { top: number; front: number; sides: number; back: number; sideLow: number };
  colorRGB: V3 | null;
}

const rad = (d: number) => (d * Math.PI) / 180;
const dirAT = (Adeg: number, thDeg: number): V3 => {
  const t = rad(thDeg), a = rad(Adeg);
  return [Math.sin(t) * Math.sin(a), Math.cos(t), Math.sin(t) * Math.cos(a)];
};
const median = (a: number[]) => {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[s.length >> 1];
};
const q = (a: number[], f: number) => {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * f))];
};

/** Dicke → typische Haarlänge (liegendes Haar ist flacher als lang) */
export function lenFromThickness(t: number) {
  if (t <= 0.25) return Math.max(0.05, t * 1.0);
  if (t <= 1.0) return t * 1.25;
  return 1.25 + (t - 1.0) * 2.3;
}

export function estimateCurrent(hm: HeadModel, h: HullData, hairUp: HairlineMeasure | null, hairNat: HairlineMeasure | null, scale: number): CurrentHair {
  const sk = hm.skull;
  const c = h.c;
  const notes: string[] = [];
  const thick = (d: V3) => hullR(h, d) - skullR(sk, c, d);
  const hairAt = (d: V3) => hullGrid(h, h.hairP, d);
  const seenAt = (d: V3) => hullGrid(h, h.seen, d);
  const yAt = (d: V3) => c[1] + d[1] * hullR(h, d);
  const earTop = hm.ears[0].c[1] + hm.ears[0].h / 2;
  const earBot = hm.ears[0].c[1] - hm.ears[0].h / 2;

  const zone = (As: [number, number], ths: [number, number], filt?: (y: number) => boolean) => {
    const t: number[] = [], hp: number[] = [];
    for (let A = As[0]; A <= As[1]; A += 6)
      for (const sg of A === 0 || A === 180 ? [1] : [1, -1])
        for (let th = ths[0]; th <= ths[1]; th += 4) {
          const d = dirAT(sg * A, th);
          if (seenAt(d) < 0.4) continue;
          if (filt && !filt(yAt(d))) continue;
          hp.push(hairAt(d));
          t.push(Math.max(0, thick(d)));
        }
    return { t, hp, hair: median(hp), tm: median(t.filter((_, i) => hp[i] > 0.45)) };
  };

  // Haaransatz rundherum aus der Haar-/Hautkarte
  const hl = defaultHairline(hm);
  const browY = hm.browY;
  if (hairUp && isFinite(hairUp.fh)) {
    hl.centerY = browY + clamp(hairUp.fh * scale, 3, 11);
    hl.recession = clamp(hairUp.rec * scale, 0, 4.5);
    if (hairUp.bald) notes.push('Sehr hoher Haaransatz / wenig Haar am Oberkopf erkannt.');
  } else if (hairNat && isFinite(hairNat.fh) && hairNat.fh > 3.8) {
    hl.centerY = browY + clamp(hairNat.fh * scale, 3, 11);
    hl.recession = clamp(hairNat.rec * scale, 0, 4.5);
  }
  const profile: number[] = [];
  for (let A = 0; A <= 180; A += 10) {
    const ys: number[] = [];
    for (const sg of A === 0 || A === 180 ? [1] : [1, -1]) {
      let last = NaN;
      let miss = 0;
      for (let th = 4; th <= (TH_MAX * 180) / Math.PI; th += 2) {
        const d = dirAT(sg * A, th);
        if (seenAt(d) < 0.3) continue;
        const hp = hairAt(d);
        if (hp > 0.5) {
          last = yAt(d);
          miss = 0;
        } else if (!isNaN(last) && ++miss >= 2) break;
      }
      if (!isNaN(last)) ys.push(last);
    }
    profile.push(ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : NaN);
  }
  // Seiten/Nacken aus der Karte übernehmen (vorne bestimmt der Haaransatz-Schritt)
  const sb = median([profile[7], profile[8]].filter(isFinite));
  if (isFinite(sb)) hl.sideburnY = clamp(sb, earBot - 0.5, earTop + 1.5);
  const napeB = median([profile[16], profile[17], profile[18]].filter(isFinite));
  if (isFinite(napeB)) hl.napeY = clamp(napeB, earBot - 6, earTop - 1);
  hl.profile = profile.map((v) => (isFinite(v) ? v : NaN));

  // Dicken je Zone
  const ridge = earTop + 4.2;
  const top = zone([0, 180], [4, 28]);
  const front = zone([0, 24], [34, 56]);
  const sides = zone([78, 102], [60, 100], (y) => y > earTop + 0.4 && y < ridge);
  const sideLow = zone([96, 125], [80, 120], (y) => y > earTop - 1.4 && y < earTop + 1.0);
  const back = zone([150, 180], [60, 110], (y) => y > earTop + 0.5 && y < ridge + 1);
  const nape = zone([140, 180], [100, 140], (y) => y < earTop - 0.5);

  const L = (z: { tm: number }, fb: number) => (isFinite(z.tm) ? lenFromThickness(z.tm) : fb);
  const p: HairParams = { ...DEFAULTS };
  p.top = clamp(L(top, 5), 0.1, 30);
  p.front = clamp(L(front, p.top), 0.1, 30);
  p.sides = clamp(L(sides, 1.5), 0.05, 30);
  p.back = clamp(L(back, p.sides), 0.05, 30);

  // Lange Haare: wie weit hängt Haar unter die Ohren?
  const lows: number[] = [];
  for (let A = 60; A <= 180; A += 6)
    for (const sg of [1, -1])
      for (let th = 95; th <= (TH_MAX * 180) / Math.PI; th += 3) {
        const d = dirAT(sg * A, th);
        if (seenAt(d) < 0.4) continue;
        if (hairAt(d) > 0.6) lows.push(yAt(d));
      }
  const lowY = q(lows, 0.1);
  if (isFinite(lowY) && lowY < earBot - 1) {
    const hang = earTop + 2 - lowY;
    p.sides = Math.max(p.sides, hang * 1.05);
    p.back = Math.max(p.back, hang * 1.12);
    p.top = Math.max(p.top, Math.min(hang, 20) * 0.8);
    p.front = Math.max(p.front, p.top * 0.9);
    notes.push('Lange Haare erkannt (über die Ohren / bis in den Nacken).');
  }

  // Fade / Undercut
  const tLow = isFinite(median(sideLow.t)) ? median(sideLow.t) : 0.5;
  const hpLow = isFinite(sideLow.hair) ? sideLow.hair : 0.6;
  const tSide = isFinite(sides.tm) ? sides.tm : tLow;
  let fade: Fade = 'none';
  let fadeBottom = 0;
  if (hpLow < 0.4 || (tLow < 0.45 && tSide > tLow + 0.45)) {
    // Höhe des Übergangs suchen
    let yHalf = NaN;
    for (let y = earTop - 1; y < ridge + 1; y += 0.3) {
      const ts: number[] = [];
      for (const A of [100, 110, 120])
        for (const sg of [1, -1])
          for (let th = 50; th < 125; th += 3) {
            const d = dirAT(sg * A, th);
            const yy = yAt(d);
            if (Math.abs(yy - y) < 0.35 && seenAt(d) > 0.4) ts.push(thick(d));
          }
      if (ts.length && median(ts) >= Math.max(0.35, 0.6 * tSide)) {
        yHalf = y;
        break;
      }
    }
    const hgt = isFinite(yHalf) ? yHalf - earTop : 2;
    const sharpEdge = tSide > 1.2 && hgt > 2.5 && tLow < 0.25;
    fade = sharpEdge ? 'undercut' : hgt < 1.0 ? 'low' : hgt < 2.8 ? 'mid' : 'high';
    fadeBottom = hpLow < 0.4 ? 0 : clamp(tLow, 0, 1.2);
    if (fade !== 'undercut' && p.sides > 2.5 && hgt < 0.6) fade = 'taper';
  } else if (isFinite(nape.tm) && nape.tm < 0.4 && p.sides < 3) {
    fade = 'taper';
    fadeBottom = 0.3;
  }
  // Farbe: Beim Fade schimmert unten Haut durch (hinter dem Ohr bis zum Hinterkopf, Ohr selbst ausgenommen)
  const cf = colorFade(h, hm, earTop, ridge);
  if (cf && fade === 'none') {
    fade = cf.hgt < 0.8 ? (p.sides > 2.5 ? 'taper' : 'low') : cf.hgt < 2.6 ? 'mid' : 'high';
    fadeBottom = cf.bottom > 0.75 ? 0 : 0.15;
    notes.push(`Fade erkannt (Übergang endet ca. ${cf.hgt.toFixed(1).replace('.', ',')} cm über dem Ohr).`);
  }
  p.fade = fade;
  p.fadeBottom = fadeBottom;
  if (fade === 'undercut') p.sides = p.back = Math.max(0.1, tLow);

  // Pony / Scheitel / Richtung
  let flow: Flow = 'natural';
  let part: Part = 'none';
  const nat = hairNat;
  const fringe = !!nat && (nat.covered > 0.4 || (hairUp && isFinite(hairUp.fh) && isFinite(nat.fh) && hairUp.fh - nat.fh > 1.2));
  if (fringe && nat) {
    // Curtains: Mitte frei, Seiten bedeckt
    const prof = nat.profile;
    const mid = prof.filter((q2) => Math.abs(q2.x) < 1.2).map((q2) => q2.y);
    const side = prof.filter((q2) => Math.abs(q2.x) > 2 && Math.abs(q2.x) < 5).map((q2) => q2.y);
    const upFh = hairUp && isFinite(hairUp.fh) ? hairUp.fh : 5.5;
    if (mid.length >= 2 && median(mid) > upFh - 1.2 && (side.length < 3 || median(side) < median(mid) - 1.5)) {
      flow = 'curtain';
      part = 'center';
      notes.push('Mittelscheitel / Curtains erkannt.');
    } else {
      flow = 'forward';
      notes.push('Pony erkannt: Haare fallen in die Stirn.');
    }
    const fringeDrop = upFh - (isFinite(nat.fh) ? nat.fh : 0.8);
    p.front = Math.max(p.front, (fringeDrop + 1.5) * scale);
  } else if (p.top > 6) {
    flow = p.top > 12 ? 'down' : 'back';
  } else if (p.top > 2.5 && isFinite(front.tm) && isFinite(top.tm) && front.tm > top.tm * 1.25) {
    flow = 'up';
    p.frontLift = 0.5;
  }
  const partX = detectPart(h);
  if (partX !== null && flow !== 'curtain' && !fringe && p.top > 4) {
    part = Math.abs(partX) < 1 ? 'center' : partX > 0 ? 'left' : 'right';
    flow = part === 'center' ? 'curtain' : 'part';
    notes.push(part === 'center' ? 'Mittelscheitel erkannt.' : 'Seitenscheitel erkannt.');
  }
  p.flow = flow;
  p.part = part;
  if (p.top > 14 && flow !== 'curtain') p.flow = 'down';

  // Volumen: Dicke relativ zur Länge
  if (isFinite(top.tm)) p.volume = clamp(top.tm / Math.max(1, p.top) * 1.6, 0.2, 1);
  p.lift = clamp(0.15 + (isFinite(top.tm) ? top.tm / Math.max(0.6, p.top) : 0.3) * 0.4, 0.05, 0.85);

  // Farbe aus der Textur
  const colorRGB = hairColorFromTex(h);
  if (colorRGB) p.color = colorRGB;

  const similar = nearestStyle(p);
  return {
    params: p,
    hairline: hl,
    similar,
    notes,
    thickness: { top: top.tm, front: front.tm, sides: sides.tm, back: back.tm, sideLow: tLow },
    colorRGB,
  };
}

function texSampler(h: HullData) {
  const g = h.tex.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, TEX_W, TEX_H).data;
  return (dir: V3): V3 => {
    const th = Math.acos(clamp(dir[1], -1, 1));
    let ph = Math.atan2(dir[0], dir[2]);
    if (ph < 0) ph += Math.PI * 2;
    const tx = Math.min(TEX_W - 1, Math.floor((ph / (Math.PI * 2)) * TEX_W)), ty = Math.min(TEX_H - 1, Math.floor((th / TH_MAX) * TEX_H));
    const o = (ty * TEX_W + tx) * 4;
    return [d[o], d[o + 1], d[o + 2]];
  };
}

/** Fade über die Farbe: Anteil „Haut“ zwischen Haar- und Hautfarbe je Höhe */
function colorFade(h: HullData, hm: HeadModel, earTop: number, ridge: number): { hgt: number; bottom: number } | null {
  const tex = texSampler(h);
  const c = h.c;
  const yAt = (d: V3) => c[1] + d[1] * hullR(h, d);
  const skin: V3[] = [], hair: V3[] = [];
  for (let A = -30; A <= 30; A += 5)
    for (let th = 40; th < 110; th += 3) {
      const d = dirAT(A, th);
      const y = yAt(d);
      if (y > hm.eyeY && y < hm.browY + 1.5 && hullGrid(h, h.hairP, d) < 0.2) skin.push(tex(d));
    }
  for (let A = 0; A < 360; A += 10)
    for (let th = 5; th < 40; th += 5) {
      const d = dirAT(A, th);
      if (hullGrid(h, h.hairP, d) > 0.8) hair.push(tex(d));
    }
  if (skin.length < 10 || hair.length < 10) return null;
  const med = (a: V3[]): V3 => [0, 1, 2].map((k) => median(a.map((x) => x[k]))) as V3;
  const S = med(skin), H = med(hair);
  const ax: V3 = [S[0] - H[0], S[1] - H[1], S[2] - H[2]];
  const L2 = ax[0] ** 2 + ax[1] ** 2 + ax[2] ** 2;
  if (L2 < 40 ** 2) return null; // Haar und Haut zu ähnlich
  const tOf = (col: V3) => clamp(((col[0] - H[0]) * ax[0] + (col[1] - H[1]) * ax[1] + (col[2] - H[2]) * ax[2]) / L2, -0.5, 1.5);
  const prof: { y: number; t: number }[] = [];
  for (let y = earTop - 1.5; y < ridge + 1.5; y += 0.5) {
    const ts: number[] = [];
    for (const A of [125, 135, 145, 155, 165])
      for (const sg of [1, -1])
        for (let th = 50; th < 135; th += 1.5) {
          const d = dirAT(sg * A, th);
          if (Math.abs(yAt(d) - y) < 0.3 && hullGrid(h, h.seen, d) > 0.4) ts.push(tOf(tex(d)));
        }
    if (ts.length >= 4) prof.push({ y, t: median(ts) });
  }
  if (prof.length < 5) return null;
  const bottom = median(prof.filter((q) => q.y < earTop + 0.5).map((q) => q.t));
  const top = median(prof.filter((q) => q.y > ridge - 1).map((q) => q.t));
  if (!(bottom > 0.35 && top < 0.2 && bottom - top > 0.3)) return null;
  const half = top + (bottom - top) * 0.5;
  let yH = NaN;
  for (const q of prof) if (q.y > earTop - 1 && q.t < half) {
    yH = q.y;
    break;
  }
  if (!isFinite(yH)) return null;
  return { hgt: Math.max(0, yH - earTop), bottom };
}

/** Scheitel: schmale, hautfarbene Linie im Haar am Oberkopf (in der Textur) */
function detectPart(h: HullData): number | null {
  const g = h.tex.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, TEX_W, TEX_H).data;
  // Oberkopf vorne: θ 15..40°, Azimut −40..40° → Spalten über x-Position
  const best = { x: 0, score: 0 };
  const L = (tx: number, ty: number) => {
    const i = (ty * TEX_W + ((tx % TEX_W) + TEX_W) % TEX_W) * 4;
    return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  };
  for (let xcm = -5; xcm <= 5; xcm += 0.5) {
    let s = 0, n = 0;
    for (let th = 18; th <= 40; th += 2) {
      const r = hullR(h, dirAT(0, th));
      const sinA = clamp(xcm / (r * Math.sin(rad(th))), -0.95, 0.95);
      const A = Math.asin(sinA);
      const ph = A < 0 ? A + Math.PI * 2 : A;
      const tx = Math.round((ph / (Math.PI * 2)) * TEX_W), ty = Math.round((rad(th) / TH_MAX) * TEX_H);
      const j = Math.round((rad(th) / TH_MAX) * NTH), i = Math.round((ph / (Math.PI * 2)) * NPHI) % NPHI;
      if (h.hairP[j * NPHI + i] < 0.6) continue;
      const c0 = L(tx, ty), cl = L(tx - 4, ty), cr = L(tx + 4, ty);
      s += c0 - (cl + cr) / 2; // hellere Linie im dunkleren Haar
      n++;
    }
    if (n >= 6 && s / n > best.score) {
      best.score = s / n;
      best.x = xcm;
    }
  }
  return best.score > 14 ? best.x : null;
}

function hairColorFromTex(h: HullData): V3 | null {
  const g = h.tex.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, TEX_W, TEX_H).data;
  const cs: V3[] = [];
  for (let ty = 2; ty < TEX_H * 0.6; ty += 3)
    for (let tx = 0; tx < TEX_W; tx += 3) {
      const j = Math.round(((ty + 0.5) / TEX_H) * NTH), i = Math.round(((tx + 0.5) / TEX_W) * NPHI) % NPHI;
      if (h.hairP[j * NPHI + i] < 0.75) continue;
      const o = (ty * TEX_W + tx) * 4;
      cs.push([d[o], d[o + 1], d[o + 2]]);
    }
  if (cs.length < 40) return null;
  cs.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const mid = cs.slice(Math.floor(cs.length * 0.3), Math.ceil(cs.length * 0.8));
  return [0, 1, 2].map((k) => mid.reduce((s, x) => s + x[k], 0) / mid.length) as V3;
}

/** ähnlichste Katalog-Frisur */
export function nearestStyle(p: HairParams): Style | null {
  let best: Style | null = null, bd = Infinity;
  const lg = (x: number) => Math.log(Math.max(0.1, x));
  const fadeRank: Record<Fade, number> = { none: 0, taper: 1, low: 2, mid: 3, high: 4, burst: 3, drop: 3, undercut: 5 };
  for (const s of STYLES) {
    const q2 = { ...DEFAULTS, ...s.p };
    let dd = 0;
    dd += 1.0 * (lg(q2.top) - lg(p.top)) ** 2;
    dd += 0.6 * (lg(q2.front) - lg(p.front)) ** 2;
    dd += 1.0 * (lg(q2.sides) - lg(p.sides)) ** 2;
    dd += 0.6 * (lg(q2.back) - lg(p.back)) ** 2;
    dd += 0.08 * (fadeRank[q2.fade] - fadeRank[p.fade]) ** 2;
    dd += 0.8 * (q2.curl - p.curl) ** 2;
    if ((q2.flow === 'forward') !== (p.flow === 'forward')) dd += 0.15;
    if ((q2.flow === 'curtain') !== (p.flow === 'curtain')) dd += 0.2;
    if (dd < bd) {
      bd = dd;
      best = s;
    }
  }
  return best;
}


/** Kopfmaße aus dem (an den Scan angepassten) Schädel: Umfang knapp über den Brauen, Breite, Länge */
export function headMeasures(hm: HeadModel) {
  const sk = hm.skull;
  const y0 = hm.browY + 1.5;
  const dy = y0 - sk.c[1];
  const ry = dy > 0 ? sk.ryU : sk.ryD;
  const k = Math.sqrt(Math.max(0.05, 1 - (dy / ry) ** 2));
  let per = 0;
  let prev: [number, number] | null = null;
  for (let i = 0; i <= 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    const z = Math.cos(a), x = Math.sin(a);
    const p: [number, number] = [x * sk.rx * k, z * (z > 0 ? sk.rzF : sk.rzB) * k];
    if (prev) per += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    prev = p;
  }
  return { circumference: per + 0.6 * Math.PI, width: 2 * sk.rx * k + 0.6, length: (sk.rzF + sk.rzB) * k + 0.6 };
}
