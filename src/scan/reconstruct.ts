import { Cam, FRONT, focal, initPose, pnp, project, yawOf } from '../core/camera';
import { fitHead, Head, normals, SkullParams, skullRadius, Template } from '../core/head';
import { clamp, cross, dot, expRot, logRot, M3, median, mul3, mv3, norm, quantile, rotAxis, solve, T3, V3 } from '../core/math';
import { Masks, sampleMask } from '../vision/models';

/** Ein Foto des Scans */
export interface Shot {
  canvas: CanvasImageSource;
  w: number;
  h: number;
  /** 478 Landmarken (normierte Bildkoordinaten) oder null, wenn kein Gesicht zu sehen ist */
  lm: Float32Array | null;
  /** Drehwinkel (Grad, fortlaufend) aus der Verfolgung; nur für Fotos ohne Gesicht wichtig */
  turn: number;
  role: 'turn' | 'hairline' | 'top';
  cam?: Cam;
  mask?: Masks;
  /** zweiter Ausschnitt weiter unten, wenn Haare über den ersten hinausreichen */
  low?: Masks;
  err?: number;
  /** Brennweite in Pixeln, falls bekannt */
  f?: number;
  /** Bildmitte des Kamerabilds in Pixeln dieses Ausschnitts */
  cx?: number;
  cy?: number;
}

const IRIS_CM = 1.17;
// Punkte, die sich mit Mimik bewegen, zählen bei der Pose weniger
const MOBILE = new Set([0, 13, 14, 17, 37, 39, 40, 61, 78, 80, 81, 82, 84, 87, 88, 91, 95, 146, 178, 181, 185, 191, 267, 269, 270, 291, 308, 310, 311, 312, 314, 317, 318, 321, 324, 375, 402, 405, 409, 415, 159, 160, 158, 145, 153, 144, 386, 385, 387, 374, 380, 373]);

/** Starre Ausrichtung (mit Maßstab) der Punkte P auf Q */
export function align(P: Float32Array, Q: Float32Array, w: (i: number) => number) {
  const n = P.length / 3, mp = [0, 0, 0], mq = [0, 0, 0];
  let W = 0;
  for (let i = 0; i < n; i++) { const k = w(i); W += k; for (let a = 0; a < 3; a++) { mp[a] += k * P[i * 3 + a]; mq[a] += k * Q[i * 3 + a]; } }
  for (let a = 0; a < 3; a++) { mp[a] /= W; mq[a] /= W; }
  let R: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1], s = 1;
  for (let it = 0; it < 12; it++) {
    const H = new Array(9).fill(0), g = [0, 0, 0];
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      const k = w(i);
      if (!k) continue;
      const p = mv3(R, [P[i * 3] - mp[0], P[i * 3 + 1] - mp[1], P[i * 3 + 2] - mp[2]]), q = [Q[i * 3] - mq[0], Q[i * 3 + 1] - mq[1], Q[i * 3 + 2] - mq[2]];
      num += k * dot(p, q); den += k * dot(p, p);
      const c = cross(p, q);
      for (let a = 0; a < 3; a++) { g[a] += k * c[a]; for (let b = 0; b < 3; b++) H[a * 3 + b] += k * ((a === b ? dot(p, p) : 0) - p[a] * p[b]); }
    }
    s = num / den;
    const d = solve(H, g.map((x) => x / Math.max(s, 1e-6)), 3);
    R = mul3(expRot(d), R);
    if (Math.hypot(...d) < 1e-7) break;
  }
  const m = mv3(R, mp);
  return { R, s, t: [mq[0] - s * m[0], mq[1] - s * m[1], mq[2] - s * m[2]] as V3 };
}

export interface Rebuilt {
  U: Float32Array;
  scale: number;
  irisUsed: boolean;
  axis: Axis | null;
}
export interface Axis {
  a: V3;
  p: V3;
  T: V3;
  R0: M3;
}

/** Gesichtsform + Kameraposen gemeinsam bestimmen (Bündelausgleich im Wechsel) */
export function solveFaces(shots: Shot[], tp: Template): Rebuilt {
  const fs = shots.filter((s) => s.lm), n = 478;
  const An = landmarkNormals(tp);
  let U: Float32Array = tp.A.slice();
  const uvs = fs.map((s) => {
    const uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { uv[i * 2] = s.lm![i * 3] * s.w; uv[i * 2 + 1] = s.lm![i * 3 + 1] * s.h; }
    return uv;
  });
  const W = fs.map(() => new Float32Array(n).fill(1));
  fs.forEach((s, k) => {
    const r = initPose(U, uvs[k], W[k], s.f ?? focal(s.w, s.h), s.cx ?? s.w / 2, s.cy ?? s.h / 2);
    s.cam = r.cam; s.err = r.err;
  });
  const visible = () => fs.forEach((s, k) => {
    const c = s.cam!, cp = [-dot([c.R[0], c.R[3], c.R[6]], c.t), -dot([c.R[1], c.R[4], c.R[7]], c.t), -dot([c.R[2], c.R[5], c.R[8]], c.t)];
    for (let i = 0; i < n; i++) {
      const v = norm([cp[0] - U[i * 3], cp[1] - U[i * 3 + 1], cp[2] - U[i * 3 + 2]]), f = dot(v, [An[i * 3], An[i * 3 + 1], An[i * 3 + 2]]);
      W[k][i] = clamp((f + 0.05) * 2.5, 0.02, 1) * (MOBILE.has(i) ? 0.25 : 1) * (i >= 468 ? 0.3 : 1);
    }
  });
  // Über-Gewicht vieler ähnlicher Frontalbilder vermeiden
  const binW = fs.map((s) => { const y = yawOf(s.cam!.R); return 1 / fs.filter((o) => Math.abs(yawOf(o.cam!.R) - y) < 8).length; });
  const rounds = fs.length > 1 ? 7 : 3;
  for (let it = 0; it < rounds; it++) {
    visible();
    fs.forEach((s, k) => {
      const r = pnp(U, uvs[k], W[k], s.cam!, 10, Math.max(1.5, s.h * 0.004));
      s.cam = r.cam; s.err = r.err;
    });
    // Punkte neu triangulieren, Vorlage als schwacher Halt
    const prior = fs.length > 4 ? 0.05 : fs.length > 1 ? 0.2 : 0.6;
    const X = new Float32Array(U.length);
    for (let i = 0; i < n; i++) {
      const H = new Array(9).fill(0), g = [0, 0, 0];
      let wt = 0;
      fs.forEach((s, k) => {
        const c = s.cam!, p: V3 = [U[i * 3], U[i * 3 + 1], U[i * 3 + 2]], q = mv3(c.R, p), x = q[0] + c.t[0], y = q[1] + c.t[1], z = q[2] + c.t[2];
        // Fehler in cm auf Kopftiefe
        const ru = ((uvs[k][i * 2] - c.cx) * z) / c.f - x, rv = ((uvs[k][i * 2 + 1] - c.cy) * z) / c.f - y, r = Math.hypot(ru, rv);
        const w = W[k][i] ** 2 * binW[k] * (r > 0.3 ? 0.3 / r : 1);
        wt += w;
        const ax = x / z, ay = y / z;
        const ju = [c.R[0] - ax * c.R[6], c.R[1] - ax * c.R[7], c.R[2] - ax * c.R[8]], jv = [c.R[3] - ay * c.R[6], c.R[4] - ay * c.R[7], c.R[5] - ay * c.R[8]];
        for (let a = 0; a < 3; a++) { g[a] += w * (ju[a] * ru + jv[a] * rv); for (let b = 0; b < 3; b++) H[a * 3 + b] += w * (ju[a] * ju[b] + jv[a] * jv[b]); }
      });
      const l = prior * (0.3 + wt);
      for (let a = 0; a < 3; a++) { H[a * 4] += l; g[a] += l * (tp.A[i * 3 + a] - U[i * 3 + a]); }
      const d = solve(H, g, 3);
      for (let a = 0; a < 3; a++) X[i * 3 + a] = U[i * 3 + a] + clamp(d[a], -1.5, 1.5);
    }
    // Eichfreiheit: wieder auf die Vorlage ausrichten
    const g = align(X, tp.A, (i) => (MOBILE.has(i) || i >= 468 ? 0 : 1));
    for (let i = 0; i < n; i++) { const q = mv3(g.R, [X[i * 3], X[i * 3 + 1], X[i * 3 + 2]]); for (let a = 0; a < 3; a++) U[i * 3 + a] = q[a] * g.s + g.t[a]; }
    // x_neu = s R x + t  →  Kamera entsprechend umrechnen (Maßstab in die Tiefe)
    for (const s of fs) {
      const c = s.cam!, R = mul3(c.R, T3(g.R)), rt = mv3(R, g.t);
      s.cam = { ...c, R, t: [c.t[0] * g.s - rt[0], c.t[1] * g.s - rt[1], c.t[2] * g.s - rt[2]] };
    }
  }
  visible();
  fs.forEach((s, k) => { const r = pnp(U, uvs[k], W[k], s.cam!, 10, Math.max(1.5, s.h * 0.004)); s.cam = r.cam; s.err = r.err; });

  // Echte Größe über den Irisdurchmesser (bei allen Menschen fast gleich)
  const est: number[] = [];
  for (const s of fs) {
    if (Math.abs(yawOf(s.cam!.R)) > 18) continue;
    const px = (a: number, b: number) => Math.hypot((s.lm![a * 3] - s.lm![b * 3]) * s.w, (s.lm![a * 3 + 1] - s.lm![b * 3 + 1]) * s.h);
    const open = (px(159, 145) / px(33, 133) + px(386, 374) / px(263, 362)) / 2;
    if (open < 0.19) continue;
    const z = project(s.cam!, [U[168 * 3], U[168 * 3 + 1], U[168 * 3 + 2]])[2] + 1.5;
    est.push((IRIS_CM * s.cam!.f) / z / ((px(469, 471) + px(474, 476)) / 2));
  }
  let scale = 1;
  const m = median(est), irisUsed = est.length > 0 && m > 0.82 && m < 1.22;
  if (irisUsed) scale = clamp(1 + (m - 1) * 0.6, 0.91, 1.09);
  for (let i = 0; i < U.length; i++) U[i] *= scale;
  for (const s of fs) s.cam!.t = [s.cam!.t[0] * scale, s.cam!.t[1] * scale, s.cam!.t[2] * scale];
  return { U, scale, irisUsed, axis: null };
}

let lnCache: Float32Array | null = null;
export function landmarkNormals(tp: Template): Float32Array {
  if (lnCache) return lnCache;
  const N = normals(tp.V, tp.F), o = new Float32Array(tp.A.length);
  for (let i = 0; i < tp.A.length; i += 3) {
    const n = [0, 0, 0];
    for (let v = 0; v < tp.V.length; v += 3) {
      const d = (tp.V[v] - tp.A[i]) ** 2 + (tp.V[v + 1] - tp.A[i + 1]) ** 2 + (tp.V[v + 2] - tp.A[i + 2]) ** 2;
      if (d < 0.8) for (let k = 0; k < 3; k++) n[k] += N[v + k];
    }
    o.set(norm(n), i);
  }
  return (lnCache = o);
}

/** Drehachse (Drehstuhl oder Hals) aus den Fotos mit Gesicht */
export function fitTurnAxis(shots: Shot[]): Axis | null {
  const fs = shots.filter((s) => s.lm && s.cam && s.role === 'turn');
  if (fs.length < 3) return null;
  const ref = fs.reduce((b, s) => (Math.abs(yawOf(s.cam!.R)) < Math.abs(yawOf(b.cam!.R)) ? s : b));
  const R0 = ref.cam!.R, a = [0, 0, 0];
  for (const s of fs) {
    const w = logRot(mul3(s.cam!.R, T3(R0))), sg = w[1] < 0 ? -1 : 1;
    for (let k = 0; k < 3; k++) a[k] += w[k] * sg;
  }
  if (Math.hypot(...a) < 0.8) return null;
  // Etwas zur Senkrechten ziehen: kleine Kopfbewegungen nicht überbewerten
  const l = Math.hypot(...a), ax = norm([a[0] / l * 0.8, a[1] / l * 0.8 + 0.2, a[2] / l * 0.8]);
  // t_i = T − R_i p (T, p unbekannt)
  const H = new Array(36).fill(0), g = new Array(6).fill(0);
  for (const s of fs) {
    const R = s.cam!.R;
    for (let r = 0; r < 3; r++) {
      const j = [r === 0 ? 1 : 0, r === 1 ? 1 : 0, r === 2 ? 1 : 0, -R[r * 3], -R[r * 3 + 1], -R[r * 3 + 2]], w = r === 2 ? 0.2 : 1;
      for (let x = 0; x < 6; x++) { g[x] += w * j[x] * s.cam!.t[r]; for (let y = 0; y < 6; y++) H[x * 6 + y] += w * j[x] * j[y]; }
    }
  }
  const pr = [0, 0, -3], reg = [0.02, 5, 0.02].map((x) => x * fs.length);
  for (let k = 0; k < 3; k++) { H[(3 + k) * 7] += reg[k]; g[3 + k] += reg[k] * pr[k]; }
  const x = solve(H, g, 6);
  return { a: ax, T: [x[0], x[1], x[2]], p: [clamp(x[3], -8, 8), x[4], clamp(x[5], -16, 8)], R0 };
}

/** Winkel um die Achse für eine bekannte Kopfdrehung (Grad, gleiche Zählung wie `turn`) */
export const turnOf = (ax: Axis, R: M3) => -(dot(logRot(mul3(R, T3(ax.R0))), ax.a) * 180) / Math.PI;

export function camAt(ax: Axis, deg: number, ref: Cam): Cam {
  const R = mul3(rotAxis(ax.a, (-deg * Math.PI) / 180), ax.R0), q = mv3(R, ax.p);
  return { f: ref.f, cx: ref.cx, cy: ref.cy, R, t: [ax.T[0] - q[0], ax.T[1] - q[1], ax.T[2] - q[2]] };
}

/** Quadratischer Bildausschnitt um den Kopf für die Segmentierung */
export function headCrop(c: Cam, w: number, h: number) {
  const p = project(c, [0, -1, 0]), s = clamp((c.f / p[2]) * 34, 120, Math.max(w, h) * 1.2);
  return { x: p[0] - s / 2, y: p[1] - s * 0.5, s };
}

/** Kopfumriss (Haar+Haut) auf Schädelhöhe: links/rechts/oben in Pixeln */
export function silhouette(s: Shot): { l: number; r: number; top: number; y: number } | null {
  const c = s.cam!, m = s.mask!, k = c.f / c.t[2], o = project(c, [0, 2, 0]);
  const on = (x: number, y: number) => sampleMask(m, m.hair, x, y) + sampleMask(m, m.skin, x, y) > 0.5;
  const st = k * 0.12, ls: number[] = [], rs: number[] = [];
  for (let dy = -2.5; dy <= 2; dy += 0.75) {
    const y = o[1] + dy * k;
    let cx = o[0];
    if (!on(cx, y)) { let f = false; for (let d = 1; d < 40 && !f; d++) for (const g of [d, -d]) if (on(cx + g * st, y)) { cx += g * st; f = true; break; } if (!f) continue; }
    let l = cx, r = cx;
    while (on(l - st, y) && cx - l < 16 * k) l -= st;
    while (on(r + st, y) && r - cx < 16 * k) r += st;
    ls.push(l); rs.push(r);
  }
  if (ls.length < 4) return null;
  const l = median(ls), r = median(rs), cx = (l + r) / 2, tops: number[] = [];
  for (let dx = -1.5; dx <= 1.5; dx += 0.5) {
    let y = o[1];
    while (on(cx + dx * k, y - st) && o[1] - y < 20 * k) y -= st;
    tops.push(y);
  }
  return { l, r, top: median(tops), y: o[1] };
}

/** Umriss der Schädelvorlage (plus Haardicke) im Bild, gleiche Messhöhe wie `silhouette` */
export function skullOutline(h: Head, c: Cam): { l: number; r: number; top: number } {
  let l = 1e9, r = -1e9, top = 1e9;
  for (let i = 0; i < h.V.length; i += 3) {
    const x = h.V[i], y = h.V[i + 1], z = h.V[i + 2];
    if (y < 0) continue;
    const q = project(c, [x, y, z]);
    if (q[1] < top) top = q[1];
    if (y > 1 && y < 5) { if (q[0] < l) l = q[0]; if (q[0] > r) r = q[0]; }
  }
  return { l, r, top };
}

/**
 * Schädelmaße aus den Umrissen: Der Schädel liegt überall innerhalb der Haarkontur.
 * Haardicke an kurzen Stellen ist klein, deshalb zählt die engste plausible Lücke.
 */
export function fitSkull(shots: Shot[], tp: Template, U: Float32Array, scale: number): Head {
  let sk: SkullParams = { w: 1, h: 1, d: 1 }, head = fitHead(tp, U, scale, sk);
  for (let it = 0; it < 3; it++) {
    const gw: number[] = [], gh: number[] = [], gd: number[] = [];
    for (const s of shots) {
      if (!s.lm || !s.mask || s.role !== 'turn') continue;
      const c = s.cam!, y = yawOf(c.R), sil = silhouette(s);
      if (!sil) continue;
      const o = skullOutline(head, c), k = c.f / c.t[2];
      if (Math.abs(y) < 25) {
        gw.push(((sil.r - sil.l) - (o.r - o.l)) / k / 2);
        gh.push((o.top - sil.top) / k);
      }
      if (Math.abs(y) > 48) gd.push((y > 0 ? o.l - sil.l : sil.r - o.r) / k / Math.sin(Math.abs(y) * Math.PI / 180));
    }
    // Zielabstand: übliche Mindestdicke des Haars; nur eindeutige Abweichungen korrigieren
    const step = (g: number[], lo: number, hi: number, size: number) => {
      if (!g.length) return 1;
      const v = quantile(g, 0.4);
      return 1 + clamp(v < lo ? v - lo : v > hi ? (v - hi) * 0.25 : 0, -1.2, 1) / size;
    };
    sk = {
      w: clamp(sk.w * step(gw, 0.4, 4, 7.8 * scale), 0.9, 1.12),
      h: clamp(sk.h * step(gh, 1, 4, 9 * scale), 0.8, 1.1),
      d: clamp(sk.d * step(gd, 0.4, 4, 11 * scale), 0.86, 1.12),
    };
    head = fitHead(tp, U, scale, sk);
  }
  return head;
}

/** Fotos ohne Gesicht: Winkel ist bekannt, Lage über die Kopfkontur nachstellen */
export function snapBack(s: Shot, head: Head, hairT: { side: number; top: number }) {
  const sil = silhouette(s);
  if (!sil) return;
  for (let k = 0; k < 3; k++) {
    const c = s.cam!, o = skullOutline(head, c), px = c.f / c.t[2], y = yawOf(c.R), back = Math.abs(y) > 150;
    const side = hairT.side * px;
    const w = (sil.r - sil.l) / (o.r - o.l + 2 * side);
    const z = clamp(1 / w, 0.93, 1.07);
    const dx = (sil.l + sil.r - o.l - o.r) / 2 / px, dy = (sil.top - (o.top - hairT.top * px)) / px;
    c.t = [c.t[0] + clamp(dx, -4, 4) * (back ? 1 : 0.8), c.t[1] + clamp(dy, -4, 4) * 0.9, c.t[2] * (1 + (z - 1) * 0.5)];
  }
}

export const isFrontal = (s: Shot) => !!s.lm && Math.abs(yawOf(s.cam!.R)) < 12;
export { FRONT, skullRadius };
